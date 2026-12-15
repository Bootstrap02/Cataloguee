// Everything that is printed: the round tables, the account, the strategy memory, the status.
const pad = (value, width) => String(value).padEnd(width);
const padL = (value, width) => String(value).padStart(width);

const money = (value) => `N${Math.round(Math.abs(value)).toLocaleString('en-US')}`;
// Bright green (bold, ANSI 92) for the current balance, on a real terminal only: piped output, tests and log files stay plain (NO_COLOR / TERM=dumb also turn it off).
const brightGreen = (text) => (process.stdout.isTTY && !process.env.NO_COLOR && process.env.TERM !== 'dumb' ? `\x1b[1;92m${text}\x1b[0m` : text);
const signed = (value) => `${value < 0 ? '-' : '+'}${money(value)}`;
const label = (won) => (won ? 'WON' : 'LOST');
const score = (pair) => (pair ? `${pair.home}-${pair.away}` : '?');

function formatRound(report, { roundNumber = null, season = null, oddsAt = null, account = null } = {}) {
  const lines = [];
  lines.push(`\n==== WEEK ${report.week}${roundNumber ? `  (simulated round #${roundNumber}${season ? `, season ${season}` : ''})` : ''} ${'='.repeat(30)}`);
  if (oddsAt) lines.push(`stored odds taken ${oddsAt.replace('T', ' ').slice(0, 16)}`);
  if (report.status === 'SKIPPED') {
    lines.push(`SKIPPED: ${report.reason}. Nothing staked, nothing settled.`);
    return lines.join('\n');
  }
  lines.push('RESULTS (as played)');
  const seen = new Set();
  for (const row of [...report.winners, ...report.options]) {
    const id = `${row.fixture.home}-${row.fixture.away}`;
    if (seen.has(id)) continue;
    seen.add(id);
    lines.push(`  ${pad(`${row.fixture.home} v ${row.fixture.away}`, 10)} HT ${score(row.result.ht)}   FT ${score(row.result.ft)}`);
  }
  lines.push('');
  lines.push(`WINNERS  (correct score)        ${pad('stake', 8)}${pad('odds', 9)}result`);
  for (const w of report.winners) {
    const what = `${w.code} ${w.label}  (${w.fixture.home} v ${w.fixture.away})`;
    lines.push(`  ${pad(what, 28)}${padL(money(w.stake), 7)}  ${padL(w.odds.toFixed(2), 7)}  ${w.placed ? (w.won ? `WON  +${money(w.returns)}` : 'LOST') : 'not bet'}`);
  }
  lines.push('');
  lines.push(`PROTECTING OPTIONS  (ahead at HT, level at FT)  ${pad('', 0)}stake   odds    result`);
  const rows = [...report.options].sort((a, b) => (Number(b.won) - Number(a.won)) || (b.stake - a.stake));
  for (const o of rows) {
    const what = `${o.code} ${o.selection}  (${o.fixture.home} v ${o.fixture.away})`;
    const stake = o.big ? `${money(o.stake)} (${money(o.normal)}+${money(o.big)} big)` : money(o.stake);
    const outcome = !o.placed ? (o.won ? 'WON but not bet (stake under N10)' : 'not bet (stake under N10), carried') : (o.won ? `WON  +${money(o.returns)}` : 'LOST');
    lines.push(`  ${pad(what, 30)}${padL(stake, 8)}  ${padL(o.odds.toFixed(2), 7)}  ${outcome}`);
  }
  lines.push('');
  lines.push(`  WON: ${[...report.winnersHit.map((code) => `${code} 6-0`), ...report.teamWinners].join(', ') || 'nothing'}`);
  lines.push(`  STAKED ${money(report.staked)}  |  RETURNED ${money(report.returned)}  |  NET ${signed(report.net)}`);
  if (account) lines.push(`  >>> ACCOUNT AFTER THIS ROUND: ${brightGreen(`${account.balance < 0 ? '-' : ''}${money(account.balance)}`)}   (${account.net === 0 ? 'level' : `${signed(account.net)} since the start of ${money(account.startingBalance)}`})`);
  return lines.join('\n');
}

function formatAccount(account) {
  const lines = ['ACCOUNT (simulated)'];
  lines.push(`  started with     ${money(account.startingBalance)}`);
  lines.push(`  balance now      ${brightGreen(`${account.balance < 0 ? '-' : ''}${money(account.balance)}`)}`);
  lines.push(`  NET PROFIT/LOSS  ${account.net === 0 ? 'N0' : signed(account.net)}   ${account.net < 0 ? '(losing)' : account.net > 0 ? '(winning)' : ''}`);
  const needed = Math.max(0, account.startingBalance - account.lowestBalance);
  lines.push(`  lowest point     ${account.lowestBalance < 0 ? '-' : ''}${money(account.lowestBalance)}  (${needed > 0 ? `${money(needed)} below the start` : 'never below the start'}); highest ${money(account.highestBalance)}`);
  lines.push(`  staked ${money(account.totalStaked)}  |  returned ${money(account.totalReturned)}  |  rounds played ${account.roundsPlayed}${account.roundsSkipped ? ` (+${account.roundsSkipped} skipped)` : ''}`);
  const hits = Object.entries(account.sixNilHits).filter(([, n]) => n > 0).map(([code, n]) => `${code} x${n}`).join(', ') || 'none yet';
  lines.push(`  6-0 hits: ${hits}  |  protecting wins: ${account.protectWins}`);
  if (account.bestRound) lines.push(`  best round week ${account.bestRound.week} ${signed(account.bestRound.net)}  |  worst round week ${account.worstRound.week} ${signed(account.worstRound.net)}`);
  return lines.join('\n');
}

// What the strategy carries into the next round.
function formatCarried(state) {
  const nonZero = (map) => Object.entries(map || {}).filter(([, value]) => value).sort((a, b) => b[1] - a[1]).map(([code, value]) => `${code} ${money(value)}`);
  const lines = ['STRATEGY MEMORY (carried to the next round)'];
  lines.push(`  winners:         ${state.winners.map((code) => `${code} base ${money(state.bases[code])}, running cost ${money(state.smallDeficits[code])}`).join(' | ')}`);
  lines.push(`  deficits:        ${nonZero(state.privateDef).join(', ') || 'none'}`);
  lines.push(`  big deficits:    ${nonZero(state.bigDef).join(', ') || 'none'}`);
  lines.push(`  broken targets:  ${nonZero(state.brokenTarget).join(', ') || 'none'}   (at N1000 a target is added to the winners' bases)`);
  lines.push(`  bank:            ${money(state.bank || 0)}`);
  return lines.join('\n');
}

function formatStatus({ store, oddsSummary, serverLine = null }) {
  const { account, strategy, cursor, sync } = store.data;
  const lines = [];
  lines.push(formatAccount(account));
  lines.push('');
  lines.push(formatCarried(strategy));
  lines.push('');
  lines.push('PROGRESS');
  lines.push(`  next week expected: ${cursor.nextWeek ?? 'not started yet (the first run simulates the rounds in the Results window)'}   |  last simulated: ${cursor.lastSettledWeek ?? '-'}   |  seasons completed: ${cursor.seasonsCompleted}`);
  if (oddsSummary) lines.push(`  stored odds: ${oddsSummary.complete}/${oddsSummary.total} fixtures${oddsSummary.missing.length ? `  (${oddsSummary.missing.length} missing)` : '  (the whole season)'}`);
  lines.push(`  backend: ${serverLine || (sync.version ? `last saved as version ${sync.version}${sync.dirty ? ', with newer changes NOT yet sent' : ', up to date'}` : 'nothing saved yet')}`);
  return lines.join('\n');
}

// [1,2,3,5,9,10] -> "1-3, 5, 9-10"
function compactWeeks(weeks) {
  const out = [];
  let start = null;
  let prev = null;
  for (const week of [...weeks].sort((a, b) => a - b)) {
    if (start === null) { start = prev = week; continue; }
    if (week === prev + 1) { prev = week; continue; }
    out.push(start === prev ? `${start}` : `${start}-${prev}`);
    start = prev = week;
  }
  if (start !== null) out.push(start === prev ? `${start}` : `${start}-${prev}`);
  return out.join(', ');
}

module.exports = { formatRound, formatAccount, formatCarried, formatStatus, compactWeeks, money, signed, brightGreen };
