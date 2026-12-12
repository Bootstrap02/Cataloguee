#!/usr/bin/env node
// OFFLINE DEMO with SYNTHETIC (made-up) odds and results: shows exactly what a run prints, with no browser and no
// backend. It uses a temporary folder and touches none of your real data.   npm run demo
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOddsStore } = require('./src/odds/oddsStore');
const { createSimStore } = require('./src/sim/simStore');
const { runResults } = require('./src/sim/runner');
const { fullOddsStoreData, resultRows } = require('./test/synthetic');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laliga-sim-demo-'));
  fs.writeFileSync(path.join(dir, 'odds.json'), JSON.stringify(fullOddsStoreData()));
  const oddsStore = createOddsStore({ file: path.join(dir, 'odds.json') });
  const store = createSimStore({ file: path.join(dir, 'state.json') });
  const site = (upcoming) => ({ readUpcomingRound: async () => ({ number: upcoming, name: `Week ${upcoming}`, secondsLeft: 120 }), readWeekResults: async (w) => ({ ok: true, rows: resultRows(w, { seed: 3 }) }) });
  console.log('*** SYNTHETIC DATA: made-up odds and scores, only to show the output ***\n');
  await runResults({ site: site(1), oddsStore, store, options: { checkOdds: false } });
  console.log('\n--- 30 minutes later: 10 rounds have been played ---');
  await runResults({ site: site(11), oddsStore, store, options: { checkOdds: false, brief: process.argv.includes('--brief') } });
})();
