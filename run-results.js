#!/usr/bin/env node
// RESULT CHECKER + SIMULATION. Headless. Run it every 25-30 minutes. It reads which week is about to be played and the
// finished weeks' results, simulates the strategy on the STORED odds as if the bets had been placed (nothing is ever
// bet), prints the books, and sends the current state to the backend.
//   npm run results
//   --show              watch the browser            --no-sync       do not talk to the backend
//   --every 30          keep running, once every 30 minutes (keys: u = send now, r = run now, q = quit)
//   (default first run: starts at the EARLIEST stored week whose results the site still shows, and simulates up to the latest)
//   --from-week N       first run only: start at this week instead      --from-now   first run only: start with the round about to be played
//   --bankroll N        first run only: the starting balance of the simulated account (default 10000)
//   --skip-week N       move past a week that can never be read (repeatable)       --brief   one line per week
//   --reset             start the simulation over (a backup of the old state is kept)   --yes  confirm a long catch-up
//   --no-check-odds     skip the "are the stored odds still the page's odds" check       --force  settle a sync conflict
const path = require('node:path');
const { createConfig } = require('./src/config');
const { parseArgs, numberArg } = require('./src/args');
const { createLogger } = require('./src/log');
const { backupFile } = require('./src/store');
const { createOddsStore } = require('./src/odds/oddsStore');
const { createSimStore } = require('./src/sim/simStore');
const { runResults } = require('./src/sim/runner');
const { launchBrowser } = require('./src/page/browser');
const { createLigaSite } = require('./src/page/ligaSite');
const { createBackendClient } = require('./src/sync/backendClient');
const { createSyncManager } = require('./src/sync/syncManager');
const { deviceId } = require('./src/device');

async function main() {
  const args = parseArgs(process.argv.slice(2), { booleans: ['show', 'sync', 'brief', 'reset', 'yes', 'force', 'check-odds', 'from-now'], multi: ['skip-week'] });
  const config = createConfig();
  if (args.bankroll !== undefined) config.bankroll = numberArg(args.bankroll, 'bankroll', { min: 1 });
  const log = createLogger({ dir: config.logDir, name: 'results' });
  const useSync = args.sync !== false;
  const every = numberArg(args.every, 'every', { min: 1, max: 600 });
  const oddsStore = createOddsStore({ file: config.oddsFile, weeks: config.weeks, fixturesPerWeek: config.fixturesPerWeek, winners: config.winners });

  if (args.reset) { const kept = backupFile(config.stateFile, config.backupDir, 'before-reset'); if (kept) { require('node:fs').unlinkSync(config.stateFile); log(`Simulation reset. The old state was kept in ${kept}`); } }
  const store = createSimStore({ file: config.stateFile, baseStake: config.baseStake, winners: config.winners, bankroll: config.bankroll });
  if (args.bankroll !== undefined && store.existed && !args.reset) log('(--bankroll only applies to a new simulation; this one keeps its starting balance. Use --reset to start over.)');

  let sync = null;
  if (useSync) {
    const client = createBackendClient({ url: config.backendUrl, key: config.syncKey, deviceId: deviceId(config.deviceFile) });
    sync = createSyncManager({ client, store, backupDir: config.backupDir, log });
    log('Backend: waking it up if it is asleep...');
    try { await client.wake({ log }); } catch (error) { log(`Backend: ${error.message}`); }
    if (args.reset) {   // a reset must be able to replace what the backend holds: build on its current version
      try { const server = await client.getState(); store.data.sync.version = server.exists ? server.version : 0; store.data.sync.dirty = true; store.save(); } catch (error) { log(`Backend: ${error.message}`); }
    }
  }

  log(`RESULT CHECKER / SIMULATION  (${args.show ? 'visible' : 'headless'} browser; no bets are ever placed)`);
  const { context, page } = await launchBrowser({ config, name: 'results', show: Boolean(args.show) });
  let quit = false;
  let wake = () => {};
  const site = createLigaSite({ page, targetUrl: config.targetUrl, winners: config.winners, fixturesPerWeek: config.fixturesPerWeek, evidenceDir: path.join(config.evidenceDir, `results-${Date.now()}`), log });
  const options = {
    fromNow: Boolean(args['from-now']),
    fromWeek: numberArg(args['from-week'], 'from-week', { min: 1, max: 38, integer: true }) ?? null,
    skipWeeks: (args['skip-week'] || []).map((w) => numberArg(w, 'skip-week', { min: 1, max: 38, integer: true })),
    yes: Boolean(args.yes), brief: Boolean(args.brief), checkOdds: args['check-odds'] !== false, forceSync: Boolean(args.force),
  };
  let busy = false;
  if (every && process.stdin.isTTY) {
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
    process.stdin.on('data', async (key) => {
      if (key === '\u0003' || key === 'q') { quit = true; wake(); log('\nQuitting after the current step...'); }
      else if (key === 'r') wake();
      else if (key === 'u' && sync && !busy) { const sent = await sync.push({ reason: 'manual (u)' }); log(sent.ok ? `Backend: state sent (version ${sent.version}).` : `Backend: not sent (${sent.error}).`); }
    });
    log('Keys while waiting: u = send to the backend now, r = run now, q = quit.');
  }
  try {
    do {
      busy = true;
      if (every) await site.reload().catch(() => {});
      try { await runResults({ site, oddsStore, store, sync, log, options: { ...options, fromWeek: store.cursor.nextWeek === null ? options.fromWeek : null } }); } catch (error) { log(`\nRun failed: ${error.message}`); if (!every) process.exitCode = 1; }
      busy = false;
      if (every && !quit) {
        log(`\nNext run in ${every} minutes (${new Date(Date.now() + every * 60000).toLocaleTimeString()}).`);
        await new Promise((resolve) => { wake = resolve; setTimeout(resolve, every * 60000); });
      }
    } while (every && !quit);
  } finally {
    await context.close().catch(() => {});
    await log.close();
    if (process.stdin.isTTY && every) process.stdin.setRawMode(false);
    process.exit(process.exitCode || 0);
  }
}
main().catch((error) => { console.error(`\n${error.message}`); process.exit(1); });
