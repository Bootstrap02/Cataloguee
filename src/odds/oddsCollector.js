// The ODDS CHECKER loop. Every round the site shows the odds of the round about to be played; this program reads them
// all (the nine HT/FT odds of every fixture, and the 6-0 / 0-6 correct-score odds of Barcelona and Real Madrid) and
// stores the week locally. A whole season is 38 rounds, about 3 minutes each, so a full pass takes roughly 2 hours.
// It stops when all 38 weeks are stored, when the time limit passes, or when you stop it. Nothing is sent anywhere.
//
//   site   readUpcomingRound() -> { number, name, secondsLeft, readAt, matches } | null
//          readRoundOdds(round) -> a week object (see oddsStore.js)
//          reload()                 reload the page (after repeated trouble)
const { describeMissing } = require('./oddsStore');

async function collectOdds({
  site, store, log = console.log, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now,
  shouldStop = () => false, minSeconds = 55, maxMs = 240 * 60 * 1000, pollMs = 1000, refresh = false,
}) {
  const startedAt = now();
  const collected = [];
  const failed = {};
  let errors = 0;
  let announcedWeek = null;
  let announcedWhy = null;
  const say = (week, why, text) => { if (announcedWeek !== week || announcedWhy !== why) { announcedWeek = week; announcedWhy = why; log(text); } };

  log(`Stored so far: ${store.storedCount()}/${store.total} fixtures (a season is ${store.total}; each round adds up to 10).`);
  for (;;) {
    if (shouldStop()) return finish('STOPPED');
    if (!refresh && store.isComplete()) return finish('COMPLETE');
    if (now() - startedAt >= maxMs) return finish('TIME_LIMIT');

    let round;
    try {
      round = await site.readUpcomingRound();
      errors = 0;
    } catch (error) {
      errors += 1;
      log(`  Could not read the page (${String(error.message).split('\n')[0]}) [${errors}].`);
      if (errors >= 10) return finish('FAILED', 'The page could not be read ten times in a row.');
      if (errors % 3 === 0) await site.reload().catch(() => {});
      await sleep(3000);
      continue;
    }
    if (!round || !round.number) { say(null, 'noround', 'Waiting for the next round to appear on the page.'); await sleep(pollMs); continue; }

    // a round is worth reading when it has a fixture we do not have yet (a new season puts the same fixtures in other weeks)
    const need = round.matches && round.matches.length ? store.missingForRound(round.matches) : [`week ${round.number}`];
    if (!need.length && !refresh) { say(round.number, 'have', `Week ${round.number}: all its fixtures are already stored. Waiting for the next round.`); await sleep(pollMs); continue; }
    if (collected.includes(round.number) && refresh) { say(round.number, 'done', `Week ${round.number} was refreshed. Waiting for the next round.`); await sleep(pollMs); continue; }
    if (round.secondsLeft === null || round.secondsLeft < minSeconds) {
      say(round.number, 'late', `Week ${round.number} starts ${round.secondsLeft === null ? 'now' : `in ${Math.round(round.secondsLeft)}s`}: too soon to read everything. Waiting for the next round.`);
      await sleep(pollMs);
      continue;
    }

    log(`Reading Week ${round.number} (${Math.round(round.secondsLeft)}s before it starts; ${need.length} new fixture${need.length === 1 ? '' : 's'})...`);
    announcedWeek = round.number; announcedWhy = 'reading';
    let week;
    try {
      week = await site.readRoundOdds(round);
    } catch (error) {
      failed[round.number] = (failed[round.number] || 0) + 1;
      log(`  Week ${round.number}: could not read the odds (${String(error.message).split('\n')[0]}). Trying again if time allows.`);
      await sleep(1500);
      continue;
    }
    // odds only count when they were read BEFORE kick-off: if the countdown ran out meanwhile, the page may have switched to live odds
    const left = round.secondsLeft - (now() - round.readAt) / 1000;
    if (left < 2) { log(`  Week ${round.number}: the countdown ended while the odds were being read, so they are not trusted. Skipped; it is tried again next season.`); continue; }
    let saved;
    try {
      saved = store.saveWeek(week, { overwrite: refresh });
    } catch (error) {
      failed[round.number] = (failed[round.number] || 0) + 1;
      log(`  ${error.message}`);
      await sleep(1500);
      continue;
    }
    collected.push(round.number);
    log(`  Week ${round.number}: ${saved.added} fixture${saved.added === 1 ? '' : 's'} added (${store.storedCount()}/${store.total} stored; read in ${Math.round((now() - round.readAt) / 1000)}s).`);
  }

  function finish(status, reason = null) {
    const missing = store.missingFixtures();
    const summary = { status, collected, missing, reason, stored: store.storedCount() };
    if (status === 'COMPLETE') log(`\nAll ${store.total} fixtures of the season have their odds stored (${store.file}). You can now run  npm run results.`);
    else log(`\n${status === 'TIME_LIMIT' ? 'Time limit reached.' : status === 'STOPPED' ? 'Stopped.' : `Stopped: ${reason}`} Stored ${summary.stored}/${store.total} fixtures${missing.length ? `; still missing ${describeMissing(missing)}. Run  npm run odds  again to carry on collecting only those.` : '.'}`);
    return summary;
  }
}

module.exports = { collectOdds };
