#!/usr/bin/env node
// The current financial status and strategy memory, no browser needed.  npm run status   |   npm run status -- --server
const { createConfig } = require('./src/config');
const { parseArgs } = require('./src/args');
const { createOddsStore } = require('./src/odds/oddsStore');
const { createSimStore } = require('./src/sim/simStore');
const { formatStatus } = require('./src/sim/report');
const { createBackendClient } = require('./src/sync/backendClient');
const { deviceId } = require('./src/device');

(async () => {
  const args = parseArgs(process.argv.slice(2), { booleans: ['server'] });
  const config = createConfig();
  const oddsStore = createOddsStore({ file: config.oddsFile, weeks: config.weeks, fixturesPerWeek: config.fixturesPerWeek, winners: config.winners });
  const store = createSimStore({ file: config.stateFile, baseStake: config.baseStake, winners: config.winners, bankroll: config.bankroll });
  let serverLine = null;
  if (args.server) {
    try {
      const client = createBackendClient({ url: config.backendUrl, key: config.syncKey, deviceId: deviceId(config.deviceFile) });
      await client.wake();
      const server = await client.getState();
      serverLine = server.exists ? `version ${server.version} saved ${server.updatedAt} by ${server.deviceId}` : 'nothing saved there yet';
    } catch (error) { serverLine = `unreachable (${error.message})`; }
  }
  console.log(store.existed ? '' : '(no simulation yet: this is what a new one starts with)\n');
  console.log(formatStatus({ store, oddsSummary: oddsStore.summary(), serverLine }));
})();
