#!/usr/bin/env node
// Only if BetKing ever asks for a login: opens a VISIBLE window on the same saved profile, you log in once, close it.
//   npm run login            (profile for the odds checker)      npm run login -- results
const { createConfig } = require('./src/config');
const { launchBrowser } = require('./src/page/browser');
(async () => {
  const name = process.argv[2] === 'results' ? 'results' : 'odds';
  const config = createConfig();
  const { context, page } = await launchBrowser({ config, name, show: true });
  await page.goto(config.targetUrl).catch(() => {});
  console.log(`Log in in the window (profile "${name}"), then close the window. Headless runs will reuse the login.`);
  await new Promise((resolve) => context.on('close', resolve));
})().catch((e) => { console.error(e.message); process.exit(1); });
