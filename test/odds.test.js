const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOddsStore, validateWeek, oddsForStrategy } = require('../src/odds/oddsStore');
const { seasonSchedule } = require('./synthetic');
const { collectOdds } = require('../src/odds/oddsCollector');
const { compareOdds } = require('../src/sim/oddsCheck');
const { oddsWeek } = require('./synthetic');

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lls-')), 'odds.json');

test('a complete round validates; every kind of gap is reported', () => {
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

test('the store files odds BY FIXTURE, keeps what it has, refuses incomplete rounds, and knows what is missing', () => {
  const file = tmpFile();
  const store = createOddsStore({ file });
  assert.deepEqual(store.saveWeek(oddsWeek(1)), { added: 10 });
  assert.deepEqual(store.saveWeek(oddsWeek(1)), { added: 0 });          // nothing stored twice, nothing overwritten
  const bad = oddsWeek(2); delete bad.fixtures[4].htft['2/X'];
  assert.throws(() => store.saveWeek(bad), /not stored/);
  assert.equal(store.storedCount(), 10);
  assert.equal(store.missingFixtures().length, 370);
  assert.equal(createOddsStore({ file }).storedCount(), 10);             // it is on disk
  const first = oddsWeek(1).fixtures[0];
  assert.ok(store.fixtureOdds(first.home, first.away));
  assert.equal(store.fixtureOdds(first.away, first.home), null);         // the reverse fixture is another fixture
});

test('a round in ANOTHER season (same fixtures, other weeks) is looked up by fixture', () => {
  const store = createOddsStore({ file: tmpFile() });
  for (let w = 1; w <= 38; w += 1) store.saveWeek(oddsWeek(w));
  assert.equal(store.isComplete(), true);
  const other = seasonSchedule(4)[10];
  const found = store.fixturesFor(other.map((f) => ({ home: f.home, away: f.away })));
  assert.equal(found.fixtures.length, 10);
  assert.deepEqual(found.missing, []);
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

test('the collector reads rounds as they come, across a season change, and stops when all 380 fixtures are stored', async () => {
  const store = createOddsStore({ file: tmpFile() });
  const clock = fakeClock();
  let season = 0; let week = 20; let seconds = 150;     // starts mid-season: the rest of this season, then the NEXT (reshuffled) season
  const site = {
    readUpcomingRound: async () => {
      seconds -= 1;
      if (seconds <= 0) { if (week === 38) { week = 1; season += 1; } else week += 1; seconds = 150; }
      const matches = seasonSchedule(season === 0 ? 0 : 6)[week - 1].map((f) => ({ home: f.home, away: f.away }));
      return { number: week, name: `Week ${week}`, secondsLeft: seconds, readAt: clock.now(), matches };
    },
    readRoundOdds: async (round) => { await clock.sleep(20000); return oddsWeek(round.number, { fixtures: round.matches }); },
    reload: async () => {},
  };
  const out = await collectOdds({ site, store, log: () => {}, sleep: clock.sleep, now: clock.now, maxMs: 6 * 3600 * 1000 });
  assert.equal(out.status, 'COMPLETE');
  assert.equal(store.storedCount(), 380);
});

test('rounds whose fixtures are all stored are not read again; odds read after the countdown ran out are not trusted; the time limit stops it', async () => {
  const store = createOddsStore({ file: tmpFile() });
  store.saveWeek(oddsWeek(5));
  const clock = fakeClock();
  const matches = oddsWeek(5).fixtures.map((f) => ({ home: f.home, away: f.away }));
  let reads = 0;
  const skipSite = { readUpcomingRound: async () => ({ number: 5, name: 'Week 5', secondsLeft: 120, readAt: clock.now(), matches }), readRoundOdds: async () => { reads += 1; return oddsWeek(5); }, reload: async () => {} };
  let polls = 0;
  const stopped = await collectOdds({ site: skipSite, store, log: () => {}, sleep: clock.sleep, now: clock.now, shouldStop: () => ++polls > 3 });
  assert.equal(stopped.status, 'STOPPED');
  assert.equal(reads, 0);
  const next = oddsWeek(6).fixtures.map((f) => ({ home: f.home, away: f.away }));
  const slow = { readUpcomingRound: async () => ({ number: 6, name: 'Week 6', secondsLeft: 60, readAt: clock.now(), matches: next }), readRoundOdds: async () => { await clock.sleep(65000); return oddsWeek(6); }, reload: async () => {} };
  const out = await collectOdds({ site: slow, store, log: () => {}, sleep: clock.sleep, now: clock.now, maxMs: 10 * 60000 });
  assert.equal(out.status, 'TIME_LIMIT');
  assert.equal(store.storedCount(), 10);
});

test('compareOdds tolerates tiny rounding, flags real differences, and flags fixtures it has no odds for', () => {
  const store = createOddsStore({ file: tmpFile() });
  const w = oddsWeek(2);
  store.saveWeek(w);
  const live = w.fixtures.slice(0, 2).map((f) => ({ home: f.home, away: f.away, htft: { ...f.htft } }));
  assert.equal(compareOdds(store, live).differing.length, 0);
  live[1].htft['2/X'] *= 1.2;
  const r = compareOdds(store, live);
  assert.equal(r.identical, 1);
  assert.equal(r.differing[0].label, '2/X');
  const unknown = compareOdds(store, [{ home: 'RMA', away: 'BAR', htft: {} }]);
  assert.equal(unknown.differing[0].label, 'not stored');
});
