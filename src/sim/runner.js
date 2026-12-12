// One run of the RESULT CHECKER. It never opens a market and never bets: it only reads which week is about to be
// played and the finished weeks' results, then simulates the strategy week by week on the STORED odds.
//
//   site   readUpcomingRound() -> { number, name, secondsLeft } | null
//          readWeekResults(week) -> { ok, rows: [{home, away, halfTime, fullTime}], reason }
//          sampleUpcomingOdds(round, count) -> [{ home, away, htft }]      (optional)
//   Everything else (stores, sync, clock) is passed in, so the whole run is tested without a browser.
const { simulateWeek, resultsMap, SimError } = require('./simulate');
const { applyRound } = require('./account');
const { formatRound, formatAccount, formatCarried, compactWeeks, money, signed } = require('./report');
const { compareOdds } = require('./oddsCheck');
const { isValidWeek } = require('../strategy/seasonWeek');

const TOTAL_WEEKS = 38;

// the weeks from `next` up to (not including) `upcoming`, going round from 38 to 1: these are finished and not yet simulated
function weeksToSimulate(next, upcoming) {
  const count = (upcoming - next + TOTAL_WEEKS) % TOTAL_WEEKS;
  return Array.from({ length: count }, (_, index) => ((next - 1 + index) % TOTAL_WEEKS) + 1);
}

// The weeks from the OLDEST finished one (the week after `upcoming`, a season ago) up to the newest, in time order.
function chronologicalWeeks(upcoming) {
  return Array.from({ length: TOTAL_WEEKS - 1 }, (_, index) => ((upcoming + index) % TOTAL_WEEKS) + 1);
}

// The earliest week that has stored odds and whose results can be read. Only the first week of each run of stored weeks is a
// candidate (a week inside a run is reached by simulating forward from the start of it).
async function findStartWeek({ site, oddsStore, upcoming, readCache, log, maxFailedReads = 8 }) {
  const order = chronologicalWeeks(upcoming);
  let failed = 0;
  for (let i = 0; i < order.length; i += 1) {
    if (!oddsStore.hasWeek(order[i]) || (i > 0 && oddsStore.hasWeek(order[i - 1]))) continue;
    for (let j = i; j < order.length && oddsStore.hasWeek(order[j]); j += 1) {
      const week = order[j];
      const read = await site.readWeekResults(week);
      if (read.ok) { readCache.set(week, read); return { week }; }
      failed += 1;
      log(`  Week ${week}: results not on the site any more (${String(read.reason || '').split('.')[0]}).`);
      if (failed >= maxFailedReads) return { week: null, reason: `Tried ${failed} stored weeks and the site shows none of their results. If the Results window only keeps the latest weeks, start from now with  npm run results -- --from-now  or pick a week with  --from-week N.` };
    }
  }
  return { week: null, reason: `None of the stored weeks has results on the site (stored odds: ${compactWeeks(oddsStore.completeWeeks())}). Collect more odds with  npm run odds, or start from the round about to be played with  npm run results -- --from-now.` };
}

