// Starts the browser. HEADLESS by default (no window); --show opens a real window so you can watch or log in.
// Each program has its own saved profile folder (cookies, login), so the odds checker and the result checker can run together.
const fs = require('node:fs');

async function launchBrowser({ config, name, show = false }) {
  let chromium;
  try { ({ chromium } = require('playwright')); } catch (error) {
    throw new Error('Playwright is not installed. Run:  npm install');
  }
  const profileDir = config.profileDir(name);
  fs.mkdirSync(profileDir, { recursive: true });
  const options = { headless: !show, viewport: config.viewport, timeout: 60000 };
  if (config.browserChannel && config.browserChannel !== 'chromium') options.channel = config.browserChannel;
  try {
    const context = await chromium.launchPersistentContext(profileDir, options);
    const page = context.pages()[0] || await context.newPage();
    return { context, page, profileDir };
  } catch (error) {
    throw new Error(`Could not start the browser (${String(error.message).split('\n')[0]}).\n  If Google Chrome is not installed, run  npx playwright install chromium  and start with  SIM_BROWSER_CHANNEL=chromium`);
  }
}

module.exports = { launchBrowser };
