// Backend/services/mt5AccountWebSocketService.js
//
// Real-time account (balance/equity) sync driven by the MT5 info-feed
// WebSocket instead of polling GetUserInfoByAccounts over HTTP every 30s
// (see the old services/accountSyncService.js, kept on disk but no longer
// wired into index.js).
//
// One WS connection is opened per distinct managerIndex found in the
// Account collection. On connect we send:
//   { "mode": "accounts", "manager_index": <n> }
// and the server replies with TWO kinds of messages:
//   1. One full snapshot right away:
//      { "type": "accounts", "data": [ { login, balance, equity, margin,
//        free_margin, margin_level, profit, credit, leverage, isEnable,
//        group_name, updated_at, ... }, ... ] }
//   2. A continuous firehose (can be 1000+/sec across the whole manager) of
//      single-account tick updates as they change:
//      { "type": "live", "data": { ...same fields, one account... } }
// Re-sending the same subscribe message on the already-open socket makes
// the server push a fresh full "accounts" snapshot again — we do that
// periodically as a safety-net reconcile (catches anything a dropped
// message might have missed).
//
// Given the tick volume, we don't write to Mongo / emit on every message —
// we update an in-memory cache synchronously (cheap) and flush accumulated
// changes to the DB + Socket.IO on a short interval (FLUSH_MS), so the
// frontend still feels live (sub-second) without hammering Mongo or the
// socket transport thousands of times a second.
//
// For every account that belongs to one of our users, we:
//   1. Persist balance/equity to the Account document (only when changed).
//   2. Merge the live MT5 fields on top of that account's DB fields
//      (name, mt5Account, accountType, groupName, platform, leverage, ...)
//      and emit the aggregated set of *that user's* accounts over Socket.IO
//      so the frontend can render straight from the push, no extra fetch.
//      Also fires the existing "balanceUpdated" event (same name already
//      used by deposit/withdrawal/transfer controllers) so the frontend's
//      current SocketContext listener picks it up with no changes needed.

const WebSocket = require("ws");
const Account = require("../models/client/Account");
const mt5HealthAlerts = require("./mt5HealthAlerts");
require("dotenv").config();

const WS_URL = process.env.MT5_WS_URL || "ws://socket.infoapi.biz/ws/mt5";

const MAP_REFRESH_MS = 60000; // pick up newly-created accounts
const FULL_REBUILD_MS = 30 * 60 * 1000; // reconcile renames/deletes
const HEARTBEAT_MS = 30000; // client-side liveness ping
const HEARTBEAT_TIMEOUT_MS = 45000; // if no pong/message in this long, reconnect
const RECONNECT_BASE_MS = 2000;
const RECONNECT_MAX_MS = 30000;
const RESUBSCRIBE_MS = 30000; // periodic full-snapshot reconcile
const FLUSH_MS = 250; // how often batched DB writes / socket emits fire

const toNumber = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? undefined : parsed;
};

class Mt5AccountWebSocketService {
  constructor() {
    this.io = null;
    this.isRunning = false;

    // managerIndex (number) -> { ws, reconnectAttempts, reconnectTimer,
    //                            heartbeatTimer, lastMessageAt }
    this.connections = new Map();

    // managerIndex (number) -> Map(mt5Account number -> account meta)
    this.accountsByManager = new Map();
    // userId (string) -> Set(mt5Account number) for aggregation on emit
    this.accountsByUser = new Map();
    // accountId (string) -> latest merged live fields
    this.liveCache = new Map();

    // accumulated since last flush
    this.pendingAccountIds = new Set();
    this.pendingUserIds = new Set();
    this.flushInterval = null;

    this.mapBuiltAt = 0;
    this.lastFullBuildAt = 0;
    this.knownAccountIds = new Set();

    this.stats = {
      status: "idle",
      lastMessageTime: null,
      messagesReceived: 0,
      writesApplied: 0,
      errorCount: 0,
    };
  }

  // ─── account map (DB) ───────────────────────────────────────────────────