async function runResults({ site, oddsStore, store, sync = null, log = console.log, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now, options = {} }) {
  const opts = { fromWeek: null, fromNow: false, skipWeeks: [], yes: false, checkOdds: true, brief: false, resultsWaitMs: 60000, maxWeeksWithoutConfirm: 20, maxFailedProbes: 8, ...options };
  const summary = { processed: [], skipped: [], stopped: null, pushed: null, oddsCheck: null, upcoming: null };

  // ---- 0. the backend's newest state first (so any device can carry on) ----
  if (sync) {
    const start = await sync.startup({ force: opts.forceSync });
    if (start.status === 'pulled') log(`Backend: ${start.note} (version ${start.version}). Carrying on from it.`);
    else if (start.status === 'ok') log(`Backend: this device is up to date${start.version ? ` (version ${start.version})` : ''}${start.note ? `; ${start.note}` : ''}.`);
    else {
      summary.stopped = { code: start.status === 'conflict' ? 'SYNC_CONFLICT' : 'SYNC_UNREACHABLE', reason: start.message };
      log(`\nBackend: ${start.message}\n  Fix the connection, or run without it: add --no-sync (only if you are sure this device has the newest state).`);
      return summary;
    }
  }

  // ---- 1. the stored odds ----
  const coverage = oddsStore.summary();
  if (coverage.complete === 0) {
    summary.stopped = { code: 'NO_ODDS', reason: 'No odds are stored yet. Run  npm run odds  first (it takes about 2 hours for the whole season).' };
    log(`\n${summary.stopped.reason}`);
    return summary;
  }
  log(`Stored odds: ${coverage.complete}/${coverage.total} weeks${coverage.missing.length ? ` (missing ${compactWeeks(coverage.missing)})` : ''}.`);

  // ---- 2. which week is about to be played ----
  const upcoming = await site.readUpcomingRound();
  if (!upcoming || !isValidWeek(upcoming.number)) {
    summary.stopped = { code: 'WEEK_UNKNOWN', reason: 'Could not read which La Liga week is about to be played. Check the page (run with --show to watch it).' };
    log(`\n${summary.stopped.reason}`);
    return summary;
  }
  summary.upcoming = upcoming.number;
  log(`The site is about to play Week ${upcoming.number}; finished weeks are the ones before it.`);

  // ---- 3. where the simulation stands ----
  // Results already read while looking for the start are kept, so no week is read twice.
  const readCache = new Map();
  let autoStart = false;
  if (store.cursor.nextWeek === null) {
    let start;
    if (opts.fromWeek) {
      if (!isValidWeek(opts.fromWeek)) throw new Error(`--from-week must be a week from 1 to ${TOTAL_WEEKS}.`);
      start = opts.fromWeek;
      log(`First run: the simulation starts at Week ${start} (your --from-week).`);
    } else if (opts.fromNow) {
      start = upcoming.number;
      log(`First run: the simulation starts with the round about to be played (Week ${start}). Nothing earlier is simulated (--from-now).`);
    } else {
      // DEFAULT: the earliest week that has stored odds AND whose results the site still shows. Everything from there
      // up to the latest finished week is simulated, in order.
      log('First run: looking for the earliest stored week whose results the site still shows...');
      const found = await findStartWeek({ site, oddsStore, upcoming: upcoming.number, readCache, log, maxFailedReads: opts.maxFailedProbes });
      if (!found.week) {
        summary.stopped = { code: 'NO_START_FOUND', reason: found.reason };
        log(`\n${found.reason}`);
        return summary;
      }
      start = found.week;
      autoStart = true;
      log(`The simulation starts at Week ${start}.`);
    }
    store.setStartWeek(start);
  } else if (opts.fromWeek && opts.fromWeek !== store.cursor.nextWeek) {
    summary.stopped = { code: 'ALREADY_STARTED', reason: `The simulation is already running and is at Week ${store.cursor.nextWeek}. --from-week only works on a first run. To start over use --reset.` };
    log(`\n${summary.stopped.reason}`);
    return summary;
  }
  const weeks = weeksToSimulate(store.cursor.nextWeek, upcoming.number);
  if (weeks.length === 0) {
    log(`\nUp to date: the next week to simulate is Week ${store.cursor.nextWeek}, which has not been played yet.`);
  } else {
    if (weeks.length > opts.maxWeeksWithoutConfirm && !opts.yes && !autoStart) {
      summary.stopped = { code: 'TOO_MANY_WEEKS', reason: `That would simulate ${weeks.length} weeks in one go (Week ${weeks[0]} to Week ${weeks[weeks.length - 1]}). That is a lot of history for one run, and it usually means the start week is wrong. If it is right, add --yes.` };
      log(`\n${summary.stopped.reason}`);
      return summary;
    }
    log(`Weeks to simulate: ${compactWeeks(weeks)} (${weeks.length}).`);
  }

  // ---- 4. week by week, in order. A problem stops the run AT that week: weeks are never skipped (the strategy is sequential) ----
  for (let index = 0; index < weeks.length; index += 1) {
    const week = weeks[index];
    const isLast = index === weeks.length - 1;
    const roundNumber = store.cursor.roundCounter + 1;

    if (opts.skipWeeks.includes(week)) {
      const report = { week, roundId: `R${roundNumber}-W${week}`, status: 'SKIPPED', reason: 'skipped by you (--skip-week)', staked: 0, returned: 0, net: 0, winnersHit: [], teamWinners: [] };
      store.commitRound({ report, strategy: store.strategy, account: applyRound(store.account, report) });
      summary.skipped.push(week);
      log(`\nWeek ${week}: skipped as you asked. Nothing staked or settled.`);
      continue;
    }
    const oddsWeek = oddsStore.getWeek(week);
    if (!oddsStore.hasWeek(week)) {
      summary.stopped = { code: 'ODDS_MISSING', week, reason: `The odds for Week ${week} are not stored. Run  npm run odds  to collect them. The next run carries on from Week ${week}.` };
      log(`\nSTOPPED at Week ${week}: ${summary.stopped.reason}`);
      break;
    }

    // the latest finished week can take ~30 seconds to be listed in the Results window: wait a little for it
    const deadline = now() + (isLast ? opts.resultsWaitMs : 0);
    let read;
    for (;;) {
      read = readCache.get(week) || await site.readWeekResults(week);
      readCache.delete(week);
      if (read.ok || now() >= deadline) break;
      log(`  Week ${week} results are not listed yet; checking again in 10 seconds.`);
      await sleep(10000);
    }
    if (!read.ok) {
      summary.stopped = { code: 'RESULTS_UNAVAILABLE', week, reason: `${read.reason || 'The results could not be read.'} The next run carries on from Week ${week}.` };
      log(`\nSTOPPED at Week ${week}: ${summary.stopped.reason}`);
      break;
    }

    let outcome;
    try {
      outcome = simulateWeek({ state: store.strategy, week, roundId: `R${roundNumber}-W${week}`, oddsWeek, results: resultsMap(read.rows) });
    } catch (error) {
      if (!(error instanceof SimError)) throw error;
      summary.stopped = { code: error.code, week, reason: `${error.message} The next run carries on from Week ${week}.` };
      log(`\nSTOPPED at Week ${week}: ${summary.stopped.reason}`);
      break;
    }
    const account = applyRound(store.account, outcome.report);
    store.commitRound({ report: outcome.report, strategy: outcome.state, account });
    summary.processed.push({ week, net: outcome.report.net, staked: outcome.report.staked, returned: outcome.report.returned, winnersHit: outcome.report.winnersHit, teamWinners: outcome.report.teamWinners });
    if (opts.brief) {
      log(`Week ${week}: staked ${money(outcome.report.staked)}, returned ${money(outcome.report.returned)}, net ${signed(outcome.report.net)}${outcome.report.winnersHit.length ? `  *** ${outcome.report.winnersHit.join(' & ')} 6-0 ***` : ''}${outcome.report.teamWinners.length ? `  (won: ${outcome.report.teamWinners.join(', ')})` : ''}  | balance ${money(account.balance)}`);
    } else {
      log(formatRound(outcome.report, { roundNumber, oddsAt: oddsWeek.collectedAt, account }));
    }
  }

  // ---- 5. are the stored odds still the odds on the page? ----
  if (opts.checkOdds && typeof site.sampleUpcomingOdds === 'function' && oddsStore.hasWeek(upcoming.number)) {
    try {
      const live = await site.sampleUpcomingOdds(upcoming, 3);
      if (live.length) {
        summary.oddsCheck = compareOdds(oddsStore.getWeek(upcoming.number), live);
        const c = summary.oddsCheck;
        if (c.differing.length === 0) log(`\nOdds check: ${c.identical}/${c.compared} fixtures of Week ${upcoming.number} show exactly the stored odds. Good.`);
        else log(`\nOdds check WARNING: ${c.differing.length} of ${c.compared} fixtures of Week ${upcoming.number} show DIFFERENT odds from the stored ones (for example ${c.differing[0].fixture} ${c.differing[0].label}: stored ${c.differing[0].stored}, page ${c.differing[0].live}). If the odds change from season to season, the stored odds are only an approximation; collect them again with  npm run odds -- --reset.`);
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

module.exports = { runResults, weeksToSimulate };
