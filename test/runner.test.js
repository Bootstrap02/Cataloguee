const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOddsStore } = require('../src/odds/oddsStore');
const { createSimStore } = require('../src/sim/simStore');
const { runResults } = require('../src/sim/runner');
const { fullOddsStoreData, cardsFor, seasonSchedule, oddsWeek } = require('./synthetic');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lls-'));
function setup({ withOdds = true } = {}) {
  const dir = tmp();
  const oddsFile = path.join(dir, 'odds.json');
  if (withOdds) fs.writeFileSync(oddsFile, JSON.stringify(fullOddsStoreData()));   // the FIRST-version weekly file: it is converted on load
  return { dir, oddsStore: createOddsStore({ file: oddsFile }), store: createSimStore({ file: path.join(dir, 'state.json') }) };
}
// a fake Results window: it shows the given cards (newest first)
const windowShowing = (cards) => ({ readResultCards: async () => ({ ok: true, cards }) });
const quiet = () => {};
const brief = { checkOdds: false, brief: true };
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

test('your first-version odds file (weeks) is converted: all 380 fixtures stored and complete', () => {
  const { oddsStore } = setup();
  assert.equal(oddsStore.storedCount(), 380);
  assert.equal(oddsStore.isComplete(), true);
  assert.ok(oddsStore.migratedFrom);
});

test('FIRST run takes EVERY round in the Results window, oldest first, and the books add up', async () => {
  const { oddsStore, store, dir } = setup();
  const logs = [];
  const out = await runResults({ site: windowShowing(cardsFor(range(1, 10))), oddsStore, store, log: (l) => logs.push(l), options: brief });
  assert.deepEqual(out.processed.map((p) => p.week), range(1, 10));
  assert.equal(store.account.roundsPlayed, 10);
  const net = out.processed.reduce((sum, p) => sum + p.net, 0);
  assert.equal(store.account.net, net);
  assert.equal(store.account.balance, 10000 + net);
  assert.equal(store.ledger.length, 10);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'state.json'))).account.roundsPlayed, 10);
  assert.match(logs.join('\n'), /Week 10: staked/);
});

test('running again settles nothing twice; when the window slides, only the NEW rounds are simulated', async () => {
  const { oddsStore, store } = setup();
  await runResults({ site: windowShowing(cardsFor(range(1, 10))), oddsStore, store, log: quiet, options: brief });
  const same = await runResults({ site: windowShowing(cardsFor(range(1, 10))), oddsStore, store, log: quiet, options: brief });
  assert.equal(same.processed.length, 0);
  const slid = await runResults({ site: windowShowing(cardsFor(range(4, 13))), oddsStore, store, log: quiet, options: brief });
  assert.deepEqual(slid.processed.map((p) => p.week), [11, 12, 13]);
  assert.equal(store.account.roundsPlayed, 13);
  assert.equal(slid.gaps.length, 0);
});

test('A NEW SEASON PUTS THE SAME FIXTURES IN OTHER WEEKS: the odds are found by fixture, so it still simulates (this was the real-life failure)', async () => {
  const { oddsStore, store } = setup();   // the stored season used the plain schedule
  const out = await runResults({ site: windowShowing(cardsFor(range(1, 10), { scheduleSeed: 5, season: '99999999' })), oddsStore, store, log: quiet, options: brief });
  assert.equal(out.stopped, null);
  assert.equal(out.processed.length, 10);
  // and week 11 really does have other matches this season than in the stored season
  const stored = fullOddsStoreData().weeks['11'].fixtures.map((f) => `${f.home}-${f.away}`);
  const now = seasonSchedule(5)[10].map((f) => `${f.home}-${f.away}`);
  assert.notDeepEqual(stored.sort(), now.sort());
});

test('rounds that left the 10-round window before they were read are reported as a GAP, and the rest is simulated', async () => {
  const { oddsStore, store } = setup();
  await runResults({ site: windowShowing(cardsFor(range(1, 10))), oddsStore, store, log: quiet, options: brief });
  const logs = [];
  const out = await runResults({ site: windowShowing(cardsFor(range(16, 25))), oddsStore, store, log: (l) => logs.push(l), options: brief });
  assert.deepEqual(out.gaps, [11, 12, 13, 14, 15]);
  assert.equal(out.processed.length, 10);
  assert.match(logs.join('\n'), /GAP: Week 11-15/);
});

