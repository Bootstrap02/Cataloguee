// The BetKing virtual La Liga page, as the two programs need it. READ ONLY: it opens markets and the Results
// window and reads numbers. It cannot add a selection, open a bet slip or place a bet (that code is not in this project).
const fs = require('node:fs');
const path = require('node:path');
const reader = require('./laLigaReader');
const { createMarketReader } = require('./marketReader');
const { createResultsModalReader, setResultsCaptureDirectory } = require('./resultsModal');
const { parseWeek } = require('../strategy/seasonWeek');
const { HT_FT_LABELS } = require('../odds/oddsStore');

const ROUND_SWITCHER = '[data-testid^="round-switcher-button-"]';
const timerSeconds = (text) => { const m = /(\d{1,2}):(\d{2})/.exec(text || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const numbers = (grid, labels) => {
  const out = {};
  for (const label of labels) { const value = reader.parseOdd(grid?.[label]); if (value !== null) out[label] = value; }
  return out;
};

function createLigaSite({ page, targetUrl, winners = ['BAR', 'RMA'], fixturesPerWeek = 10, evidenceDir = null, log = console.log }) {
  // the Kings Liga page has its own address: the Kings League one with kings-liga at the end
  const ligaUrl = /\/leagues\/[^/?#]+/.test(targetUrl) ? targetUrl.replace(/\/leagues\/[^/?#]+/, '/leagues/kings-liga') : targetUrl;
  const market = createMarketReader({ page, config: {} });
  const resultsReader = createResultsModalReader({ page });
  let evidenceCount = 0;
  if (evidenceDir) { fs.mkdirSync(evidenceDir, { recursive: true }); setResultsCaptureDirectory(evidenceDir); market.setCaptureDirectory(evidenceDir); }

  // page text + screenshot, so a page that does not look as expected can be understood and fixed afterwards
  async function captureEvidence(label) {
    if (!evidenceDir) return;
    evidenceCount += 1;
    const base = path.join(evidenceDir, `${String(evidenceCount).padStart(3, '0')}-${label}`);
    try {
      fs.writeFileSync(`${base}.txt`, await page.evaluate(() => document.body.innerText || ''));
      await page.screenshot({ path: `${base}.png` });
    } catch (error) { /* evidence only */ }
  }

  const onLiga = () => /kings-liga/i.test(page.url());

  async function ensureLiga() {
    if (/login|sign-?in/i.test(page.url())) throw new Error('BetKing is asking for a login. Run  npm run login  once, log in in the window, then try again.');
    if (!onLiga()) {
      await page.goto(ligaUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForSelector('[data-testid="league-round"]', { timeout: 20000 }).catch(() => {});
      await market.clearOverlays().catch(() => {});
    }
    let here = await reader.waitForLigaRound(page, { timeoutMs: 8000 });
    if (here.ok) return true;
    const switched = await reader.switchToLiga(page);
    if (switched.ok) here = await reader.waitForLigaRound(page, { timeoutMs: 15000 });
    if (!here.ok) {
      await captureEvidence('liga-not-found');
      throw new Error(`The La Liga fixtures did not appear (${here.known} teams recognised). If the site wants a login, run  npm run login.`);
    }
    return true;
  }

  async function reload() {
    await page.goto(ligaUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForSelector('[data-testid="league-round"]', { timeout: 20000 }).catch(() => {});
    await market.clearOverlays().catch(() => {});
    await page.waitForTimeout(1500);
  }

  // The round about to be played: the first listed round made of La Liga fixtures. Its countdown is the time left.
  async function readUpcomingRound() {
    await ensureLiga();
    const rounds = await reader.readRounds(page);
    const codes = new Set(reader.LA_LIGA_CODES);
    const round = rounds.find((item) => item.matches.length >= 8 && item.matches.filter((m) => codes.has(m.home.toUpperCase()) || codes.has(m.away.toUpperCase())).length >= 8);
    if (!round) return null;
    return {
      name: round.name, number: parseWeek(round.name), secondsLeft: timerSeconds(round.timer), readAt: Date.now(),
      matches: round.matches.map((m) => ({ home: m.home.toUpperCase(), away: m.away.toUpperCase() })),
    };
  }

  // ---- ODDS ---------------------------------------------------------------------------------------------------------
  // Why a market did not open, in words (the opener records the reason; it used to be thrown away).
  function whyNotOpened(opened) {
    const e = opened.evidence || {};
    const steps = (e.attempts || []).map((a) => a.via + (a.tagged && a.tagged.found === false ? `(${a.tagged.reason})` : '')).join(' > ');
    return [opened.status, e.reason, e.error, e.lastState?.headerCategory ? `page header says "${e.lastState.headerCategory}"` : null, steps ? `steps: ${steps}` : null].filter(Boolean).join(' | ');
  }

  // Opens a market category. If it will not open, the reason is printed and saved (with a screenshot), the page is
  // reloaded to a fresh state (the state the opener was proven from), and it is tried once more.
  async function openCategory(category, round, fixture) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const opened = await market.openMarketCategory(category, { roundName: round.name, home: fixture.home, away: fixture.away }, { market: category });
      if (opened.status === 'MARKET_CATEGORY_OPENED') return opened;
      const why = whyNotOpened(opened);
      log(`    ${category} would not open for ${fixture.home} v ${fixture.away} (try ${attempt}/2): ${why}`);
      if (evidenceDir) {
        try { fs.writeFileSync(path.join(evidenceDir, `open-${category.replace(/\W+/g, '-')}-${fixture.home}-${fixture.away}-try${attempt}.json`), JSON.stringify(opened, null, 2)); } catch (error) { /* evidence only */ }
        await captureEvidence(`open-${category.replace(/\W+/g, '-')}-try${attempt}`);
      }
      if (attempt === 2) throw new Error(`Could not open ${category} for ${fixture.home} v ${fixture.away} (${why})`);
      await reload();
    }
    return null;
  }

  async function readHtFt(round, matches) {
    await openCategory('HT/FT', round, matches[0]);
    const out = [];
    for (const match of matches) {
      const result = await reader.readFixtureGrid(page, round.name, match.home, match.away, { expectedLabels: HT_FT_LABELS });
      out.push({ home: match.home, away: match.away, htft: numbers(result.grid, HT_FT_LABELS) });
    }
    return out;
  }

  // The whole week's odds: nine HT/FT odds per fixture, plus the 6-0 (home) / 0-6 (away) odds for Barcelona and Real Madrid.
  // ORDER matters: Correct Score FIRST on a fresh page (exactly how the live project always opened it), then a reload,
  // then HT/FT from a fresh page too. Each category is opened from the state it was proven from.
  async function readRoundOdds(round) {
    await ensureLiga();
    const scores = {};
    const withWinners = round.matches.filter((m) => winners.includes(m.home) || winners.includes(m.away));
    for (const fixture of withWinners) {
      const labels = [];
      if (winners.includes(fixture.home)) labels.push('6-0');
      if (winners.includes(fixture.away)) labels.push('0-6');
      await openCategory('Correct Score', round, fixture);
      const result = await reader.readFixtureGrid(page, round.name, fixture.home, fixture.away, { expectedLabels: labels });
      scores[`${fixture.home}-${fixture.away}`] = numbers(result.grid, ['6-0', '0-6']);
    }
    if (withWinners.length) await reload();
    const fixtures = await readHtFt(round, round.matches);
    for (const fixture of fixtures) {
      const found = scores[`${fixture.home}-${fixture.away}`];
      if (found) fixture.correctScore = found;
    }
    if (fixtures.length !== fixturesPerWeek) await captureEvidence(`odds-week-${round.number}-fixtures-${fixtures.length}`);
    return { week: round.number, roundName: round.name, collectedAt: new Date().toISOString(), fixtures };
  }

  // A few fixtures' HT/FT odds of the upcoming round, for the "are the stored odds still the page's odds" check.
  async function sampleUpcomingOdds(round, count = 3) {
    await ensureLiga();
    return readHtFt(round, round.matches.slice(0, count));
  }

  // ---- RESULTS ------------------------------------------------------------------------------------------------------
  async function selectWeekChip(week) {
    return page.evaluate(({ selector, wanted }) => {
      const chips = [...document.querySelectorAll(selector)];
      const chip = chips.find((el) => new RegExp(`(^|\\D)${wanted}$`).test((el.textContent || '').replace(/\s+/g, ' ').trim()));
      if (!chip) return false;
      chip.click();
      return true;
    }, { selector: ROUND_SWITCHER, wanted: week });
  }

  // One finished week's results: { ok, rows } or { ok: false, reason }. A week is accepted ONLY when the window
  // itself says "Week N" and lists all fixtures. Three ways to get there, each checked against that text:
  //   1. what the Results window shows now (the latest finished week, or every week if it lists several)
  //   2. select that week's chip on the page, then read the window again
  //   3. click a "Week N" control inside the window
  async function readWeekResults(week) {
    await ensureLiga();
    const wanted = (pageResult) => pageResult.sections?.[week] || null;
    let seen = [];
    const attempt = async (how, options) => {
      const result = await resultsReader.readResultsPage(options);
      seen = Object.keys(result.sections || {}).map(Number);
      const rows = wanted(result);
      return rows && rows.length === fixturesPerWeek ? { ok: true, rows: rows.map((r) => ({ home: r.home, away: r.away, halfTime: r.halfTime, fullTime: r.fullTime })), how } : { ok: false, rows, how };
    };
    let outcome = await attempt('as shown');
    if (!outcome.ok && await selectWeekChip(week)) { await page.waitForTimeout(800); outcome = await attempt('week chip'); }
    if (!outcome.ok) outcome = await attempt('inside the window', { week });
    if (outcome.ok) return outcome;
    await captureEvidence(`results-week-${week}`);
    const why = outcome.rows ? `Week ${week} lists ${outcome.rows.length} results instead of ${fixturesPerWeek}.` : `The Results window shows ${seen.length ? `Week ${seen.join(', ')}` : 'no week'}, not Week ${week} (not played yet, not listed yet, or the window cannot be switched to it).`;
    return { ok: false, reason: `${why} Evidence saved in ${evidenceDir ?? 'no folder'}.` };
  }

  return { ensureLiga, reload, readUpcomingRound, readRoundOdds, sampleUpcomingOdds, readWeekResults, captureEvidence, ligaUrl };
}

module.exports = { createLigaSite, timerSeconds };
