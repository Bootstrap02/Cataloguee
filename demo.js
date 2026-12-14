#!/usr/bin/env node
// OFFLINE DEMO with SYNTHETIC (made-up) odds and scores: shows what a run prints, with no browser and no backend.
// It uses a temporary folder and touches none of your real data.   npm run demo   (add --brief for one line per round)
// To try it on YOUR stored odds (the scores are still made up):   node demo.js --my-odds
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOddsStore } = require('./src/odds/oddsStore');
const { createSimStore } = require('./src/sim/simStore');
const { runResults } = require('./src/sim/runner');
const { createConfig } = require('./src/config');
const { fullOddsStoreData, cardsFor, resultRows } = require('./test/synthetic');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laliga-sim-demo-'));
  const mine = process.argv.includes('--my-odds');
  const oddsFile = path.join(dir, 'odds.json');
  if (mine) fs.copyFileSync(createConfig().oddsFile, oddsFile); else fs.writeFileSync(oddsFile, JSON.stringify(fullOddsStoreData()));
  const oddsStore = createOddsStore({ file: oddsFile });
  const store = createSimStore({ file: path.join(dir, 'state.json') });
  const windowOf = (from, to) => {
    const stored = JSON.parse(fs.readFileSync(oddsFile));
    const cards = [];
    for (let week = from; week <= to; week += 1) {
      const fixtures = stored.weeks ? stored.weeks[String(week)].fixtures.map((f) => ({ home: f.home, away: f.away })) : fullOddsStoreData().weeks[String(week)].fixtures.map((f) => ({ home: f.home, away: f.away }));
      cards.push({ id: `53162839|${week}`, leagueId: '53162839', week, rows: resultRows(week, { seed: 3, fixtures }) });
    }
    return cards.reverse();
  };
  const site = (from, to) => ({ readResultCards: async () => ({ ok: true, cards: windowOf(from, to) }) });
  console.log(`*** DEMO: ${mine ? 'YOUR stored odds, but MADE-UP scores' : 'made-up odds and scores'}, only to show the output ***\n`);
  const brief = process.argv.includes('--brief');
  await runResults({ site: site(1, 10), oddsStore, store, options: { checkOdds: false, brief } });
  console.log('\n--- 30 minutes later: 10 more rounds have been played ---');
  await runResults({ site: site(11, 20), oddsStore, store, options: { checkOdds: false, brief } });
})();
