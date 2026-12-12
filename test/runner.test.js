const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOddsStore } = require('../src/odds/oddsStore');
const { createSimStore } = require('../src/sim/simStore');
const { runResults, weeksToSimulate } = require('../src/sim/runner');
const { fullOddsStoreData, oddsWeek, resultRows } = require('./synthetic');

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'lls-')); }
function setup({ oddsWeeks = 38 } = {}) {
  const dir = tmp();
  const oddsFile = path.join(dir, 'odds.json');
  const data = fullOddsStoreData();
  for (let w = oddsWeeks + 1; w <= 38; w += 1) delete data.weeks[String(w)];
  fs.writeFileSync(oddsFile, JSON.stringify(data));
  return { dir, oddsStore: createOddsStore({ file: oddsFile }), store: createSimStore({ file: path.join(dir, 'state.json') }) };
}
// a fake site: `upcoming` is the week about to be played; results exist for the weeks listed in `finished`
function fakeSite({ upcoming, unreadable = new Set(), calls = [] }) {
  return {
    calls,
    readUpcomingRound: async () => (upcoming === null ? null : { number: upcoming, name: `Week ${upcoming}`, secondsLeft: 120 }),
    readWeekResults: async (week) => { calls.push(week); return unreadable.has(week) ? { ok: false, reason: `The Results window shows Week 3, not Week ${week}.` } : { ok: true, rows: resultRows(week) }; },
  };
}
const quiet = () => {};
const opts = { resultsWaitMs: 0, checkOdds: false, brief: true, fromNow: true };   // fromNow: the tests below that need a first run "from the upcoming round"

test('weeksToSimulate goes round from week 38 back to week 1', () => {
  assert.deepEqual(weeksToSimulate(5, 5), []);
  assert.deepEqual(weeksToSimulate(5, 8), [5, 6, 7]);
  assert.deepEqual(weeksToSimulate(37, 3), [37, 38, 1, 2]);
});

test('FIRST run starts with the round about to be played and simulates nothing earlier; the start is remembered', async () => {
  const { oddsStore, store, dir } = setup();
  const site = fakeSite({ upcoming: 12 });
  const out = await runResults({ site, oddsStore, store, log: quiet, options: opts });
  assert.equal(out.processed.length, 0);
  assert.deepEqual(site.calls, []);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'state.json'))).cursor.nextWeek, 12);   // saved even though nothing was simulated
});

test('the next run simulates every finished week in order, saving after each, and the money adds up', async () => {
  const { oddsStore, store, dir } = setup();
  await runResults({ site: fakeSite({ upcoming: 12 }), oddsStore, store, log: quiet, options: opts });
  const site = fakeSite({ upcoming: 17 });
  const out = await runResults({ site, oddsStore, store, log: quiet, options: opts });
  assert.deepEqual(out.processed.map((p) => p.week), [12, 13, 14, 15, 16]);
  assert.deepEqual(site.calls, [12, 13, 14, 15, 16]);
  assert.equal(store.cursor.nextWeek, 17);
  assert.equal(store.cursor.roundCounter, 5);
  assert.equal(store.account.roundsPlayed, 5);
  const net = out.processed.reduce((sum, p) => sum + p.net, 0);
  assert.equal(store.account.net, net);
  assert.equal(store.account.balance, 10000 + net);
  assert.equal(store.ledger.length, 5);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'state.json'))).account.roundsPlayed, 5);
  // running again before anything new was played does nothing and settles nothing twice
  const again = await runResults({ site: fakeSite({ upcoming: 17 }), oddsStore, store, log: quiet, options: opts });
  assert.equal(again.processed.length, 0);
  assert.equal(store.account.roundsPlayed, 5);
});

