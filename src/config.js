// Settings for both programs. Everything has a default; sim.config.json (made by `npm run setup`) and environment
// variables override them.
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_URL = 'https://m.betking.com/en-ng/virtuals/scheduled/leagues/kings-liga';

function readFileConfig(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { return {}; }
}

function createConfig(env = process.env, { rootDir = ROOT } = {}) {
  const dataDir = env.SIM_DATA_DIR ? path.resolve(env.SIM_DATA_DIR) : path.join(rootDir, 'data');
  const configFile = env.SIM_CONFIG_FILE ? path.resolve(env.SIM_CONFIG_FILE) : path.join(rootDir, 'sim.config.json');
  const file = readFileConfig(configFile);
  const homeDir = env.SIM_HOME ? path.resolve(env.SIM_HOME) : path.join(os.homedir(), '.laliga-sim');
  const viewport = /^(\d{3,4})x(\d{3,4})$/.exec(env.SIM_VIEWPORT || '');
  return {
    rootDir,
    dataDir,
    configFile,
    oddsFile: path.join(dataDir, 'odds.json'),
    stateFile: path.join(dataDir, 'sim-state.json'),
    deviceFile: path.join(dataDir, 'device-id.txt'),
    backupDir: path.join(dataDir, 'backups'),
    logDir: path.join(dataDir, 'logs'),
    evidenceDir: path.join(dataDir, 'evidence'),

    league: 'laliga',
    weeks: 38,
    fixturesPerWeek: 10,
    winners: ['BAR', 'RMA'],       // the two independent 6-0 bets
    baseStake: 10000,              // split equally between the winners (5000 each)
    bankroll: Number(env.SIM_BANKROLL || file.bankroll) || 10000,   // the simulated main account starts here

    targetUrl: env.SIM_URL || file.url || DEFAULT_URL,
    browserChannel: env.SIM_BROWSER_CHANNEL || file.browserChannel || 'chrome',   // 'chrome' = your installed Chrome; 'chromium' = Playwright's own
    viewport: viewport ? { width: Number(viewport[1]), height: Number(viewport[2]) } : { width: 1280, height: 800 },
    // each program keeps its own browser profile so the two can run at the same time
    profileDir: (name) => (env.SIM_PROFILE_DIR ? path.join(path.resolve(env.SIM_PROFILE_DIR), name) : path.join(homeDir, `profile-${name}`)),

    backendUrl: String(env.SIM_BACKEND_URL || file.backendUrl || '').replace(/\/+$/, ''),
    syncKey: env.SIM_SYNC_KEY || file.syncKey || '',
  };
}

module.exports = { createConfig, DEFAULT_URL };
