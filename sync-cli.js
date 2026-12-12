#!/usr/bin/env node
// npm run sync:push | sync:pull | sync:status      add  -- --force  to settle a conflict
const { createConfig } = require('./src/config');
const { parseArgs } = require('./src/args');
const { createSimStore } = require('./src/sim/simStore');
const { createBackendClient } = require('./src/sync/backendClient');
const { createSyncManager } = require('./src/sync/syncManager');
const { deviceId } = require('./src/device');

(async () => {
  const args = parseArgs(process.argv.slice(2), { booleans: ['force'] });
  const [command] = args._;
  const config = createConfig();
  const store = createSimStore({ file: config.stateFile, baseStake: config.baseStake, winners: config.winners, bankroll: config.bankroll });
  const client = createBackendClient({ url: config.backendUrl, key: config.syncKey, deviceId: deviceId(config.deviceFile) });
  const sync = createSyncManager({ client, store, backupDir: config.backupDir });
  await client.wake({ log: console.log });
  if (command === 'push') {
    const r = await sync.push({ reason: 'manual push', force: Boolean(args.force) });
    console.log(r.ok ? `Sent (version ${r.version}).` : `Not sent: ${r.error}${r.conflict ? '\nThe backend has a newer state. Use  npm run sync:pull  or add  -- --force  to overwrite it with this device.' : ''}`);
    process.exitCode = r.ok ? 0 : 1;
  } else if (command === 'pull') {
    const r = await sync.pull({ force: Boolean(args.force) });
    console.log(r.ok ? `Fetched version ${r.version}${r.backup ? ` (old file kept: ${r.backup})` : ''}.` : `Not fetched: ${r.error}`);
    process.exitCode = r.ok ? 0 : 1;
  } else if (command === 'status') {
    const s = await client.getState();
    console.log(s.exists ? `Backend: version ${s.version}, saved ${s.updatedAt} by ${s.deviceId}. This device last saw version ${store.sync.version}${store.sync.dirty ? ' and has unsent changes' : ''}.` : 'Backend: nothing saved yet.');
  } else { console.log('Usage: npm run sync:push | sync:pull | sync:status'); process.exitCode = 1; }
})().catch((e) => { console.error(e.message); process.exit(1); });
