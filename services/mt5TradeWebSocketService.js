// Backend/services/mt5TradeWebSocketService.js
//
// Real-time OPEN trade feed driven by the MT5 info-feed WebSocket.
//
// One WS connection is opened per distinct managerIndex (reusing the same
// managerIndex list / mt5Account -> {accountId, userId, ...} directory that
// mt5AccountWebSocketService already builds from the DB, so we don't poll
// the DB a second time). On connect we send:
//   { "mode": "trades", "manager_index": <n> }
// and the server replies with TWO kinds of messages:
//   1. One full snapshot right away:
//      { "type": "trades", "data": [ { ...every currently-open trade... } ] }
//   2. A continuous stream of single-trade tick updates (P&L moving with
//      price) as they happen:
//      { "type": "live", "data": { ...one trade... } }
// Ticks never announce a trade closing, so we keep a per-manager registry
// of open trades (keyed by the feed's own composite_key) that a "live" tick
// updates in place, and periodically re-send the subscribe message on the
// same socket to get a fresh full snapshot — which we use to replace the
// registry outright, dropping anything no longer present (i.e. closed).
//
// Given the tick volume, DB is never touched here (open trades aren't
// persisted — the existing tradeSyncService handles CLOSED trade history)
// and Socket.IO emits are batched on a short flush interval instead of
// firing per-tick, so the frontend still feels live without the transport
// being flooded thousands of times a second.

const WebSocket = require("ws");
const accountDirectory = require("./mt5AccountWebSocketService");
const mt5HealthAlerts = require("./mt5HealthAlerts");

const WS_URL = process.env.MT5_WS_URL || "ws://socket.infoapi.biz/ws/mt5";

const MANAGER_RECONCILE_MS = 60000; // pick up managerIndexes newly known to accountDirectory
const HEARTBEAT_MS = 30000;
const HEARTBEAT_TIMEOUT_MS = 45000;
const RECONNECT_BASE_MS = 2000;
const RECONNECT_MAX_MS = 30000;
// A full snapshot is small, so resyncing often is cheap. This is the only
// way to detect a closed trade ("live" ticks never announce it), kept in
// lockstep with FLUSH_MS.
const RESUBSCRIBE_MS = 250; // full-snapshot reconcile
const FLUSH_MS = 250; // how often batched socket emits fire

const toNumber = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? undefined : parsed;
};

const firstDefined = (...values) => values.find((v) => v !== undefined && v !== null);

// Trade field names observed on this feed are snake_case
// (mt5_account, open_price, price_current, stop_loss, target_price, ...);
// PascalCase fallbacks (MT5Account, Open_Price, ...) are kept too in case
// the REST-style casing ever shows up on this socket as well.
const formatTrade = (trade, accountEntry) => {
  const tradeType = firstDefined(trade.buy_sell_display, null)
    ? trade.buy_sell_display
    : firstDefined(trade.BUY_SELL, trade.buy_sell, trade.type, trade.side) === 0
      ? "Buy"
      : "Sell";

  const profit = Number(firstDefined(trade.Profit, trade.profit, 0)) || 0;
  const lot = Number(firstDefined(trade.Lot, trade.lot, trade.volume, trade.Volume, 0)) || 0;

  return {
    account: String(firstDefined(trade.MT5Account, trade.mt5_account, trade.login, trade.Login, "")),
    accountName: accountEntry.name,
    accountType: accountEntry.accountType,
    groupName: accountEntry.groupName,
    leverage: accountEntry.leverage,
    symbol: firstDefined(trade.Symbol, trade.symbol, "N/A"),
    ticket: String(firstDefined(trade.Ticket, trade.ticket, trade.order, "N/A")),
    ticketNumber: Number(firstDefined(trade.Ticket, trade.ticket, trade.order, 0)) || 0,
    trade: tradeType,
    tradeType: tradeType.toLowerCase(),
    volume: lot.toFixed(2),
    lotSize: lot,
    openTime: firstDefined(trade.Open_Time, trade.open_time, "N/A"),
    openPrice: String(firstDefined(trade.Open_Price, trade.open_price, "N/A")),
    currentPrice: String(firstDefined(trade.Price_Current, trade.price_current, "N/A")),
    currentPriceValue: Number(firstDefined(trade.Price_Current, trade.price_current, 0)) || 0,
    profit: parseFloat(profit.toFixed(2)),
    profitFormatted:
      profit >= 0 ? `+$${profit.toFixed(2)}` : `-$${Math.abs(profit).toFixed(2)}`,
    commission: Number(firstDefined(trade.Commission, trade.commission, 0)) || 0,
    swap: Number(firstDefined(trade.Swap, trade.swap, 0)) || 0,
    stopLoss: Number(firstDefined(trade.Stop_Loss, trade.stop_loss, 0)) || 0,
    takeProfit: Number(firstDefined(trade.Target_Price, trade.target_price, 0)) || 0,
    comment: firstDefined(trade.Comment, trade.comment, ""),
    status: "open",
  };
};

