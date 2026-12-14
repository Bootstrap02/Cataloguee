const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSimStore } = require('../src/sim/simStore');
const { createSyncManager } = require('../src/sync/syncManager');
const { createBackendClient, SyncError } = require('../src/sync/backendClient');

const seen = (store, week) => store.markSeen({ id: `S|${week - 1}`, week: week - 1 });   // leaves nextWeek = week
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lls-'));
function fakeServer() {
  const s = { version: 0, state: null, deviceId: null, puts: [] };
  s.client = {
    getState: async () => (s.version ? { ok: true, exists: true, version: s.version, state: JSON.parse(JSON.stringify(s.state)), deviceId: s.deviceId, updatedAt: 'now' } : { ok: true, exists: false, version: 0, state: null }),
    putState: async ({ payload, baseVersion, force }) => {
      s.puts.push({ baseVersion, force });
      if (!force && baseVersion !== s.version) throw new SyncError('conflict', { status: 409, body: { serverVersion: s.version } });
      s.version += 1; s.state = JSON.parse(JSON.stringify(payload)); s.deviceId = 'x'; return { ok: true, version: s.version };
    },
  };
  return s;
}

test('push saves, pull fetches, and a stale push is refused instead of overwriting', async () => {
  const server = fakeServer();
  const a = createSimStore({ file: path.join(dir(), 's.json') });
  const b = createSimStore({ file: path.join(dir(), 's.json') });
  const syncA = createSyncManager({ client: server.client, store: a, backupDir: dir() });
  const syncB = createSyncManager({ client: server.client, store: b, backupDir: dir() });
  seen(a, 4);
  assert.deepEqual(await syncA.push(), { ok: true, version: 1 });
  assert.equal(a.sync.dirty, false);
  const start = await syncB.startup();               // device B has never synced: it takes the server's state
  assert.equal(start.status, 'pulled');
  assert.equal(b.cursor.nextWeek, 4);
  seen(a, 9); await syncA.push();            // A moves the server to version 2
  seen(b, 7);                                // B changes on top of version 1
  const refused = await syncB.push();
  assert.equal(refused.ok, false);
  assert.equal(refused.conflict, true);
  assert.equal(server.state.cursor.nextWeek, 9);    // nothing was overwritten
  const c = await syncB.startup();
  assert.equal(c.status, 'conflict');
  assert.match(c.message, /sync:pull|sync:push/);
});

test('an unreachable backend is reported, not thrown, and local data is untouched', async () => {
  const store = createSimStore({ file: path.join(dir(), 's.json') });
  seen(store, 3);
  const client = { getState: async () => { throw new SyncError('Cannot reach the backend', { network: true }); }, putState: async () => { throw new SyncError('Cannot reach the backend', { network: true }); } };
  const sync = createSyncManager({ client, store, backupDir: dir() });
  assert.equal((await sync.startup()).status, 'unreachable');
  assert.equal((await sync.push()).ok, false);
  assert.equal(store.sync.dirty, true);              // still waiting to be sent
});

test('the HTTP client sends the key, the base version and the device, and maps errors', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { ok: false, status: 409, json: async () => ({ message: 'old', serverVersion: 5 }) }; };
  const client = createBackendClient({ url: 'https://x.test', key: 'k', deviceId: 'pc-1', fetchImpl });
  await assert.rejects(client.putState({ payload: { a: 1 }, baseVersion: 2, reason: 'run' }), (e) => e.status === 409 && e.body.serverVersion === 5);
  assert.equal(calls[0].url, 'https://x.test/laligasim/state');
  assert.equal(calls[0].init.headers['x-sync-key'], 'k');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.baseVersion, 2); assert.equal(body.deviceId, 'pc-1');
});
