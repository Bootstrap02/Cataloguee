// A tiny command-line reader: --flag, --no-flag, --key value, --key=value. Keys listed in `multi` may repeat.
function parseArgs(argv, { booleans = [], multi = [] } = {}) {
  const out = { _: [] };
  const isBool = new Set(booleans);
  const isMulti = new Set(multi);
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) { out._.push(token); continue; }
    let key = token.slice(2);
    let value;
    const eq = key.indexOf('=');
    if (eq !== -1) { value = key.slice(eq + 1); key = key.slice(0, eq); }
    if (key.startsWith('no-') && isBool.has(key.slice(3))) { out[key.slice(3)] = false; continue; }
    if (isBool.has(key)) { out[key] = value === undefined ? true : value !== 'false'; continue; }
    if (value === undefined) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { value = next; i += 1; } else value = true;
    }
    if (isMulti.has(key)) out[key] = [...(out[key] || []), value];
    else out[key] = value;
  }
  return out;
}

// "--max-minutes 90" -> 90, with a clear error instead of a silent NaN.
function numberArg(value, name, { min = 0, max = Infinity, integer = false } = {}) {
  if (value === undefined || value === true) return undefined;
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max || (integer && !Number.isInteger(number))) {
    throw new Error(`--${name} must be ${integer ? 'a whole number' : 'a number'} between ${min} and ${max} (got "${value}").`);
  }
  return number;
}

module.exports = { parseArgs, numberArg };
