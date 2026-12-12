// Small file helpers. Every write goes to a temporary file first and is then renamed over the real one, so a crash
// or a power cut can never leave a half-written odds or state file.
const fs = require('node:fs');
const path = require('node:path');

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw new Error(`Could not read ${file}: ${error.message}. If the file is damaged, move it away (a copy is never deleted by this program).`);
  }
}

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`);
  fs.renameSync(temporary, file);
}

// Keep a dated copy of a file before it is replaced (for the sync pull and for resets).
function backupFile(file, dir, label) {
  if (!fs.existsSync(file)) return null;
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${path.basename(file, '.json')}-${label}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.copyFileSync(file, target);
  return target;
}

module.exports = { readJson, writeJsonAtomic, backupFile };
