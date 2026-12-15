// Prints a line and keeps it in a log file as well (data/logs/<name>-<time>.log).
const fs = require('node:fs');
const path = require('node:path');

function createLogger({ dir, name }) {
  let stream = null;
  let file = null;
  if (dir) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      file = path.join(dir, `${name}-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
      stream = fs.createWriteStream(file, { flags: 'a' });
    } catch (error) { stream = null; }
  }
  const log = (line = '') => {
    console.log(line);
    if (stream) stream.write(`${String(line).replace(/\x1b\[[0-9;]*m/g, '')}\n`);   // plain text in the file: no ANSI colour codes
  };
  log.file = file;
  log.close = () => new Promise((resolve) => { if (stream) stream.end(resolve); else resolve(); });
  return log;
}

module.exports = { createLogger };
