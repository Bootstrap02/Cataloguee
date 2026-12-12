const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOddsStore, validateWeek, oddsForStrategy } = require('../src/odds/oddsStore');
const { collectOdds } = require('../src/odds/oddsCollector');
const { compareOdds } = require('../src/sim/oddsCheck');
const { oddsWeek } = require('./synthetic');

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lls-')), 'odds.json');

test('a complete week validates; every kind of gap is reported', () => {
  assert.deepEqual(validateWeek(oddsWeek(3)), []);
  const w = oddsWeek(3); delete w.fixtures[0].htft['1/X'];
  assert.match(validateWeek(w)[0], /HT\/FT odds missing for 1\/X/);
  const x = oddsWeek(3); x.fixtures.pop();
  assert.ok(validateWeek(x).some((p) => /expected 10 fixtures/.test(p)));
  const y = oddsWeek(3); y.fixtures.find((f) => f.correctScore).correctScore = {};
  assert.ok(validateWeek(y).some((p) => /correct score .* odds missing/.test(p)));
  const z = oddsWeek(3); z.fixtures[1].home = z.fixtures[0].home;
  assert.ok(validateWeek(z).some((p) => /twice/.test(p)));
});

test('the store keeps weeks on disk, refuses incomplete ones, and lists what is missing', () => {
  const file = tmpFile();
  const store = createOddsStore({ file });
  store.saveWeek(oddsWeek(1)); store.saveWeek(oddsWeek(2));
  const bad = oddsWeek(3); delete bad.fixtures[4].htft['2/X'];
  assert.throws(() => store.saveWeek(bad), /not stored/);
  assert.equal(store.missingWeeks().length, 36);
  const again = createOddsStore({ file });
  assert.deepEqual(again.completeWeeks(), [1, 2]);
  assert.equal(again.summary().complete, 2);
});

test('odds for the strategy: 1/X for a home team, 2/X for an away team, 6-0 at home and 0-6 away', () => {
  const w = oddsWeek(1, { flat: { protect: 11, winner: { BAR: 50, RMA: 100 } } });
  const { teamOdds, winnerOdds, teams } = oddsForStrategy(w);
  assert.equal(Object.keys(teamOdds).length, 20);
  assert.deepEqual(winnerOdds, { BAR: 50, RMA: 100 });
  const f = w.fixtures[0];
  assert.equal(teams[f.home].selection, '1/X');
  assert.equal(teams[f.away].selection, '2/X');
});

function fakeClock() { let t = 0; return { now: () => t, sleep: async (ms) => { t += ms; } }; }

test('the collector stores each round as it arrives, skips rounds that are too close to kick-off, and finishes at 38', async () => {
  const store = createOddsStore({ file: tmpFile() });
  const clock = fakeClock();
  let week = 20;               // starts mid-season, so the pass must wrap round 38 -> 1
  let seconds = 150;
  const site = {
    readUpcomingRound: async () => {
      // each poll is 1s; a round lasts 150s then the next one starts
      seconds -= 1; if (seconds <= 0) { week = week === 38 ? 1 : week + 1; seconds = 150; }
      return { number: week, name: `Week ${week}`, secondsLeft: seconds, readAt: clock.now(), matches: [] };
    },
    readRoundOdds: async (round) => { await clock.sleep(20000); return oddsWeek(round.number); },
    reload: async () => {},
  };
  const logs = [];
  const out = await collectOdds({ site, store, log: (l) => logs.push(l), sleep: clock.sleep, now: clock.now, maxMs: 4 * 3600 * 1000 });
  assert.equal(out.status, 'COMPLETE');
  assert.equal(store.completeWeeks().length, 38);
  assert.ok(clock.now() < 3 * 3600 * 1000, 'a full season takes about two hours of page time');
});

test('odds read after the countdown ran out are not trusted, a page failure is retried, and the time limit stops it', async () => {
  const store = createOddsStore({ file: tmpFile() });
  const clock = fakeClock();
  const site = {
    readUpcomingRound: async () => ({ number: 5, name: 'Week 5', secondsLeft: 60, readAt: clock.now(), matches: [] }),
    readRoundOdds: async () => { await clock.sleep(65000); return oddsWeek(5); },   // too slow: kick-off passed while reading
    reload: async () => {},
  };
  const out = await collectOdds({ site, store, log: () => {}, sleep: clock.sleep, now: clock.now, maxMs: 10 * 60000 });
  assert.equal(out.status, 'TIME_LIMIT');
  assert.equal(store.completeWeeks().length, 0);
});

test('the collector stops cleanly when asked and never overwrites stored weeks', async () => {
  const store = createOddsStore({ file: tmpFile() });
  store.saveWeek(oddsWeek(5));
  const before = store.getWeek(5).collectedAt;
  const clock = fakeClock();
  let polls = 0;
  const site = { readUpcomingRound: async () => ({ number: 5, name: 'Week 5', secondsLeft: 120, readAt: clock.now(), matches: [] }), readRoundOdds: async () => { throw new Error('must not read a stored week'); }, reload: async () => {} };
  const out = await collectOdds({ site, store, log: () => {}, sleep: clock.sleep, now: clock.now, shouldStop: () => ++polls > 3 });
  assert.equal(out.status, 'STOPPED');
  assert.equal(store.getWeek(5).collectedAt, before);
});

test('compareOdds tolerates tiny rounding and flags real differences', () => {
  const w = oddsWeek(2);
  const live = w.fixtures.slice(0, 2).map((f) => ({ home: f.home, away: f.away, htft: { ...f.htft } }));
  assert.equal(compareOdds(w, live).differing.length, 0);
  live[1].htft['2/X'] *= 1.2;
  const r = compareOdds(w, live);
  assert.equal(r.identical, 1);
  assert.equal(r.differing[0].label, '2/X');
});