test('a week whose results cannot be read stops the run AT that week; the next run carries on from it (no week is ever skipped)', async () => {
  const { oddsStore, store } = setup();
  await runResults({ site: fakeSite({ upcoming: 1 }), oddsStore, store, log: quiet, options: opts });
  const first = await runResults({ site: fakeSite({ upcoming: 6, unreadable: new Set([3]) }), oddsStore, store, log: quiet, options: opts });
  assert.deepEqual(first.processed.map((p) => p.week), [1, 2]);
  assert.equal(first.stopped.code, 'RESULTS_UNAVAILABLE');
  assert.equal(first.stopped.week, 3);
  assert.equal(store.cursor.nextWeek, 3);
  const second = await runResults({ site: fakeSite({ upcoming: 6 }), oddsStore, store, log: quiet, options: opts });
  assert.deepEqual(second.processed.map((p) => p.week), [3, 4, 5]);
  assert.equal(store.account.roundsPlayed, 5);
});

test('a week without stored odds stops the run there and says how to fix it', async () => {
  const { oddsStore, store } = setup({ oddsWeeks: 4 });
  await runResults({ site: fakeSite({ upcoming: 2 }), oddsStore, store, log: quiet, options: opts });
  const out = await runResults({ site: fakeSite({ upcoming: 9 }), oddsStore, store, log: quiet, options: opts });
  assert.deepEqual(out.processed.map((p) => p.week), [2, 3, 4]);
  assert.equal(out.stopped.code, 'ODDS_MISSING');
  assert.match(out.stopped.reason, /npm run odds/);
  assert.equal(store.cursor.nextWeek, 5);
});

test('the season rolls over from week 38 to week 1 and counts the completed season', async () => {
  const { oddsStore, store } = setup();
  await runResults({ site: fakeSite({ upcoming: 36 }), oddsStore, store, log: quiet, options: opts });
  const out = await runResults({ site: fakeSite({ upcoming: 2 }), oddsStore, store, log: quiet, options: opts });
  assert.deepEqual(out.processed.map((p) => p.week), [36, 37, 38, 1]);
  assert.equal(store.cursor.nextWeek, 2);
  assert.equal(store.cursor.seasonsCompleted, 1);
  assert.equal(new Set(store.strategy.settledRounds).size, 4);   // four different round ids
});

test('no stored odds at all: nothing runs and it says to collect them', async () => {
  const dir = tmp();
  const out = await runResults({ site: fakeSite({ upcoming: 5 }), oddsStore: createOddsStore({ file: path.join(dir, 'o.json') }), store: createSimStore({ file: path.join(dir, 's.json') }), log: quiet, options: opts });
  assert.equal(out.stopped.code, 'NO_ODDS');
});

test('when the page week cannot be read nothing is simulated', async () => {
  const { oddsStore, store } = setup();
  const out = await runResults({ site: fakeSite({ upcoming: null }), oddsStore, store, log: quiet, options: opts });
  assert.equal(out.stopped.code, 'WEEK_UNKNOWN');
});

test('a very long catch-up (usually a wrong start week) needs --yes', async () => {
  const { oddsStore, store } = setup();
  await runResults({ site: fakeSite({ upcoming: 30 }), oddsStore, store, log: quiet, options: { ...opts, fromWeek: 5 } });
  const refused = await runResults({ site: fakeSite({ upcoming: 30 }), oddsStore, store, log: quiet, options: opts });
  assert.equal(refused.stopped.code, 'TOO_MANY_WEEKS');
  assert.equal(store.account.roundsPlayed, 0);
  const ok = await runResults({ site: fakeSite({ upcoming: 30 }), oddsStore, store, log: quiet, options: { ...opts, yes: true } });
  assert.equal(ok.processed.length, 25);
});

test('--from-week only works on a first run', async () => {
  const { oddsStore, store } = setup();
  await runResults({ site: fakeSite({ upcoming: 10 }), oddsStore, store, log: quiet, options: opts });
  const out = await runResults({ site: fakeSite({ upcoming: 12 }), oddsStore, store, log: quiet, options: { ...opts, fromWeek: 3 } });
  assert.equal(out.stopped.code, 'ALREADY_STARTED');
});

