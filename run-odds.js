#!/usr/bin/env node
// ODDS CHECKER. Headless. Reads the odds of every round for a whole season (~2 hours) and keeps them in data/odds.json.
// Nothing is sent to the backend. Resumable: run it again and it only collects what is still missing.
//   npm run odds                 npm run odds -- --show      (watch the browser)
//   --max-minutes 150   --min-seconds 55   --reset (forget stored odds first)
const { createConfig } = require('./src/config');
const { parseArgs, numberArg } = require('./src/args');
const { createLogger } = require('./src/log');
const { createOddsStore } = require('./src/odds/oddsStore');
const { collectOdds } = require('./src/odds/oddsCollector');
const { launchBrowser } = require('./src/page/browser');
const { createLigaSite } = require('./src/page/ligaSite');
const path = require('node:path');

async function main() {
  const args = parseArgs(process.argv.slice(2), { booleans: ['show', 'reset'] });
  const config = createConfig();
  const log = createLogger({ dir: config.logDir, name: 'odds' });
  const store = createOddsStore({ file: config.oddsFile, weeks: config.weeks, fixturesPerWeek: config.fixturesPerWeek, winners: config.winners });
  if (args.reset) { store.reset(); log('Stored odds cleared.'); }
  const maxMinutes = numberArg(args['max-minutes'], 'max-minutes', { min: 1, max: 1000 }) ?? 150;
  const minSeconds = numberArg(args['min-seconds'], 'min-seconds', { min: 10, max: 150 }) ?? 55;

  log(`ODDS CHECKER  (${args.show ? 'visible' : 'headless'} browser, up to ${maxMinutes} minutes). Odds file: ${config.oddsFile}`);
  const { context, page } = await launchBrowser({ config, name: 'odds', show: Boolean(args.show) });
  let stop = false;
  process.on('SIGINT', () => { if (stop) process.exit(1); stop = true; log('\nStopping after the current step (press Ctrl+C again to quit at once)...'); });
  try {
    const site = createLigaSite({ page, targetUrl: config.targetUrl, winners: config.winners, fixturesPerWeek: config.fixturesPerWeek, evidenceDir: path.join(config.evidenceDir, `odds-${Date.now()}`), log });
    const out = await collectOdds({ site, store, log, shouldStop: () => stop, minSeconds, maxMs: maxMinutes * 60000 });
    process.exitCode = out.status === 'COMPLETE' ? 0 : 1;
  } finally {
    await context.close().catch(() => {});
    await log.close();
  }
}
main().catch((error) => { console.error(`\n${error.message}`); process.exit(1); });
