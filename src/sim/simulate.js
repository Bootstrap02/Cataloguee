// ONE week of the strategy, simulated. Nothing here touches a website or a file.
//
//   stored odds for the week  ->  the strategy plans every stake (exactly as the live system would)
//   the real result           ->  which of those bets would have won
//   the strategy settles      ->  new deficits, bases, bank ... and the money staked / returned
//
// It follows the live loop (laLigaController.js) rule for rule:
//   * a winner (Barcelona / Real Madrid 6-0) is "placed" when its stake is at least N10; if neither can be placed the
//     round is skipped and nothing is settled
//   * a protecting option (a team's HT/FT "ahead at half-time, level at full time") is placed when its stake
//     (normal + big) is at least N10; below that it is not bet but still counts as a loss and carries forward
//   * a winning option repays its whole ticket (normal + big stake) at its odds
// The one difference: every bet that CAN be placed is treated as placed (a real round can run out of time).
const { planRound, markPlacement, settleRound, discardRound, MIN_STAKE } = require('../strategy/laLigaStrategy');
const { oddsForStrategy } = require('../odds/oddsStore');

class SimError extends Error {
  constructor(code, message) { super(message); this.name = 'SimError'; this.code = code; }
}

const key = (home, away) => `${home}-${away}`;

// rows: [{ home, away, halfTime: {home, away}, fullTime: {home, away} }]  ->  { "RMA-SEV": { ht, ft } }
function resultsMap(rows) {
  const map = {};
  for (const row of rows || []) map[key(row.home, row.away)] = { ht: row.halfTime ? { ...row.halfTime } : null, ft: row.fullTime ? { ...row.fullTime } : null };
  return map;
}

// Did the bet win? kind 'winner': a 6-0 (home) / 0-6 (away) full-time result. kind 'team': ahead at half-time, level at full time.
function betWon(kind, side, result) {
  if (!result || !result.ft) return null;
  if (kind === 'winner') return side === 'HOME' ? result.ft.home === 6 && result.ft.away === 0 : result.ft.home === 0 && result.ft.away === 6;
  if (!result.ht) return null;
  const level = result.ft.home === result.ft.away;
  return side === 'HOME' ? level && result.ht.home > result.ht.away : level && result.ht.away > result.ht.home;
}