test('week 38 -> week 1 across two seasons: the season ids keep them apart, the season counter moves', async () => {
  const { oddsStore, store } = setup();
  const entries = [{ week: 36, season: 'A' }, { week: 37, season: 'A' }, { week: 38, season: 'A' }, { week: 1, season: 'B' }, { week: 2, season: 'B' }];
  const out = await runResults({ site: windowShowing(cardsFor(entries)), oddsStore, store, log: quiet, options: brief });
  assert.deepEqual(out.processed.map((p) => p.week), [36, 37, 38, 1, 2]);
  assert.equal(store.cursor.seasonsCompleted, 1);
  assert.equal(store.cursor.nextWeek, 3);
  assert.equal(new Set(store.strategy.settledRounds).size, 5);
  // week 1 of season B is a different card from week 1 of season A
  const again = await runResults({ site: windowShowing(cardsFor([{ week: 1, season: 'A' }, ...entries])), oddsStore, store, log: quiet, options: brief });
  assert.equal(again.processed.length, 0);
});

test('a fixture without stored odds stops the run AT that round, simulates nothing after it, and the next run carries on once the odds exist', async () => {
  const { oddsStore, store, dir } = setup();
  const data = JSON.parse(fs.readFileSync(oddsStore.file));
  // remove one fixture of week 3 of the plain schedule
  const victim = data.weeks['3'].fixtures[0];
  data.weeks['3'].fixtures = data.weeks['3'].fixtures.slice(1);
  fs.writeFileSync(oddsStore.file, JSON.stringify(data));
  const partial = createOddsStore({ file: oddsStore.file });
  const out = await runResults({ site: windowShowing(cardsFor(range(1, 6))), oddsStore: partial, store, log: quiet, options: brief });
  assert.deepEqual(out.processed.map((p) => p.week), [1, 2]);
  assert.equal(out.stopped.code, 'ODDS_MISSING');
  assert.match(out.stopped.reason, new RegExp(`${victim.home}-${victim.away}`));
  assert.match(out.stopped.reason, /npm run odds/);
  assert.equal(store.cursor.lastSettledWeek, 2);
  const complete = createOddsStore({ file: path.join(dir, 'odds.json') });
  complete.saveWeek(oddsWeek(3));   // the odds checker stores the round
  const next = await runResults({ site: windowShowing(cardsFor(range(1, 6))), oddsStore: complete, store, log: quiet, options: brief });
  assert.deepEqual(next.processed.map((p) => p.week), [3, 4, 5, 6]);
});

test('--from-now: the rounds shown are taken as played and only LATER rounds are simulated', async () => {
  const { oddsStore, store } = setup();
  const first = await runResults({ site: windowShowing(cardsFor(range(1, 10))), oddsStore, store, log: quiet, options: { ...brief, fromNow: true } });
  assert.equal(first.processed.length, 0);
  assert.equal(store.cursor.lastSettledWeek, 10);
  const next = await runResults({ site: windowShowing(cardsFor(range(3, 12))), oddsStore, store, log: quiet, options: brief });
  assert.deepEqual(next.processed.map((p) => p.week), [11, 12]);
});

test('--from-week N starts at that round of the window; a week that is not in the window is refused', async () => {
  const { oddsStore, store } = setup();
  const bad = await runResults({ site: windowShowing(cardsFor(range(1, 10))), oddsStore, store, log: quiet, options: { ...brief, fromWeek: 20 } });
  assert.equal(bad.stopped.code, 'FROM_WEEK_NOT_IN_WINDOW');
  const ok = await runResults({ site: windowShowing(cardsFor(range(1, 10))), oddsStore, store, log: quiet, options: { ...brief, fromWeek: 7 } });
  assert.deepEqual(ok.processed.map((p) => p.week), [7, 8, 9, 10]);
  const again = await runResults({ site: windowShowing(cardsFor(range(1, 10))), oddsStore, store, log: quiet, options: { ...brief, fromNow: true } });
  assert.equal(again.stopped.code, 'ALREADY_STARTED');
});