const compositeKey = (managerIndex, trade) =>
  trade.composite_key ??
  `${managerIndex}_${trade.MT5Account ?? trade.mt5_account ?? trade.login ?? trade.Login}_${
    trade.Ticket ?? trade.ticket ?? trade.order
  }`;

class Mt5TradeWebSocketService {
  constructor() {
    this.io = null;
    this.isRunning = false;
    this.connections = new Map(); // managerIndex -> conn

    // managerIndex -> Map(compositeKey -> { trade: raw item, userId })
    this.openTradesByManager = new Map();

    this.pendingUserIds = new Set();
    this.flushInterval = null;

    this.stats = {
      lastMessageTime: null,
      messagesReceived: 0,
      errorCount: 0,
    };
  }

  // ─── lifecycle ───────────────────────────────────────────────────────────

  async startAutoSync(io = null) {
    this.io = io;
    if (this.isRunning) return;
    this.isRunning = true;

    this.reconcileConnections();
    console.log("🔄 MT5 WebSocket open-trade sync started");

    this.reconcileInterval = setInterval(
      () => this.reconcileConnections(),
      MANAGER_RECONCILE_MS
    );
    this.flushInterval = setInterval(() => this.flush(), FLUSH_MS);
  }

  stopAutoSync() {
    this.isRunning = false;
    if (this.reconcileInterval) clearInterval(this.reconcileInterval);
    if (this.flushInterval) clearInterval(this.flushInterval);

    for (const [managerIndex, conn] of this.connections) {
      clearTimeout(conn.reconnectTimer);
      clearInterval(conn.heartbeatTimer);
      clearInterval(conn.resubscribeTimer);
      try {
        conn.ws?.removeAllListeners();
        conn.ws?.close();
      } catch (_) {}
      this.connections.delete(managerIndex);
    }
    console.log("⏹️ MT5 WebSocket open-trade sync stopped");
  }

  reconcileConnections() {
    for (const managerIndex of accountDirectory.getManagerIndexes()) {
      if (!this.connections.has(managerIndex)) {
        this.connect(managerIndex);
      }
    }
  }

  // ─── per-manager WS connection ───────────────────────────────────────────

