// Keeps this device's simulation memory and the backend's copy in step, safely:
//   startup()  fetch the server's newest state if another device saved a newer one (this device's file is backed up first)
//   push()     send this device's state; the server refuses (409) if somebody saved in between, so nothing is overwritten
//   pull()     replace this device's state with the server's
// "version" is the server's counter; this device remembers the last one it saw.
const { backupFile } = require('../store');
const { SyncError } = require('./backendClient');

function createSyncManager({ client, store, backupDir, log = () => {} }) {
  const describe = (error) => (error instanceof SyncError ? error.message : String(error.message || error));

  async function startup({ force = false } = {}) {
    let server;
    try { server = await client.getState(); } catch (error) { return { status: 'unreachable', message: describe(error) }; }
    if (!server.exists) return { status: 'ok', version: 0, note: 'the backend has no saved state yet; it is saved after the first round' };
    const seen = store.sync.version;
    if (server.version === seen) return { status: 'ok', version: seen };
    if (server.version > seen) {
      if (store.sync.dirty && !force) {
        return { status: 'conflict', serverVersion: server.version, message: `The backend has version ${server.version} (saved by ${server.deviceId || 'another device'}) but this device has newer changes of its own on top of version ${seen}. Choose one: "npm run sync:pull -- --force" keeps the backend's, "npm run sync:push -- --force" keeps this device's.` };
      }
      const backup = backupFile(store.file, backupDir, `before-pull-v${server.version}`);
      store.adopt(server.state, server.version);
      return { status: 'pulled', version: server.version, note: `fetched the newest state from the backend${backup ? ' (the old local file was backed up)' : ''}` };
    }
    // the server is OLDER than what this device last saw: the backend was reset, or this device's file belongs to another setup
    if (!force) return { status: 'conflict', serverVersion: server.version, message: `The backend is at version ${server.version} but this device last saw version ${seen} (the backend may have been reset). Use "npm run sync:push -- --force" to save this device's state there.` };
    return { status: 'ok', version: seen };
  }

  async function push({ reason = 'run', force = false } = {}) {
    try {
      const result = await client.putState({ payload: store.syncPayload(), baseVersion: store.sync.version, reason, force });
      store.markPushed(result.version);
      return { ok: true, version: result.version };
    } catch (error) {
      if (error instanceof SyncError && error.status === 409) return { ok: false, conflict: true, error: error.message, serverVersion: error.body?.serverVersion };
      return { ok: false, error: describe(error) };
    }
  }

  async function pull({ force = false } = {}) {
    let server;
    try { server = await client.getState(); } catch (error) { return { ok: false, error: describe(error) }; }
    if (!server.exists) return { ok: false, error: 'The backend has no saved state.' };
    if (store.sync.dirty && !force) return { ok: false, error: 'This device has changes that were never sent. Push them first, or add --force to discard them.' };
    const backup = backupFile(store.file, backupDir, `before-pull-v${server.version}`);
    store.adopt(server.state, server.version);
    return { ok: true, version: server.version, backup };
  }

  return { startup, push, pull, unsent: () => store.sync.dirty };
}

module.exports = { createSyncManager };
