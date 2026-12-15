// One run of the RESULT CHECKER. It never opens a market and never bets. One visit to the Results window gives the last
// ~10 finished rounds ("cards": season id, week, every match's half-time and full-time score). The rounds not simulated yet
// are taken OLDEST FIRST; for each one the stored odds of its fixtures give the stakes, the real scores give the outcome.
//
//   site   readResultCards() -> { ok, cards: [{ id, leagueId, week, rows: [{home, away, halfTime, fullTime}] }] (newest first), reason }
//          sampleUpcomingOdds(count) -> [{ home, away, htft }]      (optional: the "same odds as stored?" check)
//   Everything else (stores, sync, clock) is passed in, so a whole run is tested without a browser.
const { simulateWeek, resultsMap, SimError } = require('./simulate');
const { applyRound } = require('./account');
const { formatRound, formatAccount, formatCarried, compactWeeks, money, signed, brightGreen } = require('./report');
const { compareOdds } = require('./oddsCheck');
const { describeMissing } = require('../odds/oddsStore');
const { nextWeek } = require('../strategy/seasonWeek');

const TOTAL_WEEKS = 38;

async function runResults({ site, oddsStore, store, sync = null, log = console.log, options = {} }) {
  const opts = { fromWeek: null, fromNow: false, skipWeeks: [], checkOdds: true, brief: false, ...options };
  const summary = { processed: [], skipped: [], gaps: [], stopped: null, pushed: null, oddsCheck: null, cards: 0 };
  const stop = (code, reason, extra = {}) => { summary.stopped = { code, reason, ...extra }; log(`\n${reason}`); return summary; };

  // ---- 0. the backend's newest state first (so any device can carry on) ----
  if (sync) {
    const start = await sync.startup({ force: opts.forceSync });
    if (start.status === 'pulled') log(`Backend: ${start.note} (version ${start.version}). Carrying on from it.`);
    else if (start.status === 'ok') log(`Backend: this device is up to date${start.version ? ` (version ${start.version})` : ''}${start.note ? `; ${start.note}` : ''}.`);
    else return stop(start.status === 'conflict' ? 'SYNC_CONFLICT' : 'SYNC_UNREACHABLE', `Backend: ${start.message}\n  Fix the connection, or run without it: add --no-sync (only if you are sure this device has the newest state).`);
  }

  // ---- 1. the stored odds ----
  const coverage = oddsStore.summary();
  if (coverage.complete === 0) return stop('NO_ODDS', 'No odds are stored yet. Run  npm run odds  first (it takes about 2 hours for the whole season).');
  log(`Stored odds: ${coverage.complete}/${coverage.total} fixtures${coverage.missing.length ? ` (missing ${describeMissing(coverage.missing)})` : ' (the whole season)'}.`);

  // ---- 2. ONE visit to the Results window: the last ~10 rounds ----
  const read = await site.readResultCards();
  if (!read.ok) return stop('RESULTS_UNAVAILABLE', `Could not read the Results window: ${read.reason} (a screenshot and the page text are in data/evidence/). Try  npm run results -- --show  to watch it.`);
  const seen = new Set();
  const chronological = [...read.cards].reverse().filter((card) => (seen.has(card.id) ? false : (seen.add(card.id), true)));   // oldest first, no duplicates
  summary.cards = chronological.length;
  if (!chronological.length) return stop('NO_CARDS', 'The Results window showed no finished round.');
  const oldest = chronological[0];
  const newest = chronological[chronological.length - 1];
  log(`The Results window shows ${chronological.length} finished round${chronological.length === 1 ? '' : 's'}: Week ${oldest.week}${chronological.length > 1 ? ` to Week ${newest.week}` : ''} (season ${newest.leagueId}).`);

  // ---- 3. which of them are new ----
  const cursor = store.cursor;
  let fresh;
  if (store.isFirstRun()) {
    if (opts.fromNow) {
      store.markSeen(newest);
      log(`First run (--from-now): Week ${newest.week} is taken as already played. Only rounds after it will be simulated.`);
      fresh = [];
    } else if (opts.fromWeek) {
      const index = chronological.findIndex((card) => card.week === opts.fromWeek);
      if (index === -1) return stop('FROM_WEEK_NOT_IN_WINDOW', `Week ${opts.fromWeek} is not in the Results window any more (it shows Week ${oldest.week} to Week ${newest.week}).`);
      fresh = chronological.slice(index);
      log(`First run: the simulation starts at Week ${opts.fromWeek}.`);
    } else {
      fresh = chronological;
      log(`First run: the simulation starts with the oldest round shown (Week ${oldest.week}).`);
    }
  } else {
    if (opts.fromWeek || opts.fromNow) return stop('ALREADY_STARTED', `The simulation is already running (last simulated: Week ${cursor.lastSettledWeek}). --from-week and --from-now only work on a first run. To start over use --reset.`);
    const index = chronological.findIndex((card) => card.id === cursor.lastCardId);
    if (index >= 0) fresh = chronological.slice(index + 1);
    else { const done = new Set(cursor.settledIds || []); fresh = chronological.filter((card) => !done.has(card.id)); }
    // rounds that left the window before they were read can never be recovered: say so
    const expected = cursor.nextWeek ?? (cursor.lastSettledWeek ? nextWeek(cursor.lastSettledWeek).week : null);
    if (fresh.length && expected) {
      const missed = (fresh[0].week - expected + TOTAL_WEEKS) % TOTAL_WEEKS;
      if (missed > 0) {
        const weeks = Array.from({ length: missed }, (_, i) => ((expected - 1 + i) % TOTAL_WEEKS) + 1);
        summary.gaps.push(...weeks);
        log(`\nGAP: Week ${compactWeeks(weeks)} (${missed} round${missed === 1 ? '' : 's'}) left the Results window before they were read (it only keeps 10 rounds = 30 minutes). They cannot be simulated. Run every 25-30 minutes to avoid this.`);
      }
    }
  }
  if (fresh.length === 0) {
    if (!summary.stopped) log(`\nNothing new: the newest round in the window (Week ${newest.week}) is already simulated. The next one appears about every 3 minutes.`);
  } else {
    log(`New rounds to simulate: Week ${compactWeeks(fresh.map((card) => card.week))} (${fresh.length}).`);
  }

  // ---- 4. round by round, oldest first. A round that cannot be simulated stops the run AT it (later rounds depend on it) ----
  for (const card of fresh) {
    const roundNumber = store.cursor.roundCounter + 1;
    if (opts.skipWeeks.includes(card.week)) {
      const report = { week: card.week, roundId: `R${roundNumber}-W${card.week}`, status: 'SKIPPED', reason: 'skipped by you (--skip-week)', staked: 0, returned: 0, net: 0, winnersHit: [], teamWinners: [] };
      store.commitRound({ report, strategy: store.strategy, account: applyRound(store.account, report), cardId: card.id });
      summary.skipped.push(card.week);
      log(`\nWeek ${card.week}: skipped as you asked. Nothing staked or settled.`);
      continue;
    }
    // the odds of THESE fixtures (a new season puts fixtures in other weeks, so they are looked up by fixture)
    const { fixtures, missing } = oddsStore.fixturesFor(card.rows);
    if (missing.length) {
      return stop('ODDS_MISSING', `STOPPED at Week ${card.week}: no stored odds for ${describeMissing(missing)}. Collect them with  npm run odds, then run this again soon (a round stays in the Results window for about 30 minutes). Or move past this round with  --skip-week ${card.week}.`, { week: card.week });
    }
    let outcome;
    try {
      outcome = simulateWeek({ state: store.strategy, week: card.week, roundId: `R${roundNumber}-W${card.week}`, oddsWeek: { week: card.week, roundName: `Week ${card.week}`, fixtures }, results: resultsMap(card.rows) });
    } catch (error) {
      if (!(error instanceof SimError)) throw error;
      return stop(error.code, `STOPPED at Week ${card.week}: ${error.message}`, { week: card.week });
    }
    const account = applyRound(store.account, outcome.report);
    store.commitRound({ report: outcome.report, strategy: outcome.state, account, cardId: card.id });
    summary.processed.push({ week: card.week, net: outcome.report.net, staked: outcome.report.staked, returned: outcome.report.returned, winnersHit: outcome.report.winnersHit, teamWinners: outcome.report.teamWinners });
    if (opts.brief) {
      log(`Week ${card.week}: staked ${money(outcome.report.staked)}, returned ${money(outcome.report.returned)}, net ${signed(outcome.report.net)}${outcome.report.winnersHit.length ? `  *** ${outcome.report.winnersHit.join(' & ')} 6-0 ***` : ''}${outcome.report.teamWinners.length ? `  (won: ${outcome.report.teamWinners.join(', ')})` : ''}  | balance ${brightGreen(money(account.balance))}`);
    } else {
      log(formatRound(outcome.report, { roundNumber, season: card.leagueId, account }));
    }
  }

  // ---- 5. are the stored odds still the page's odds for the same fixtures? ----
  if (opts.checkOdds && typeof site.sampleUpcomingOdds === 'function') {
    try {
      const live = await site.sampleUpcomingOdds(3);
      if (live.length) {
        summary.oddsCheck = compareOdds(oddsStore, live);
        const c = summary.oddsCheck;
        if (c.differing.length === 0) log(`\nOdds check: ${c.identical}/${c.compared} fixtures of the coming round show exactly the odds stored for them. Good.`);
        else { const d = c.differing[0]; log(`\nOdds check WARNING: ${c.differing.length} of ${c.compared} fixtures of the coming round show different odds from the ones stored for the same fixture (for example ${d.fixture} ${d.label}${d.stored ? `: stored ${d.stored}, page ${d.live}` : ''}). If the odds change from season to season the stored odds are only an approximation; collect them again with  npm run odds -- --reset.`); }
      }
    } catch (error) { log(`\n(Odds check skipped: ${String(error.message).split('\n')[0]})`); }
  }

  // ---- 6. the books ----
  log('');
  log(formatAccount(store.account));
  log('');
  log(formatCarried(store.strategy));

  // ---- 7. send the newest state to the backend ----
  if (sync) {
    if (!sync.unsent()) log('\nBackend: nothing new to send.');
    else {
      const sent = await sync.push({ reason: summary.processed.length ? `run: weeks ${compactWeeks(summary.processed.map((item) => item.week))}` : 'run' });
      summary.pushed = sent;
      if (sent.ok) log(`\nBackend: state sent (version ${sent.version}).`);
      else log(`\nBackend: NOT sent (${sent.conflict ? 'another device saved a newer state' : sent.error}). It is sent after the next run, or press u / run  npm run sync:push.`);
    }
  }
  return summary;
}

module.exports = { runResults };
