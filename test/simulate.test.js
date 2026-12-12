const test = require('node:test');
const assert = require('node:assert/strict');
const { createState } = require('../src/strategy/laLigaStrategy');
const { simulateWeek, resultsMap, SimError } = require('../src/sim/simulate');
const { createAccount, applyRound } = require('../src/sim/account');
const { oddsWeek, resultRows, schedule } = require('./synthetic');

// every protecting option has odds 11, BAR 6-0 pays 50, RMA 6-0 pays 100 (hand-calculated below)
const flat = { protect: 11, winner: { BAR: 50, RMA: 100 } };
const drawsAll = (week) => resultRows(week, { override: Object.fromEntries(schedule()[week - 1].map((f) => [`${f.home}-${f.away}`, { ht: [0, 0], ft: [0, 0] }])) });

test('round 1 with no history: stakes come straight from the odds, exactly as the live strategy gives them', () => {
  const { state, report } = simulateWeek({ state: createState(), week: 1, roundId: 'R1-W1', oddsWeek: oddsWeek(1, { flat }), results: resultsMap(drawsAll(1)) });
  const stakeOf = (code) => report.winners.find((w) => w.code === code).stake;
  assert.equal(stakeOf('BAR'), 100);            // base 5000 / odds 50
  assert.equal(stakeOf('RMA'), 50);             // base 5000 / odds 100
  assert.ok(report.options.every((o) => o.stake === 15 && o.placed));   // (0 + (100+50)) / (11 - 1)
  assert.equal(report.options.length, 20);
  assert.equal(report.staked, 100 + 50 + 20 * 15);
  assert.equal(report.returned, 0);
  assert.equal(report.net, -450);
  assert.equal(state.smallDeficits.BAR, 100);   // the winners' running cost is carried
  assert.equal(state.smallDeficits.RMA, 50);
  assert.equal(state.privateDef.ATM, 15);       // each losing option carries its stake
  assert.equal(state.open, null);
  assert.deepEqual(state.settledRounds, ['R1-W1']);
});

test('round 2 stakes grow with the carried cost: (target + running cost + own losses) / (odds - 1)', () => {
  let state = createState();
  ({ state } = simulateWeek({ state, week: 1, roundId: 'R1-W1', oddsWeek: oddsWeek(1, { flat }), results: resultsMap(drawsAll(1)) }));
  const { report } = simulateWeek({ state, week: 2, roundId: 'R2-W2', oddsWeek: oddsWeek(2, { flat }), results: resultsMap(drawsAll(2)) });
  // running cost is now BAR 200 + RMA 100 = 300; each option also carries its own 15 of past losses
  assert.ok(report.options.every((o) => o.stake === Math.round((300 + 15) / 10)));   // 31.5 -> 32
});

test('a winning protecting option is repaid stake x odds, and clears its own loss and every winner\'s running cost', () => {
  let state = createState();
  ({ state } = simulateWeek({ state, week: 1, roundId: 'R1-W1', oddsWeek: oddsWeek(1, { flat }), results: resultsMap(drawsAll(1)) }));
  const fixtures = schedule()[1];
  const home = fixtures[2];   // some fixture whose HOME team will lead at half-time and draw at full time
  const rows = resultRows(2, { override: { ...Object.fromEntries(fixtures.map((f) => [`${f.home}-${f.away}`, { ht: [0, 0], ft: [0, 0] }])), [`${home.home}-${home.away}`]: { ht: [1, 0], ft: [1, 1] } } });
  const out = simulateWeek({ state, week: 2, roundId: 'R2-W2', oddsWeek: oddsWeek(2, { flat }), results: resultsMap(rows) });
  assert.deepEqual(out.report.teamWinners, [home.home]);
  const bet = out.report.options.find((o) => o.code === home.home);
  assert.equal(bet.returns, Math.round(bet.stake * 11));
  assert.equal(out.report.returned, bet.returns);
  assert.equal(out.state.privateDef[home.home], 0);
  assert.equal(out.state.smallDeficits.BAR, 0);
  assert.equal(out.state.smallDeficits.RMA, 0);
});

test('an AWAY team wins its protecting option with half-time lead and a draw (2/X)', () => {
  const fixtures = schedule()[0];
  const f = fixtures[4];
  const rows = resultRows(1, { override: { ...Object.fromEntries(fixtures.map((x) => [`${x.home}-${x.away}`, { ht: [0, 0], ft: [0, 0] }])), [`${f.home}-${f.away}`]: { ht: [0, 2], ft: [2, 2] } } });
  const { report } = simulateWeek({ state: createState(), week: 1, roundId: 'R1-W1', oddsWeek: oddsWeek(1, { flat }), results: resultsMap(rows) });
  assert.deepEqual(report.teamWinners, [f.away]);
});

test('a 6-0 resets ONLY that winner: its base and running cost; the other keeps its own', () => {
  let state = createState();
  ({ state } = simulateWeek({ state, week: 1, roundId: 'R1-W1', oddsWeek: oddsWeek(1, { flat }), results: resultsMap(drawsAll(1)) }));
  const fixtures = schedule()[1];
  const rma = fixtures.find((f) => f.home === 'RMA' || f.away === 'RMA');
  const rows = resultRows(2, { override: { ...Object.fromEntries(fixtures.map((f) => [`${f.home}-${f.away}`, { ht: [0, 0], ft: [0, 0] }])), [`${rma.home}-${rma.away}`]: rma.home === 'RMA' ? { ht: [3, 0], ft: [6, 0] } : { ht: [0, 3], ft: [0, 6] } } });
  const out = simulateWeek({ state, week: 2, roundId: 'R2-W2', oddsWeek: oddsWeek(2, { flat }), results: resultsMap(rows) });
  assert.deepEqual(out.report.winnersHit, ['RMA']);
  assert.equal(out.state.smallDeficits.RMA, 0);
  assert.equal(out.state.bases.RMA, 5000);
  assert.equal(out.state.smallDeficits.BAR, 200);   // Barcelona's own cost survives
  const winner = out.report.winners.find((w) => w.code === 'RMA');
  assert.equal(winner.returns, Math.round(winner.stake * 100));
});