  async buildAccountMap(full = true) {
    const filter = full ? {} : { createdAt: { $gt: new Date(this.mapBuiltAt || 0) } };

    const accounts = await Account.find(filter)
      .select("mt5Account managerIndex _id user accountType name groupName platform leverage status")
      .lean();

    if (full) {
      this.accountsByManager = new Map();
      this.accountsByUser = new Map();
      this.knownAccountIds.clear();
    }

    let addedCount = 0;
    for (const account of accounts) {
      const mt5Account = toNumber(account.mt5Account);
      if (!mt5Account || this.knownAccountIds.has(mt5Account)) continue;

      // ✅ Use the single active MT5 manager index from env, not the
      // per-account managerIndex field — accounts created before the MT5
      // manager consolidation still carry stale values (e.g. 11) that
      // don't reflect where the account actually lives now. Same fix as
      // depositController.js / withdrawalController.js.
      const managerIndex = toNumber(process.env.Manager_Index) ?? 1;
      const userId = account.user?.toString();

      if (!this.accountsByManager.has(managerIndex)) {
        this.accountsByManager.set(managerIndex, new Map());
      }
      this.accountsByManager.get(managerIndex).set(mt5Account, {
        accountId: account._id,
        userId,
        mt5Account: account.mt5Account,
        accountType: account.accountType,
        name: account.name,
        groupName: account.groupName,
        platform: account.platform,
        leverage: account.leverage,
        status: account.status,
      });

      if (userId) {
        if (!this.accountsByUser.has(userId)) this.accountsByUser.set(userId, new Set());
        this.accountsByUser.get(userId).add(mt5Account);
      }

      this.knownAccountIds.add(mt5Account);
      addedCount++;
    }

    this.mapBuiltAt = Date.now();
    if (full) this.lastFullBuildAt = this.mapBuiltAt;

    if (!full && addedCount > 0) {
      console.log(`➕ MT5 WS sync: picked up ${addedCount} new account(s)`);
      await this.reconcileConnections();
    } else if (full) {
      await this.reconcileConnections();
    }

    return this.accountsByManager;
  }

  async refreshAccountMapIfDue() {
    const now = Date.now();
    if (this.mapBuiltAt === 0) {
      await this.buildAccountMap(true);
    } else if (now - this.lastFullBuildAt > FULL_REBUILD_MS) {
      await this.buildAccountMap(true);
    } else if (now - this.mapBuiltAt > MAP_REFRESH_MS) {
      await this.buildAccountMap(false);
    }
  }

  // opens a connection for any managerIndex we now know about but aren't
  // connected to yet (new manager indexes appearing over time)
  async reconcileConnections() {
    for (const managerIndex of this.accountsByManager.keys()) {
      if (!this.connections.has(managerIndex)) {
        this.connect(managerIndex);
      }
    }
  }

  // ─── lifecycle ───────────────────────────────────────────────────────────

  async startAutoSync(io = null) {
    this.io = io;
    if (this.isRunning) return;
    this.isRunning = true;

    await this.buildAccountMap(true);
    console.log(
      `🔄 MT5 WebSocket account sync started for manager(s): ${[...this.accountsByManager.keys()].join(", ") || "(none yet)"}`
    );

    this.mapRefreshInterval = setInterval(() => {
      this.refreshAccountMapIfDue().catch((err) =>
        console.error("MT5 WS sync: account map refresh failed:", err.message)
      );
    }, MAP_REFRESH_MS);

    this.flushInterval = setInterval(() => this.flush(), FLUSH_MS);
  }

  stopAutoSync() {
    this.isRunning = false;
    if (this.mapRefreshInterval) clearInterval(this.mapRefreshInterval);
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
    console.log("⏹️ MT5 WebSocket account sync stopped");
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
      console.error(`MT5 WS (manager ${managerIndex}): failed to construct socket -`, err.message);
      this.scheduleReconnect(managerIndex);
      return;
    }
    conn.ws = ws;

    const subscribe = () => ws.send(JSON.stringify({ mode: "accounts", manager_index: managerIndex }));