// state: the strategy state. week: the stored odds week. results: resultsMap(...). Returns { state, report }.
// Throws SimError (and changes nothing) when the stored odds or the results cannot support the round.
function simulateWeek({ state, week, roundId, oddsWeek, results }) {
  const winners = state.winners;
  const { teamOdds, winnerOdds, teams } = oddsForStrategy(oddsWeek, winners);

  // the results must cover every fixture the odds were stored for: a different fixture list means the stored odds belong to another schedule
  const absent = oddsWeek.fixtures.filter((fixture) => !results[key(fixture.home, fixture.away)]).map((fixture) => `${fixture.home}-${fixture.away}`);
  if (absent.length) throw new SimError('RESULTS_INCOMPLETE', `Week ${week}: no result for ${absent.join(', ')}. The stored odds and the results must be the same fixtures.`);
  const noScore = oddsWeek.fixtures.filter((fixture) => !results[key(fixture.home, fixture.away)].ht || !results[key(fixture.home, fixture.away)].ft).map((fixture) => `${fixture.home}-${fixture.away}`);
  if (noScore.length) throw new SimError('RESULTS_INCOMPLETE', `Week ${week}: half-time or full-time score missing for ${noScore.join(', ')}.`);

  const planned = planRound(state, { roundId, winnerOdds, teamOdds });
  const open = planned.open;
  const placedWinners = state.winners.filter((code) => open.winnerPlans[code]?.playable);
  const base = { week, roundId, results };
  if (placedWinners.length === 0) {
    return { state: discardRound(planned), report: { ...base, status: 'SKIPPED', reason: 'no winner bet could be placed (6-0 odds missing)', staked: 0, returned: 0, net: 0, winners: [], options: [], winnersHit: [], teamWinners: [], wonNotPlaced: [] } };
  }

  // ---- the bets the strategy asks for ----
  const bets = [];
  for (const code of placedWinners) {
    const fixture = oddsWeek.fixtures.find((item) => item.home === code || item.away === code);
    bets.push({ key: code, kind: 'winner', code, side: fixture.home === code ? 'HOME' : 'AWAY', fixture: { home: fixture.home, away: fixture.away }, stake: open.winnerPlans[code].stake, odds: open.winnerPlans[code].odds });
  }
  const placedOptions = Object.entries(open.options).filter(([code, option]) => teams[code] && option.playable);
  for (const [code, option] of placedOptions) {
    bets.push({ key: code, kind: 'team', code, side: teams[code].side, fixture: teams[code].fixture, stake: option.stake, odds: option.odds });
  }
  const marked = markPlacement(planned, { placedWinners, placed: bets.map((bet) => ({ key: bet.key, kind: bet.kind, selection: bet.kind === 'winner' ? (bet.side === 'HOME' ? '6-0' : '0-6') : teams[bet.code].selection, stake: bet.stake, odds: bet.odds, fixture: bet.fixture })) });

  // ---- what the real results say about them ----
  let staked = 0;
  let returned = 0;
  const winnersHit = [];
  const teamWinners = [];
  for (const bet of bets) {
    const result = results[key(bet.fixture.home, bet.fixture.away)];
    bet.result = result;
    bet.won = betWon(bet.kind, bet.side, result);
    staked += bet.stake;
    if (bet.won) {
      bet.returns = Math.round(bet.stake * bet.odds);
      returned += bet.returns;
      (bet.kind === 'winner' ? winnersHit : teamWinners).push(bet.code);
    } else bet.returns = 0;
  }
  // an option that was not placed (stake under N10) but whose result came in: the "won but not placed" list
  const wonNotPlaced = Object.keys(teams).filter((code) => {
    if (bets.some((bet) => bet.kind === 'team' && bet.code === code)) return false;
    return betWon('team', teams[code].side, results[key(teams[code].fixture.home, teams[code].fixture.away)]) === true;
  });
  // the ticket of an option is its normal stake PLUS its big stake, so when it wins both are repaid
  const bigWinners = teamWinners.filter((code) => (open.bigStakes[code] || 0) > 0);
  const settled = settleRound(marked, { winnersHit, teamWinners, bigWinners });

  const optionRows = Object.entries(open.options).filter(([code]) => teams[code]).map(([code, option]) => {
    const bet = bets.find((item) => item.kind === 'team' && item.code === code);
    const result = results[key(teams[code].fixture.home, teams[code].fixture.away)];
    return { code, selection: teams[code].selection, side: teams[code].side, fixture: teams[code].fixture, odds: option.odds, normal: option.normal, big: option.big, stake: option.stake, placed: Boolean(bet), won: betWon('team', teams[code].side, result) === true, returns: bet ? bet.returns : 0, result };
  });
  const winnerRows = state.winners.map((code) => {
    const plan = open.winnerPlans[code];
    const bet = bets.find((item) => item.kind === 'winner' && item.code === code);
    const fixture = oddsWeek.fixtures.find((item) => item.home === code || item.away === code);
    const side = fixture.home === code ? 'HOME' : 'AWAY';
    const result = results[key(fixture.home, fixture.away)];
    return { code, side, label: side === 'HOME' ? '6-0' : '0-6', fixture: { home: fixture.home, away: fixture.away }, odds: plan.odds, stake: plan.stake, placed: Boolean(bet), won: betWon('winner', side, result) === true, returns: bet ? bet.returns : 0, result };
  });

  return {
    state: settled,
    report: { ...base, status: 'SETTLED', staked, returned, net: returned - staked, winners: winnerRows, options: optionRows, winnersHit, teamWinners, bigWinners, wonNotPlaced },
  };
}

module.exports = { simulateWeek, resultsMap, betWon, SimError, MIN_STAKE };
