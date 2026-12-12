// The simulated MAIN FINANCIAL ACCOUNT. It starts with a bankroll you choose (default N10,000) and follows every
// simulated round. "net" is the profit or loss since the start (a minus when you are losing); "balance" is the
// bankroll plus that. "lowestBalance" is the deepest the account went INCLUDING the moment a round's stakes were
// out: that is the money you would really have needed to have in the account.
function createAccount({ startingBalance = 10000 } = {}) {
  return {
    startingBalance,
    balance: startingBalance,
    net: 0,
    totalStaked: 0,
    totalReturned: 0,
    lowestBalance: startingBalance,
    highestBalance: startingBalance,
    roundsPlayed: 0,
    roundsSkipped: 0,
    sixNilHits: {},          // { BAR: 1, RMA: 0 }
    protectWins: 0,          // winning HT/FT options
    bestRound: null,         // { week, net }
    worstRound: null,
    lastWeek: null,
    updatedAt: null,
  };
}

function applyRound(account, report, { now = () => new Date() } = {}) {
  const next = { ...account, sixNilHits: { ...account.sixNilHits } };
  next.updatedAt = now().toISOString();
  next.lastWeek = report.week;
  if (report.status !== 'SETTLED') { next.roundsSkipped += 1; return next; }
  // the stakes leave the account when the bets go in; the returns come back when the round ends
  next.lowestBalance = Math.min(next.lowestBalance, next.balance - report.staked);
  next.balance += report.net;
  next.net += report.net;
  next.totalStaked += report.staked;
  next.totalReturned += report.returned;
  next.highestBalance = Math.max(next.highestBalance, next.balance);
  next.lowestBalance = Math.min(next.lowestBalance, next.balance);
  next.roundsPlayed += 1;
  for (const code of report.winnersHit) next.sixNilHits[code] = (next.sixNilHits[code] || 0) + 1;
  next.protectWins += report.teamWinners.length;
  if (!next.bestRound || report.net > next.bestRound.net) next.bestRound = { week: report.week, net: report.net };
  if (!next.worstRound || report.net < next.worstRound.net) next.worstRound = { week: report.week, net: report.net };
  return next;
}

module.exports = { createAccount, applyRound };
