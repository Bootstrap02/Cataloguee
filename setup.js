#!/usr/bin/env node
// Writes sim.config.json (backend address, key, starting bankroll).  npm run setup  (asks)  or  --url ... --key ... --bankroll ...
const fs = require('node:fs');
const readline = require('node:readline/promises');
const { createConfig } = require('./src/config');
const { parseArgs } = require('./src/args');
(async () => {
  const args = parseArgs(process.argv.slice(2));
  const config = createConfig();
  const old = (() => { try { return JSON.parse(fs.readFileSync(config.configFile, 'utf8')); } catch (e) { return {}; } })();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (q, d) => (args[q.key] ?? (await rl.question(`${q.text}${d ? ` [${d}]` : ''}: `)).trim()) || d || '';
  const backendUrl = (await ask({ key: 'url', text: 'Backend address (https://...)' }, old.backendUrl)).replace(/\/+$/, '');
  const syncKey = await ask({ key: 'key', text: 'Sync key (LALIGASIM_SYNC_KEY on the backend)' }, old.syncKey);
  const bankroll = Number(await ask({ key: 'bankroll', text: 'Starting balance of the simulated account' }, String(old.bankroll || 10000)));
  rl.close();
  if (!(bankroll > 0)) throw new Error('The starting balance must be a positive number.');
  fs.writeFileSync(config.configFile, `${JSON.stringify({ backendUrl, syncKey, bankroll }, null, 2)}\n`);
  console.log(`Saved ${config.configFile} (it is git-ignored, so the key stays off GitHub).`);
})().catch((e) => { console.error(e.message); process.exit(1); });