    ws.on("open", () => {
      conn.reconnectAttempts = 0;
      conn.lastMessageAt = Date.now();
      console.log(`✅ MT5 WS connected (manager ${managerIndex})`);

      if (conn.alerted) {
        const downForMs = conn.downSince ? Date.now() - conn.downSince : 0;
        mt5HealthAlerts.alertRecovered(this.io, {
          feedLabel: "account",
          managerIndex,
          downForMs,
        });
        conn.alerted = false;
        conn.downSince = null;
      }

      subscribe();

      conn.heartbeatTimer = setInterval(() => {
        if (Date.now() - conn.lastMessageAt > HEARTBEAT_TIMEOUT_MS) {
          console.warn(`⚠️ MT5 WS (manager ${managerIndex}): stale connection, reconnecting`);
          ws.terminate();
          return;
        }
        try {
          ws.ping();
        } catch (_) {}
      }, HEARTBEAT_MS);

      // periodic full-snapshot reconcile (safety net for any missed "live" ticks)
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
        console.error(`MT5 WS (manager ${managerIndex}): message handling error -`, err.message);
      }
    });

    ws.on("pong", () => {
      conn.lastMessageAt = Date.now();
    });

    ws.on("error", (err) => {
      this.stats.errorCount++;
      conn.lastError = err.message;
      console.error(`MT5 WS (manager ${managerIndex}) error:`, err.message);
    });

    ws.on("close", () => {
      clearInterval(conn.heartbeatTimer);
      clearInterval(conn.resubscribeTimer);
      if (this.isRunning) {
        console.warn(`MT5 WS (manager ${managerIndex}) closed, reconnecting…`);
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
        feedLabel: "account",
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
      return; // not JSON (e.g. a plain pong frame) — ignore
    }

    // "accounts" = full snapshot (array), "live" = one account per message
    // (fired continuously, can be 1000+/sec across the whole manager)
    let items;
    if (payload.type === "accounts" && Array.isArray(payload.data)) {
      items = payload.data;
    } else if (payload.type === "live" && payload.data) {
      items = [payload.data];
    } else {
      return;
    }

    const accountMap = this.accountsByManager.get(managerIndex);
    if (!accountMap || accountMap.size === 0) return;

    for (const item of items) {
      const mt5Account = toNumber(item.login ?? item.Login ?? item.MT5Account);
      if (!mt5Account) continue;

      const entry = accountMap.get(mt5Account);
      if (!entry) continue; // not one of our accounts

      const balance = Number(item.balance ?? 0);
      const equity = Number(item.equity ?? 0);
      const margin = Number(item.margin ?? 0);
      const freeMargin = Number(item.free_margin ?? 0);
      const profit = Number(item.profit ?? 0);
      const credit = Number(item.credit ?? 0);

      const accountKey = entry.accountId.toString();
      const previous = this.liveCache.get(accountKey);
      const changed = !previous || previous.balance !== balance || previous.equity !== equity;

      this.liveCache.set(accountKey, {
        balance,
        equity,
        margin,
        freeMargin,
        marginLevel: Number(item.margin_level ?? 0),
        profit,
        credit,
        leverage: item.leverage ?? entry.leverage,
        isEnable: item.isEnable,
        groupName: item.group_name ?? entry.groupName,
        updatedAt: new Date(),
      });

      if (changed) {
        this.pendingAccountIds.add(accountKey);
        if (entry.userId) this.pendingUserIds.add(entry.userId);
      }
    }
  }

  // batched DB write + Socket.IO emit, called on FLUSH_MS interval instead
  // of per-message (the "live" feed can fire 1000+ times/sec)
  async flush() {
    if (this.pendingAccountIds.size === 0) return;

    const accountIds = [...this.pendingAccountIds];
    const userIds = [...this.pendingUserIds];
    this.pendingAccountIds.clear();
    this.pendingUserIds.clear();

    const bulkOps = accountIds
      .map((accountKey) => {
        const live = this.liveCache.get(accountKey);
        if (!live) return null;
        return {
          updateOne: {
            filter: { _id: accountKey },
            update: { $set: { balance: live.balance, equity: live.equity, updatedAt: new Date() } },
          },
        };
      })
      .filter(Boolean);

    if (bulkOps.length > 0) {
      try {
        const result = await Account.bulkWrite(bulkOps, { ordered: false });
        this.stats.writesApplied += (result.modifiedCount || 0) + (result.upsertedCount || 0);
      } catch (err) {
        this.stats.errorCount++;
        console.error("MT5 WS sync: bulkWrite failed -", err.message);
      }
    }

    for (const userId of userIds) {
      this.emitUserAccounts(userId);
    }
  }

  // aggregates DB-sourced metadata + latest live fields for every account
  // the user owns — pure in-memory, no DB/HTTP round trip. Shared by the
  // Socket.IO emit below and by getUserAccountsSnapshot() for controllers
  // that want to read this cache directly instead of hitting the DB.
  buildUserAccountList(userId) {
    const mt5Accounts = this.accountsByUser.get(userId);
    if (!mt5Accounts || mt5Accounts.size === 0) return [];

    const accounts = [];
    for (const managerAccountMap of this.accountsByManager.values()) {
      for (const [mt5Account, entry] of managerAccountMap) {
        if (entry.userId !== userId || !mt5Accounts.has(mt5Account)) continue;

        const live = this.liveCache.get(entry.accountId.toString());
        accounts.push({
          _id: entry.accountId,
          mt5Account: entry.mt5Account,
          name: entry.name,
          accountType: entry.accountType,
          groupName: live?.groupName ?? entry.groupName,
          platform: entry.platform,
          leverage: live?.leverage ?? entry.leverage,
          status: entry.status,
          balance: live?.balance ?? 0,
          equity: live?.equity ?? 0,
          margin: live?.margin ?? 0,
          freeMargin: live?.freeMargin ?? 0,
          marginLevel: live?.marginLevel ?? 0,
          profit: live?.profit ?? 0,
          credit: live?.credit ?? 0,
          updatedAt: live?.updatedAt ?? null,
        });
      }
    }
    return accounts;
  }

  // aggregates DB-sourced fields + latest live fields for every account the
  // user owns, and pushes it over Socket.IO
  emitUserAccounts(userId) {
    if (!this.io) return;

    const accounts = this.buildUserAccountList(userId);
    if (accounts.length === 0) return;

    // Rich aggregate payload for anything that wants the full picture...
    this.io.to(`user_${userId}`).emit("accountsUpdated", {
      accounts,
      timestamp: new Date(),
    });
    // ...and the existing lightweight event the frontend's SocketContext
    // already listens for (triggers a react-query refetch of /accounts).
    this.io.to(`user_${userId}`).emit("balanceUpdated", {
      accounts,
      timestamp: new Date(),
    });
  }

  // Read API for controllers: this user's accounts straight from the
  // in-memory maps this service already maintains — zero DB/external-API
  // round trips, and fresher than the DB (which only catches up to the live
  // cache on the next FLUSH_MS batch write). Returns null (not []) when the
  // service hasn't finished building its account map yet — e.g. right after
  // boot — so callers can tell "not ready" apart from "user has no accounts"
  // and fall back to a direct DB read in that case.
  //
  // The account *map* (accountsByManager/accountsByUser) is built from the
  // DB in one shot, so mapBuiltAt flips almost instantly on boot — but the
  // *live* balance/equity numbers only arrive once each manager's WS socket
  // has received its first "accounts" snapshot, which can lag a few seconds
  // behind. Without this check, a request that lands in that window got
  // "live" accounts whose balance/equity were silently defaulted to 0
  // (buildUserAccountList's `live?.balance ?? 0`) — i.e. the client saw a
  // wiped-out balance instead of stale-but-correct numbers. So: only trust
  // the cache once every one of this user's accounts actually has a live
  // entry; otherwise fall back to the DB like the "not ready" case.
  getUserAccountsSnapshot(userId) {
    if (!this.isRunning || this.mapBuiltAt === 0) return null;

    const mt5Accounts = this.accountsByUser.get(userId);
    if (mt5Accounts && mt5Accounts.size > 0) {
      const accountIds = [];
      for (const managerAccountMap of this.accountsByManager.values()) {
        for (const [mt5Account, entry] of managerAccountMap) {
          if (entry.userId === userId && mt5Accounts.has(mt5Account)) {
            accountIds.push(entry.accountId.toString());
          }
        }
      }
      const hasLiveData = accountIds.some((id) => this.liveCache.has(id));
      if (!hasLiveData) return null;
    }

    return this.buildUserAccountList(userId);
  }

  // ─── account directory (shared with mt5TradeWebSocketService) ───────────

  getManagerIndexes() {
    return [...this.accountsByManager.keys()];
  }

  getAccountEntry(managerIndex, mt5Account) {
    return this.accountsByManager.get(managerIndex)?.get(mt5Account);
  }

  getManagerAccounts(managerIndex) {
    return this.accountsByManager.get(managerIndex);
  }

  getUserMt5Accounts(userId) {
    return this.accountsByUser.get(userId);
  }

  // ─── status ──────────────────────────────────────────────────────────────

  getSyncStatus() {
    return {
      isRunning: this.isRunning,
      connections: [...this.connections.entries()].map(([managerIndex, conn]) => ({
        managerIndex,
        connected: conn.ws?.readyState === WebSocket.OPEN,
        reconnectAttempts: conn.reconnectAttempts,
      })),
      totalAccounts: this.knownAccountIds.size,
      ...this.stats,
    };
  }
}

module.exports = new Mt5AccountWebSocketService();