  connect(managerIndex) {
    if (!this.isRunning) return;

    const existing = this.connections.get(managerIndex);
    const reconnectAttempts = existing?.reconnectAttempts || 0;

    const conn = existing || {
      ws: null,
      reconnectAttempts,
      reconnectTimer: null,
      heartbeatTimer: null,
      resubscribeTimer: null,
      lastMessageAt: Date.now(),
      // health-alert bookkeeping — see mt5HealthAlerts.js
      downSince: null,
      alerted: false,
      lastError: null,
    };
    conn.reconnectAttempts = reconnectAttempts;
    this.connections.set(managerIndex, conn);

    let ws;
    try {
      ws = new WebSocket(WS_URL);
    } catch (err) {
      console.error(`MT5 trade WS (manager ${managerIndex}): failed to construct socket -`, err.message);
      this.scheduleReconnect(managerIndex);
      return;
    }
    conn.ws = ws;

    const subscribe = () => ws.send(JSON.stringify({ mode: "trades", manager_index: managerIndex }));

    ws.on("open", () => {
      conn.reconnectAttempts = 0;
      conn.lastMessageAt = Date.now();
      console.log(`✅ MT5 trade WS connected (manager ${managerIndex})`);

      if (conn.alerted) {
        const downForMs = conn.downSince ? Date.now() - conn.downSince : 0;
        mt5HealthAlerts.alertRecovered(this.io, {
          feedLabel: "trade",
          managerIndex,
          downForMs,
        });
        conn.alerted = false;
        conn.downSince = null;
      }

      subscribe();

      conn.heartbeatTimer = setInterval(() => {
        if (Date.now() - conn.lastMessageAt > HEARTBEAT_TIMEOUT_MS) {
          console.warn(`⚠️ MT5 trade WS (manager ${managerIndex}): stale connection, reconnecting`);
          ws.terminate();
          return;
        }
        try {
          ws.ping();
        } catch (_) {}
      }, HEARTBEAT_MS);

      // "live" ticks never announce a close — only a fresh full snapshot
      // can tell us a ticket disappeared, so ask for one periodically
      conn.resubscribeTimer = setInterval(() => {
        try {
          subscribe();
        } catch (_) {}
      }, RESUBSCRIBE_MS);
    });

    ws.on("message", (raw) => {
      conn.lastMessageAt = Date.now();
      this.stats.messagesReceived++;
      this.stats.lastMessageTime = new Date();
      try {
        this.handleMessage(managerIndex, raw);
      } catch (err) {
        this.stats.errorCount++;
        console.error(`MT5 trade WS (manager ${managerIndex}): message handling error -`, err.message);
      }
    });

    ws.on("pong", () => {
      conn.lastMessageAt = Date.now();
    });

    ws.on("error", (err) => {
      this.stats.errorCount++;
      conn.lastError = err.message;
      console.error(`MT5 trade WS (manager ${managerIndex}) error:`, err.message);
    });

    ws.on("close", () => {
      clearInterval(conn.heartbeatTimer);
      clearInterval(conn.resubscribeTimer);
      if (this.isRunning) {
        console.warn(`MT5 trade WS (manager ${managerIndex}) closed, reconnecting…`);
        this.scheduleReconnect(managerIndex);
      }
    });
  }

  scheduleReconnect(managerIndex) {
    const conn = this.connections.get(managerIndex);
    if (!conn || !this.isRunning) return;

    conn.reconnectAttempts += 1;
    if (!conn.downSince) conn.downSince = Date.now();

    // Fire once per outage, only after several consecutive failures — skips
    // alerting on a single benign blip. See mt5HealthAlerts.js.
    if (conn.reconnectAttempts === mt5HealthAlerts.DOWN_ALERT_THRESHOLD && !conn.alerted) {
      conn.alerted = true;
      mt5HealthAlerts.alertDown(this.io, {
        feedLabel: "trade",
        managerIndex,
        lastError: conn.lastError,
      });
    }

    const delay = Math.min(
      RECONNECT_BASE_MS * 2 ** (conn.reconnectAttempts - 1),
      RECONNECT_MAX_MS
    );
    conn.reconnectTimer = setTimeout(() => this.connect(managerIndex), delay);
  }

  // ─── message processing ─────────────────────────────────────────────────

  handleMessage(managerIndex, raw) {
    let payload;
    try {
      payload = JSON.parse(raw.toString());
    } catch (_) {
      return;
    }

    if (payload.type === "trades" && Array.isArray(payload.data)) {
      this.replaceSnapshot(managerIndex, payload.data);
    } else if (payload.type === "live" && payload.data) {
      this.applyTick(managerIndex, payload.data);
    }
  }

