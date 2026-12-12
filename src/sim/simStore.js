// Everything the simulation remembers between runs, in ONE file (data/sim-state.json):
//   strategy  the strategy's memory: winners' bases and running costs, every team's deficit, big deficits, broken targets, bank
//   account   the simulated main financial account (bankroll, balance, net, lowest point, totals)
//   cursor    which week comes next (the strategy is sequential, so weeks are never skipped or repeated)
//   ledger    one short money row per simulated round (no match results: only what was staked, returned and the balance)
//   sync      which backend version this device last saw, and whether there is anything not yet sent
// The first four are exactly what the backend stores. `sync` stays on this machine.
const { readJson, writeJsonAtomic } = require('../store');
const { createState } = require('../strategy/laLigaStrategy');
const { createAccount } = require('./account');
const { nextWeek } = require('../strategy/seasonWeek');

const LEDGER_KEPT = 600;

function freshData({ baseStake, winners, bankroll }, now) {
  const at = now().toISOString();
  return {
    schema: 1, kind: 'laliga-sim', createdAt: at, updatedAt: at,
    strategy: createState({ baseStake, winners }),
    account: createAccount({ startingBalance: bankroll }),
    cursor: { nextWeek: null, lastSettledWeek: null, roundCounter: 0, seasonsCompleted: 0 },
    ledger: [],
    sync: { version: 0, dirty: false, lastPushedAt: null, lastPulledAt: null },
  };
}

function createSimStore({ file, baseStake = 10000, winners = ['BAR', 'RMA'], bankroll = 10000, now = () => new Date() }) {
  const existing = readJson(file, null);
  let data = existing || freshData({ baseStake, winners, bankroll }, now);
  if (!data.sync) data.sync = { version: 0, dirty: false, lastPushedAt: null, lastPulledAt: null };

  const store = {
    file,
    existed: Boolean(existing),
    get data() { return data; },
    get strategy() { return data.strategy; },
    get account() { return data.account; },
    get cursor() { return data.cursor; },
    get ledger() { return data.ledger; },
    get sync() { return data.sync; },
    save() { data.updatedAt = now().toISOString(); writeJsonAtomic(file, data); },
    reload() { data = readJson(file, null) || data; },
    // nothing has been simulated yet
    isFresh() { return data.cursor.roundCounter === 0 && data.account.roundsPlayed === 0 && data.account.roundsSkipped === 0; },
    // The first run picks where the simulation starts (the round about to be played, or --from-week).
    setStartWeek(week) { data.cursor.nextWeek = week; data.sync.dirty = true; store.save(); },
    // One finished round: new strategy memory, new account, the cursor moves on, a money row is added. ONE write, so a
    // crash can never leave the strategy and the account out of step.
    commitRound({ report, strategy, account }) {
      const following = nextWeek(report.week);   // 38 rolls over to 1: a season is complete
      data.strategy = strategy;
      data.account = account;
      data.cursor = {
        nextWeek: following.week,
        lastSettledWeek: report.week,
        roundCounter: data.cursor.roundCounter + 1,
        seasonsCompleted: data.cursor.seasonsCompleted + (following.rolledOver ? 1 : 0),
      };
      data.ledger = [...data.ledger, {
        round: data.cursor.roundCounter, week: report.week, status: report.status,
        staked: report.staked, returned: report.returned, net: report.net, balance: account.balance,
        sixNil: report.winnersHit, protectWins: report.teamWinners.length, at: now().toISOString(),
      }].slice(-LEDGER_KEPT);
      data.sync.dirty = true;
      store.save();
    },
    // what the backend stores (nothing about match results, nothing local)
    syncPayload() {
      return { strategy: data.strategy, account: data.account, cursor: data.cursor, ledger: data.ledger };
    },
    // replace this device's memory with the server's (the caller backs the old file up first)
    adopt(payload, version) {
      data = { ...data, strategy: payload.strategy, account: payload.account, cursor: payload.cursor, ledger: payload.ledger || [], sync: { ...data.sync, version, dirty: false, lastPulledAt: now().toISOString() } };
      store.save();
    },
    markPushed(version) { data.sync = { ...data.sync, version, dirty: false, lastPushedAt: now().toISOString() }; store.save(); },
  };
  return store;
}

module.exports = { createSimStore, LEDGER_KEPT };
