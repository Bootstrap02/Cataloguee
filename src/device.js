// A random id for this computer, made once, so the backend can say which device saved a state.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
function deviceId(file) {
  try { return fs.readFileSync(file, 'utf8').trim(); } catch (error) { /* make one */ }
  const id = `pc-${crypto.randomBytes(4).toString('hex')}`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${id}\n`);
  return id;
}
module.exports = { deviceId };