  // full snapshot replaces the registry outright — this is the only signal
  // that tells us a trade closed (it just stops appearing). Since this fires
  // on every resubscribe (every RESUBSCRIBE_MS, resync not just "on change"),
  // we diff against the previous registry per-user and only queue an emit
  // for users whose actual open-ticket set changed — otherwise every user on
  // the manager would get re-notified on every resync even with nothing new.
  replaceSnapshot(managerIndex, trades) {
    const previousRegistry = this.openTradesByManager.get(managerIndex);
    const registry = new Map();

    for (const trade of trades) {
      const entry = this.resolveAccountEntry(managerIndex, trade);
      if (!entry || !entry.userId) continue;
      registry.set(compositeKey(managerIndex, trade), { trade, userId: entry.userId });
    }

    this.openTradesByManager.set(managerIndex, registry);

    for (const userId of this.usersWithChangedTickets(previousRegistry, registry)) {
      this.pendingUserIds.add(userId);
    }
  }

  // returns userIds whose set of open ticket keys differs between two registries
  usersWithChangedTickets(previousRegistry, nextRegistry) {
    const ticketsByUser = (registry) => {
      const map = new Map();
      for (const [key, { userId }] of registry || []) {
        if (!map.has(userId)) map.set(userId, new Set());
        map.get(userId).add(key);
      }
      return map;
    };

    const before = ticketsByUser(previousRegistry);
    const after = ticketsByUser(nextRegistry);
    const changed = new Set();

    for (const userId of new Set([...before.keys(), ...after.keys()])) {
      const beforeSet = before.get(userId) || new Set();
      const afterSet = after.get(userId) || new Set();
      const same =
        beforeSet.size === afterSet.size && [...beforeSet].every((k) => afterSet.has(k));
      if (!same) changed.add(userId);
    }

    return changed;
  }

  // a single-trade tick updates (or inserts) one entry in the registry
  applyTick(managerIndex, trade) {
    const entry = this.resolveAccountEntry(managerIndex, trade);
    if (!entry || !entry.userId) return;

    if (!this.openTradesByManager.has(managerIndex)) {
      this.openTradesByManager.set(managerIndex, new Map());
    }
    this.openTradesByManager
      .get(managerIndex)
      .set(compositeKey(managerIndex, trade), { trade, userId: entry.userId });

    this.pendingUserIds.add(entry.userId);
  }

  resolveAccountEntry(managerIndex, trade) {
    const mt5Account = toNumber(
      trade.MT5Account ?? trade.mt5_account ?? trade.login ?? trade.Login
    );
    if (!mt5Account) return null;
    return accountDirectory.getAccountEntry(managerIndex, mt5Account);
  }

  // batched Socket.IO emit, called on FLUSH_MS interval instead of per-tick
  // (the "live" feed can fire 1000+ times/sec across a manager)
  flush() {
    if (!this.io || this.pendingUserIds.size === 0) return;

    const userIds = [...this.pendingUserIds];
    this.pendingUserIds.clear();

    for (const userId of userIds) {
      this.emitUserTrades(userId);
    }
  }

  emitUserTrades(userId) {
    if (!this.io) return;

    const trades = [];
    for (const [managerIndex, registry] of this.openTradesByManager) {
      for (const { trade, userId: tradeUserId } of registry.values()) {
        if (tradeUserId !== userId) continue;
        const entry = this.resolveAccountEntry(managerIndex, trade);
        if (!entry) continue;
        trades.push(formatTrade(trade, entry));
      }
    }

    trades.sort((a, b) => new Date(b.openTime) - new Date(a.openTime));
    const totalProfit = trades.reduce((sum, t) => sum + (t.profit || 0), 0);

    this.io.to(`user_${userId}`).emit("openTradesUpdated", {
      trades,
      total: trades.length,
      totalProfit: parseFloat(totalProfit.toFixed(2)),
      timestamp: new Date(),
    });
  }

  // ─── status ──────────────────────────────────────────────────────────────

  getSyncStatus() {
    let openTradeCount = 0;
    for (const registry of this.openTradesByManager.values()) openTradeCount += registry.size;

    return {
      isRunning: this.isRunning,
      connections: [...this.connections.entries()].map(([managerIndex, conn]) => ({
        managerIndex,
        connected: conn.ws?.readyState === WebSocket.OPEN,
        reconnectAttempts: conn.reconnectAttempts,
      })),
      openTradeCount,
      ...this.stats,
    };
  }
}

module.exports = new Mt5TradeWebSocketService();
