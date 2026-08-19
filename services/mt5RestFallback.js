// Backend/services/mt5RestFallback.js
//
// One-off REST poll for live balance/equity/profit, used only when
// mt5AccountWebSocketService's persistent feed has no live data yet for an
// account — e.g. the manager's websocket hasn't connected (outage on the
// upstream socket host) or hasn't sent its first snapshot since boot. This
// is the same GetUserInfoByAccounts endpoint the old polling-based
// accountSyncService used, kept as a targeted fallback rather than the
// primary path so a websocket outage degrades to "slightly slower" instead
// of "stuck on whatever the DB last had".
const { metaApi } = require("../API/metaApi");
const Account = require("../models/client/Account");
const tradeSyncService = require("./tradeSyncService");

const toNumber = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? undefined : parsed;
};

// accounts: array of { mt5Account, managerIndex } (DB account docs work
// as-is). Groups by managerIndex since GetUserInfoByAccounts is scoped to
// one manager per call. Returns Map<mt5Account (number), {balance, equity,
// profit}> — an account whose REST call failed or wasn't in the response is
// simply absent, so callers keep the DB value for just that subset.
//
// Also persists the fetched balance/equity straight to the Account
// documents (bulkWrite) so the DB doesn't stay stale for the rest of the
// outage — previously this fallback only patched the one API response that
// triggered it — and kicks off a trade sync (tradeSyncService) in the
// background so closed trades keep getting captured too instead of waiting
// on its own 30s timer, since a websocket outage is exactly the kind of gap
// where that timer alone might not feel fast enough.
async function fetchLiveBalancesFromRest(accounts) {
  const byManager = new Map();
  for (const acc of accounts) {
    const mt5Account = toNumber(acc.mt5Account);
    if (!mt5Account) continue;
    const managerIndex =
      toNumber(acc.managerIndex) ?? toNumber(process.env.Manager_Index) ?? 1;
    if (!byManager.has(managerIndex)) byManager.set(managerIndex, []);
    byManager.get(managerIndex).push(mt5Account);
  }

  const result = new Map();

  await Promise.all(
    [...byManager.entries()].map(async ([managerIndex, mt5Accounts]) => {
      try {
        const response = await metaApi.post("/GetUserInfoByAccounts", {
          Manager_Index: managerIndex,
          MT5Accounts: mt5Accounts,
        });
        if (Array.isArray(response.data)) {
          for (const info of response.data) {
            const mt5Account = toNumber(
              info.MT5Account ?? info.Login ?? info.login,
            );
            if (!mt5Account) continue;
            result.set(mt5Account, {
              balance: Number(info.Balance ?? info.balance ?? 0),
              equity: Number(info.Equity ?? info.equity ?? 0),
              profit: Number(info.Profit ?? info.profit ?? 0),
            });
          }
        }
      } catch (err) {
        console.error(
          `MT5 REST fallback failed for manager ${managerIndex}:`,
          err.message,
        );
      }
    }),
  );

  if (result.size > 0) {
    const bulkOps = [...result.entries()].map(([mt5Account, live]) => ({
      updateOne: {
        filter: { mt5Account: String(mt5Account) },
        update: { $set: { balance: live.balance, equity: live.equity, updatedAt: new Date() } },
      },
    }));
    Account.bulkWrite(bulkOps, { ordered: false }).catch((err) =>
      console.error("MT5 REST fallback: DB balance write failed -", err.message),
    );

    // fire-and-forget — don't make the caller's response wait on a trade sync
    tradeSyncService
      .syncTrades()
      .catch((err) => console.error("MT5 REST fallback: trade sync failed -", err.message));
  }

  return result;
}

module.exports = { fetchLiveBalancesFromRest };