test('Barcelona v Real Madrid: both 6-0 bets are placed; at most one can win', () => {
  const fixtures = schedule()[0].map((f) => ({ ...f }));
  const clasico = [{ home: 'BAR', away: 'RMA' }, ...fixtures.filter((f) => ![f.home, f.away].some((c) => c === 'BAR' || c === 'RMA'))];
  // fill the week back to 10 fixtures with the two teams that lost their opponents
  const left = new Set(clasico.flatMap((f) => [f.home, f.away]));
  const rest = schedule()[0].flatMap((f) => [f.home, f.away]).filter((c) => !left.has(c));
  while (rest.length) clasico.push({ home: rest.shift(), away: rest.shift() });
  const odds = oddsWeek(1, { flat, fixtures: clasico });
  const bar = odds.fixtures[0];
  bar.correctScore = { '6-0': 50, '0-6': 100 };
  const rows = resultRows(1, { fixtures: clasico, override: { 'BAR-RMA': { ht: [3, 0], ft: [6, 0] } } });
  const { report } = simulateWeek({ state: createState(), week: 1, roundId: 'R1-W1', oddsWeek: odds, results: resultsMap(rows) });
  assert.equal(report.winners.filter((w) => w.placed).length, 2);
  assert.deepEqual(report.winnersHit, ['BAR']);
});

test('an option whose stake is under N10 is not bet, still counts as a loss and carries forward', () => {
  // very high protect odds make the stake tiny: (0 + 150) / (1000 - 1) rounds to 0
  const { state, report } = simulateWeek({ state: createState(), week: 1, roundId: 'R1-W1', oddsWeek: oddsWeek(1, { flat: { protect: 1000, winner: { BAR: 50, RMA: 100 } } }), results: resultsMap(drawsAll(1)) });
  assert.ok(report.options.every((o) => !o.placed));
  assert.equal(report.staked, 150);   // only the two winners
  assert.equal(state.privateDef.ATM, 0);   // 0 stake -> nothing to carry, still an (empty) loss
});

test('missing or partial results change nothing and say exactly what is missing', () => {
  const state = createState();
  const rows = drawsAll(1).slice(0, 8);
  assert.throws(() => simulateWeek({ state, week: 1, roundId: 'R1', oddsWeek: oddsWeek(1, { flat }), results: resultsMap(rows) }), (error) => error instanceof SimError && error.code === 'RESULTS_INCOMPLETE' && /no result for/.test(error.message));
  const noHt = drawsAll(1).map((r, i) => (i === 0 ? { ...r, halfTime: null } : r));
  assert.throws(() => simulateWeek({ state, week: 1, roundId: 'R1', oddsWeek: oddsWeek(1, { flat }), results: resultsMap(noHt) }), /half-time or full-time score missing/);
  assert.equal(state.open, null);
});

test('results from a DIFFERENT fixture list than the stored odds are refused (the odds belong to another schedule)', () => {
  assert.throws(() => simulateWeek({ state: createState(), week: 5, roundId: 'R5', oddsWeek: oddsWeek(5, { flat }), results: resultsMap(drawsAll(6)) }), (e) => e.code === 'RESULTS_INCOMPLETE');
});

test('the same round id can never be settled twice', () => {
  const first = simulateWeek({ state: createState(), week: 1, roundId: 'R1-W1', oddsWeek: oddsWeek(1, { flat }), results: resultsMap(drawsAll(1)) });
  assert.throws(() => simulateWeek({ state: first.state, week: 1, roundId: 'R1-W1', oddsWeek: oddsWeek(1, { flat }), results: resultsMap(drawsAll(1)) }), /already settled/);
});

test('the account follows net, balance and the lowest point including the stakes of a round', () => {
  let account = createAccount({ startingBalance: 10000 });
  account = applyRound(account, { status: 'SETTLED', week: 1, staked: 450, returned: 0, net: -450, winnersHit: [], teamWinners: [] });
  assert.equal(account.balance, 9550);
  assert.equal(account.net, -450);
  assert.equal(account.lowestBalance, 9550);
  account = applyRound(account, { status: 'SETTLED', week: 2, staked: 900, returned: 3000, net: 2100, winnersHit: ['BAR'], teamWinners: ['ATM'] });
  assert.equal(account.balance, 11650);
  assert.equal(account.lowestBalance, 9550 - 900);   // 8650: the money had to exist when the stakes went out
  assert.equal(account.highestBalance, 11650);
  assert.deepEqual(account.sixNilHits, { BAR: 1 });
  assert.equal(account.protectWins, 1);
  assert.deepEqual(account.bestRound, { week: 2, net: 2100 });
  assert.deepEqual(account.worstRound, { week: 1, net: -450 });
  account = applyRound(account, { status: 'SKIPPED', week: 3 });
  assert.equal(account.roundsSkipped, 1);
  assert.equal(account.balance, 11650);
});