test('--skip-week moves past a week that can never be read, without settling it', async () => {
  const { oddsStore, store } = setup();
  await runResults({ site: fakeSite({ upcoming: 1 }), oddsStore, store, log: quiet, options: opts });
  const out = await runResults({ site: fakeSite({ upcoming: 4 }), oddsStore, store, log: quiet, options: { ...opts, skipWeeks: [2] } });
  assert.deepEqual(out.processed.map((p) => p.week), [1, 3]);
  assert.deepEqual(out.skipped, [2]);
  assert.equal(store.cursor.nextWeek, 4);
  assert.equal(store.account.roundsSkipped, 1);
});

test('the newest finished week gets a short wait when the Results window has not listed it yet', async () => {
  const { oddsStore, store } = setup();
  await runResults({ site: fakeSite({ upcoming: 9 }), oddsStore, store, log: quiet, options: opts });
  let tries = 0;
  const site = {
    readUpcomingRound: async () => ({ number: 10, name: 'Week 10', secondsLeft: 100 }),
    readWeekResults: async (week) => { tries += 1; return tries < 3 ? { ok: false, reason: 'not listed yet' } : { ok: true, rows: resultRows(week) }; },
  };
  let clock = 0;
  const out = await runResults({ site, oddsStore, store, log: quiet, sleep: async (ms) => { clock += ms; }, now: () => clock, options: { ...opts, resultsWaitMs: 60000 } });
  assert.equal(tries, 3);
  assert.deepEqual(out.processed.map((p) => p.week), [9]);
});

test('with sync: the newest state is fetched first and the new state is sent at the end', async () => {
  const { oddsStore, store } = setup();
  const events = [];
  const sync = {
    startup: async () => { events.push('startup'); return { status: 'ok', version: 3 }; },
    unsent: () => store.sync.dirty,
    push: async (arg) => { events.push(`push:${arg.reason}`); store.markPushed(4); return { ok: true, version: 4 }; },
  };
  await runResults({ site: fakeSite({ upcoming: 5 }), oddsStore, store, sync, log: quiet, options: opts });
  await runResults({ site: fakeSite({ upcoming: 7 }), oddsStore, store, sync, log: quiet, options: opts });
  assert.equal(events[0], 'startup');
  assert.match(events.filter((e) => e.startsWith('push')).pop(), /weeks 5-6/);
  assert.equal(store.sync.dirty, false);
});

test('a backend conflict or an unreachable backend stops BEFORE anything is simulated', async () => {
  const { oddsStore, store } = setup();
  for (const status of ['conflict', 'unreachable']) {
    const sync = { startup: async () => ({ status, message: 'x' }), unsent: () => false, push: async () => { throw new Error('must not push'); } };
    const site = fakeSite({ upcoming: 9 });
    const out = await runResults({ site, oddsStore, store, sync, log: quiet, options: opts });
    assert.ok(out.stopped.code.startsWith('SYNC_'));
    assert.deepEqual(site.calls, []);
  }
});

test('the odds check warns when the page shows other odds than the stored ones, and is silent trouble-wise when it cannot read', async () => {
  const { oddsStore, store } = setup();
  const logs = [];
  const stored = oddsStore.getWeek(7);
  const sameLive = stored.fixtures.slice(0, 3).map((f) => ({ home: f.home, away: f.away, htft: f.htft }));
  const otherLive = sameLive.map((f) => ({ ...f, htft: { ...f.htft, '1/X': f.htft['1/X'] * 1.5 } }));
  await runResults({ site: { ...fakeSite({ upcoming: 7 }), sampleUpcomingOdds: async () => sameLive }, oddsStore, store, log: (l) => logs.push(l), options: { ...opts, checkOdds: true } });
  assert.match(logs.join('\n'), /3\/3 fixtures of Week 7 show exactly the stored odds/);
  logs.length = 0;
  const out = await runResults({ site: { ...fakeSite({ upcoming: 7 }), sampleUpcomingOdds: async () => otherLive }, oddsStore, store, log: (l) => logs.push(l), options: { ...opts, checkOdds: true } });
  assert.equal(out.oddsCheck.differing.length, 3);
  assert.match(logs.join('\n'), /WARNING/);
  logs.length = 0;
  await runResults({ site: { ...fakeSite({ upcoming: 7 }), sampleUpcomingOdds: async () => { throw new Error('page broke'); } }, oddsStore, store, log: (l) => logs.push(l), options: { ...opts, checkOdds: true } });
  assert.match(logs.join('\n'), /Odds check skipped/);
});