test('an unreadable Results window changes nothing and says so; no odds at all says to collect them', async () => {
  const { oddsStore, store } = setup();
  const out = await runResults({ site: { readResultCards: async () => ({ ok: false, reason: 'issue loading data' }) }, oddsStore, store, log: quiet, options: brief });
  assert.equal(out.stopped.code, 'RESULTS_UNAVAILABLE');
  assert.equal(store.account.roundsPlayed, 0);
  const none = setup({ withOdds: false });
  const o2 = await runResults({ site: windowShowing(cardsFor([1])), oddsStore: none.oddsStore, store: none.store, log: quiet, options: brief });
  assert.equal(o2.stopped.code, 'NO_ODDS');
});

test('--skip-week moves past a round without settling it', async () => {
  const { oddsStore, store } = setup();
  const out = await runResults({ site: windowShowing(cardsFor(range(1, 4))), oddsStore, store, log: quiet, options: { ...brief, skipWeeks: [2] } });
  assert.deepEqual(out.processed.map((p) => p.week), [1, 3, 4]);
  assert.deepEqual(out.skipped, [2]);
  assert.equal(store.account.roundsSkipped, 1);
});

test('every round reports the account balance after it', async () => {
  const { oddsStore, store } = setup();
  const logs = [];
  await runResults({ site: windowShowing(cardsFor(range(1, 3))), oddsStore, store, log: (l) => logs.push(l), options: { checkOdds: false } });
  const lines = logs.filter((l) => /ACCOUNT AFTER THIS ROUND/.test(l));
  assert.equal(lines.length, 3);
  assert.match(lines[0], /since the start of N10,000/);
});

test('with sync: the newest state is fetched first and the new state is sent at the end; a conflict or an unreachable backend stops BEFORE anything is simulated', async () => {
  const { oddsStore, store } = setup();
  const events = [];
  const sync = { startup: async () => { events.push('startup'); return { status: 'ok', version: 3 }; }, unsent: () => store.sync.dirty, push: async (a) => { events.push(`push:${a.reason}`); store.markPushed(4); return { ok: true, version: 4 }; } };
  await runResults({ site: windowShowing(cardsFor(range(1, 3))), oddsStore, store, sync, log: quiet, options: brief });
  assert.equal(events[0], 'startup');
  assert.match(events[1], /weeks 1-3/);
  assert.equal(store.sync.dirty, false);
  for (const status of ['conflict', 'unreachable']) {
    let read = false;
    const site = { readResultCards: async () => { read = true; return { ok: true, cards: [] }; } };
    const out = await runResults({ site, oddsStore, store, sync: { startup: async () => ({ status, message: 'x' }), unsent: () => false, push: async () => { throw new Error('no'); } }, log: quiet, options: brief });
    assert.ok(out.stopped.code.startsWith('SYNC_'));
    assert.equal(read, false);
  }
});

test('the odds check compares the coming round with the odds stored for the SAME fixtures', async () => {
  const { oddsStore, store } = setup();
  const sched = seasonSchedule(2)[6];
  const sameLive = sched.slice(0, 3).map((f) => ({ home: f.home, away: f.away, htft: oddsStore.fixtureOdds(f.home, f.away).htft }));
  const otherLive = sameLive.map((f) => ({ ...f, htft: { ...f.htft, '1/X': f.htft['1/X'] * 1.5 } }));
  const logs = [];
  const run = (live) => runResults({ site: { ...windowShowing(cardsFor([1])), sampleUpcomingOdds: async () => live }, oddsStore, store, log: (l) => logs.push(l), options: { checkOdds: true, brief: true } });
  await run(sameLive);
  assert.match(logs.join('\n'), /3\/3 fixtures of the coming round show exactly the odds stored/);
  logs.length = 0;
  const out = await run(otherLive);
  assert.equal(out.oddsCheck.differing.length, 3);
  assert.match(logs.join('\n'), /WARNING/);
  logs.length = 0;
  await runResults({ site: { ...windowShowing(cardsFor([1])), sampleUpcomingOdds: async () => { throw new Error('page broke'); } }, oddsStore, store, log: (l) => logs.push(l), options: { checkOdds: true, brief: true } });
  assert.match(logs.join('\n'), /Odds check skipped/);
});