// ---- the DEFAULT first run: start at the earliest stored week whose results the site still shows ----
const noNow = { resultsWaitMs: 0, checkOdds: false, brief: true };   // no fromNow, no fromWeek
function setupOnly(weeks) {
  const s = setup();
  const data = JSON.parse(fs.readFileSync(s.oddsStore.file));
  for (let w = 1; w <= 38; w += 1) if (!weeks.includes(w)) delete data.weeks[String(w)];
  fs.writeFileSync(s.oddsStore.file, JSON.stringify(data));
  s.oddsStore = createOddsStore({ file: s.oddsStore.file });
  return s;
}

test('DEFAULT first run (your case: odds for weeks 38,1,2,3,4; the site is about to play week 6): simulates 38,1,2,3,4 and stops at 5 for its missing odds', async () => {
  const { oddsStore, store } = setupOnly([38, 1, 2, 3, 4]);
  const logs = [];
  const out = await runResults({ site: fakeSite({ upcoming: 6 }), oddsStore, store, log: (l) => logs.push(l), options: noNow });
  assert.deepEqual(out.processed.map((p) => p.week), [38, 1, 2, 3, 4]);
  assert.equal(out.stopped.code, 'ODDS_MISSING');
  assert.equal(out.stopped.week, 5);
  assert.equal(store.cursor.nextWeek, 5);
  assert.equal(store.cursor.seasonsCompleted, 1);   // 38 -> 1 crossed
  assert.equal(store.account.roundsPlayed, 5);
  assert.match(logs.join('\n'), /Week 38: staked/);
});

test('every round reports the account balance after it, going down with stakes and up with wins', async () => {
  const { oddsStore, store } = setupOnly([1, 2, 3]);
  const logs = [];
  await runResults({ site: fakeSite({ upcoming: 4 }), oddsStore, store, log: (l) => logs.push(l), options: { ...noNow, brief: false } });
  const lines = logs.filter((l) => /ACCOUNT AFTER THIS ROUND/.test(l));
  assert.equal(lines.length, 3);
  assert.match(lines[0], /since the start of N10,000/);
});

test('the earliest weeks are skipped when the site no longer shows their results: the start moves to the first readable stored week', async () => {
  const { oddsStore, store } = setupOnly([36, 37, 38, 1, 2, 3]);
  const site = fakeSite({ upcoming: 5, unreadable: new Set([36, 37]) });
  const out = await runResults({ site, oddsStore, store, log: quiet, options: noNow });
  assert.deepEqual(out.processed.map((p) => p.week), [38, 1, 2, 3]);
  assert.equal(out.stopped.week, 4);
  // the results read while looking for the start are not read again
  assert.equal(site.calls.filter((w) => w === 38).length, 1);
});

test('nothing readable: it explains and offers --from-now, and changes nothing', async () => {
  const { oddsStore, store } = setupOnly([1, 2, 3]);
  const out = await runResults({ site: fakeSite({ upcoming: 6, unreadable: new Set([1, 2, 3]) }), oddsStore, store, log: quiet, options: noNow });
  assert.equal(out.stopped.code, 'NO_START_FOUND');
  assert.match(out.stopped.reason, /--from-now/);
  assert.equal(store.cursor.nextWeek, null);
});

test('with a whole season of odds the default start is the oldest finished week, and no --yes is needed for it', async () => {
  const { oddsStore, store } = setup();
  const out = await runResults({ site: fakeSite({ upcoming: 10 }), oddsStore, store, log: quiet, options: noNow });
  assert.equal(out.processed[0].week, 11);   // the week after the upcoming one, a season ago
  assert.equal(out.processed.length, 37);
  assert.equal(out.stopped, null);
});
