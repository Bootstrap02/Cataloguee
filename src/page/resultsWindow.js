// [Copied unchanged from the Cataloguea project (automation/observer/resultsWindow.js): the reader that already takes the Results window's last 10 rounds in one visit.]
// Drives the BetKing page for the observer: pick a league tab, open its Results window (the list icon next to the week
// chips, the same control the betting project already uses), scroll through the window collecting the round cards,
// and close it again. Nothing is ever bet and nothing is typed: it only clicks tabs and reads text.
const { parseResultsCards } = require('./resultsCards');
const { belongsToLeague } = require('./leagueCheck');

const ANY_LEAGUE_TAB = '^KINGS\\s+(LEAGUE|LIGA|CHAMPIONS|ITALIANO|BUNDL?IGA)$';
const ROOT = 'data-observer-root';
const TAB = 'data-observer-tab';
const SCROLLER = 'data-observer-scroll';

function createResultsWindow({ page, log = () => {}, listUrl, settleMs = 700, evidence = async () => {}, screenshot = async () => {} }) {
  const wait = (ms) => page.waitForTimeout(ms);
  const snap = async (name) => { try { await screenshot(name); } catch (error) { /* evidence only */ } };

  // Click a league tab. The tab of the league that is open shows its countdown instead of its name, so when the wanted
  // tab has no readable name, it is the tab at the wanted position in the row of five.
  async function clickLeagueTab(league) {
    const tabs = page.locator('[data-testid^="league-switcher-tab-"]');
    if ((await tabs.count().catch(() => 0)) > league.tabIndex) {
      const how = await realClickLocator(tabs.nth(league.tabIndex));
      if (how) return { clicked: true, how: `${how}, by test id` };
    }
    return clickLeagueTabByText(league);
  }

  async function clickLeagueTabByText(league) {
    return page.evaluate(({ wantedSource, wantedFlags, anySource, index }) => {
      // the text as it is DISPLAYED ("KINGS" on one line and "LEAGUE" on the next reads as "KINGS LEAGUE")
      const shown = (element) => (element.innerText || '').replace(/\s+/g, ' ').trim();
      const visible = (element) => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0; };
      const wanted = new RegExp(wantedSource, wantedFlags);
      const any = new RegExp(anySource, 'i');
      // the smallest elements whose displayed text is exactly a league tab name
      const named = (regex) => [...document.querySelectorAll('body *')]
        .filter((element) => visible(element) && regex.test(shown(element)))
        .filter((element) => ![...element.children].some((child) => regex.test(shown(child))));
      const click = (element) => { (element.closest('button,[role="tab"],[role="button"],a') || element).click(); };
      const direct = named(wanted)[0];
      if (direct) { click(direct); return { clicked: true, how: 'by name' }; }
      const other = named(any)[0];
      if (!other) return { clicked: false, how: 'no league tab on the page' };
      let node = other;
      for (let depth = 0; depth < 6 && node; depth += 1) {
        if (node.parentElement && node.parentElement.children.length === 5) {
          const target = node.parentElement.children[index];
          if (target) { click(target); return { clicked: true, how: 'by position' }; }
        }
        node = node.parentElement;
      }
      return { clicked: false, how: 'the row of five league tabs was not found' };
    }, { wantedSource: league.tabLabel.source, wantedFlags: league.tabLabel.flags, anySource: ANY_LEAGUE_TAB, index: league.tabIndex });
  }

  // Marks the Results window and its Results tab. A page can hold several "Standings"/"Results" pairs (a menu, a widget), and the
  // window's own header may sit outside the container of its tabs, so every pair is scored and the best one wins:
  //   + the league title is in it, + it is an overlay (fixed/absolute), + it holds the window's content (Team P W D L / League: n)
  //   - it contains the betting page ("More Markets", "All Fixtures", "POPULAR")  - it is tiny (just a link row)
  // The root never climbs into a container that holds the betting page.
  async function markWindow() {
    return page.evaluate(({ rootAttribute, tabAttribute }) => {
      const text = (element) => (element.textContent || '').replace(/\s+/g, ' ').trim();
      const shown = (element) => (element.innerText || '').replace(/\s+/g, ' ').trim();
      // "visible" = really on screen: inside the viewport AND the topmost thing at its centre. A copy of the window kept off-screen or
      // under another layer (a closed drawer) has size and text but is not shown, and must not be mistaken for the open window.
      const visible = (element) => {
        const box = element.getBoundingClientRect();
        if (!(box.width > 0 && box.height > 0)) return false;
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return false;
        const top = document.elementFromPoint(x, y);
        return Boolean(top) && (top === element || element.contains(top) || top.contains(element));
      };
      const PAGE = /More\s+Markets|All\s+Fixtures|\bPOPULAR\b|Double\s+Chance/i;
      const TITLE = /Kings\s+(League|Liga|Champions|Italiano|Bund)/i;
      const leaves = [...document.querySelectorAll('body *')].filter((element) => element.childElementCount === 0 && visible(element));
      const standingsLeaves = leaves.filter((element) => /^Standings$/i.test(text(element)));
      const resultsLeaves = leaves.filter((element) => /^Results$/i.test(text(element)));
      let best = null;
      for (const standings of standingsLeaves) {
        let node = standings;
        let tab = null;
        for (let depth = 0; depth < 6 && node && !tab; depth += 1) {
          node = node.parentElement;
          tab = node ? resultsLeaves.find((candidate) => node.contains(candidate)) : null;
        }
        if (!tab) continue;
        let root = node;
        let good = node;
        for (let depth = 0; depth < 8; depth += 1) {
          const t = shown(root);
          if (PAGE.test(t)) { root = good; break; }
          good = root;
          if (TITLE.test(t) && t.length > 150) break;
          const parent = root.parentElement;
          if (!parent || parent === document.body) break;
          root = parent;
        }
        const t = shown(root);
        let overlay = false;
        for (let up = root, hops = 0; up && up !== document.body && hops < 4; up = up.parentElement, hops += 1) { if (/(fixed|absolute|sticky)/.test(getComputedStyle(up).position)) overlay = true; }
        const score = (TITLE.test(t) ? 2 : 0) + (overlay ? 2 : 0) + (/Team\s+P\s+W|League:\s*\d+/i.test(t) ? 1 : 0) - (PAGE.test(t) ? 5 : 0) - (t.length < 40 ? 2 : 0);
        if (!best || score > best.score) best = { score, tab, root };
      }
      if (!best || best.score < 2) return { found: false };
      document.querySelectorAll(`[${rootAttribute}],[${tabAttribute}]`).forEach((element) => { element.removeAttribute(rootAttribute); element.removeAttribute(tabAttribute); });
      best.tab.setAttribute(tabAttribute, '1');
      best.root.setAttribute(rootAttribute, '1');
      return { found: true, score: best.score };
    }, { rootAttribute: ROOT, tabAttribute: TAB });
  }

  // The site only needs the click event; Playwright's own click refuses elements it thinks are off screen.
  async function domClick(selector) {
    return page.evaluate((target) => {
      const element = document.querySelector(target);
      if (!element) return false;
      try { element.scrollIntoView({ block: 'center', inline: 'center' }); } catch (error) { /* ignore */ }
      (element.closest('button,[role="tab"],[role="button"],a') || element).click();
      return true;
    }, selector);
  }
  // A REAL mouse click (what you do with your finger on the icon): wait up to 8 s for the element to be clickable, scroll it into
  // view, and if something still gets in the way click at the spot where it is. A script click ("element.click()" run inside the page)
  // is NOT the same thing: BetKing opens the window that way but then fails to load its data ("issue loading data").
  async function realClickLocator(locator) {
    try { await locator.scrollIntoViewIfNeeded({ timeout: 3000 }); } catch (error) { /* it may already be in view */ }
    try { await locator.click({ timeout: 8000 }); return 'real mouse click'; } catch (error) { /* covered or moving: click where it is */ }
    try {
      const box = await locator.boundingBox();
      if (box && box.width > 0 && box.height > 0) { await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); return 'real mouse click at its position'; }
    } catch (error) { /* last resort below */ }
    return null;
  }
  async function clickWithFallback(selector) {
    const how = await realClickLocator(page.locator(selector).first());
    if (how) return how;
    if (await domClick(selector)) { log(`  WARNING: ${selector} could not be clicked with the mouse; a script click was used instead, and BetKing may then fail to load its data.`); return 'script click'; }
    throw new Error(`could not click ${selector}`);
  }

  const readRoot = () => page.locator(`[${ROOT}=\"1\"]`).first().innerText({ timeout: 4000 });
  const readPage = () => page.evaluate(() => (document.body ? document.body.innerText : ''));
  const HAS_CARD = /League:\s*\d+\s+Week\s+\d{1,2}/i;
  const LOAD_ERROR = /issue\s+loading\s+data|try\s+refreshing\s+the\s+page/i;
  // what BetKing's own requests answered while the window was opening: a 4xx/5xx here is the real reason for "issue loading data"
  const failures = [];
  const remember = (line) => { failures.push(line); if (failures.length > 25) failures.shift(); };
  page.on('response', (response) => { try { const status = response.status(); const type = response.request().resourceType(); if (status >= 400 && (type === 'xhr' || type === 'fetch')) remember(`${status} ${response.request().method()} ${response.url().slice(0, 150)}`); } catch (error) { /* diagnostics only */ } });
  page.on('requestfailed', (request) => { try { const type = request.resourceType(); if (type === 'xhr' || type === 'fetch') remember(`failed ${request.method()} ${request.url().slice(0, 150)} (${request.failure()?.errorText || 'no reason'})`); } catch (error) { /* diagnostics only */ } });
  async function clickRefresh() {
    return page.evaluate(() => {
      const leaf = [...document.querySelectorAll('button, a, div, span')].find((element) => element.childElementCount === 0 && /^\s*REFRESH\s+PAGE\s*$/i.test(element.textContent || ''));
      if (leaf) { leaf.click(); return true; }
      return false;
    });
  }
  const flat = (text) => String(text ?? '').replace(/\s+/g, ' ');
  // The text that holds the round cards: the window's, or (if the window was mis-marked) the whole page's
  async function readText() {
    const fromWindow = await readRoot().catch(() => '');
    if (HAS_CARD.test(flat(fromWindow))) return fromWindow;
    const fromPage = await readPage().catch(() => '');
    return HAS_CARD.test(flat(fromPage)) ? fromPage : fromWindow;
  }
  // The window opens with grey placeholders and fills a moment later (longer on a slow connection): wait for the first card header.
  async function waitForCards(timeoutMs = 25000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const now = flat(await readText());
      if (HAS_CARD.test(now)) return true;
      if (LOAD_ERROR.test(now)) return false;
      await wait(500);
    }
    return false;
  }
  const hasColumns = (text) => /\bHT\b/.test(text) && /\bFT\b/.test(text);

  async function openResults() {
    let marked = await markWindow();
    if (!marked.found) {
      const how = await clickWithFallback('[data-testid="standings-button"]');
      log(`  clicked the list icon: ${how}.`);
      await wait(settleMs + 500);
      marked = await markWindow();
      if (!marked.found) { await snap('window-not-opened'); throw new Error('The league window did not open (no Standings and Results tabs found).'); }
    }
    let text = await readRoot();
    if (!hasColumns(text)) {
      await clickWithFallback(`[${TAB}="1"]`);
      await wait(settleMs + 500);
      marked = await markWindow();
      if (!marked.found) throw new Error('The Results tab did not stay open.');
      text = await readRoot();
    }
    await waitForCards();
    return readText();
  }

  async function closeWindow() {
    try { await page.keyboard.press('Escape'); } catch (error) { /* continue */ }
    await wait(300);
    try {
      if ((await markWindow()).found) {
        await page.evaluate((rootAttribute) => {
          const root = document.querySelector(`[${rootAttribute}="1"]`);
          if (!root) return;
          const top = root.getBoundingClientRect().top;
          const candidates = [...root.querySelectorAll('button,[role="button"],svg')]
            .filter((element) => { const box = element.getBoundingClientRect(); return box.width > 0 && box.top < top + 70; })
            .sort((a, b) => b.getBoundingClientRect().left - a.getBoundingClientRect().left);
          const target = candidates[0];
          if (target) (target.closest('button,[role="button"]') || target).setAttribute('data-observer-close', '1');
        }, ROOT);
        await realClickLocator(page.locator('[data-observer-close="1"]').first());
        await wait(300);
      }
    } catch (error) { /* the next visit reopens it if needed */ } finally {
      try {
        await page.evaluate(({ r, t, s }) => document.querySelectorAll(`[${r}],[${t}],[${s}],[data-observer-close]`).forEach((element) => { element.removeAttribute(r); element.removeAttribute(t); element.removeAttribute(s); element.removeAttribute('data-observer-close'); }), { r: ROOT, t: TAB, s: SCROLLER });
      } catch (ignored) { /* page may be navigating */ }
    }
  }

  // Scrolls the window's list one step down; says whether it moved.
  async function scrollStep() {
    return page.evaluate(({ rootAttribute, scrollAttribute }) => {
      const root = document.querySelector(`[${rootAttribute}="1"]`);
      if (!root) return { moved: false };
      let scroller = document.querySelector(`[${scrollAttribute}="1"]`);
      if (!scroller) {
        const candidates = [root, ...root.querySelectorAll('*')].filter((element) => {
          const style = getComputedStyle(element);
          return element.scrollHeight > element.clientHeight + 20 && /(auto|scroll)/.test(style.overflowY);
        }).sort((a, b) => b.scrollHeight - a.scrollHeight);
        scroller = candidates[0] || null;
        if (scroller) scroller.setAttribute(scrollAttribute, '1');
      }
      if (!scroller) return { moved: false, noScroller: true };
      const before = scroller.scrollTop;
      scroller.scrollTop = before + Math.round(scroller.clientHeight * 0.8);
      return { moved: scroller.scrollTop > before };
    }, { rootAttribute: ROOT, scrollAttribute: SCROLLER });
  }

  // Back to the top of the list (the window can remember where it was scrolled the last time).
  async function scrollToTop() {
    await page.evaluate(({ rootAttribute, scrollAttribute }) => {
      const root = document.querySelector(`[${rootAttribute}="1"]`);
      if (!root) return;
      [root, ...root.querySelectorAll('*')].forEach((element) => { if (element.scrollTop > 0) element.scrollTop = 0; });
      const marked = document.querySelector(`[${scrollAttribute}="1"]`);
      if (marked) marked.removeAttribute(scrollAttribute);
    }, { rootAttribute: ROOT, scrollAttribute: SCROLLER });
  }

  // Selects the league, opens the Results window, and collects the round cards (newest first, at most 10).
  // Only cards whose teams belong to THIS league are kept: right after switching league the window can still show the
  // previous league's rounds for a moment, and those must never reach the record book.
  async function readCards(league) {
    let lastProblem = 'wrong-window';
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const tab = await clickLeagueTab(league);
      if (!tab.clicked) { await snap(`${league.key}-no-tab`); throw new Error(`could not select ${league.name}: ${tab.how}`); }
      await wait(settleMs + 900);
      const firstText = await openResults();
      if (LOAD_ERROR.test(flat(firstText)) && !HAS_CARD.test(flat(firstText))) {
        lastProblem = 'load-error';
        await snap(`${league.key}-load-error-${attempt}`);
        await evidence(`${league.key}-load-error-${attempt}`, `WINDOW TEXT: ${flat(firstText).slice(0, 600)}\nFAILED REQUESTS: ${failures.join(' | ') || 'none seen'}`);
        log(`  [${league.key}] BetKing's window says it had "an issue loading data" (${attempt}/3). Failed requests: ${failures.slice(-3).join(' | ') || 'none seen'}. Pressing REFRESH PAGE.`);
        await clickRefresh().catch(() => false);
        await wait(3500);
        await closeWindow().catch(() => {});
        if (attempt === 2) await reloadList();
        continue;
      }
      const head = String(firstText).replace(/\s+/g, ' ').slice(0, 160);
      const otherTitle = /Kings\s+(League|Liga|Champions|Italiano|Bund)/i.exec(head);
      const looksLikePage = /More\s+Markets|All\s+Fixtures|\bPOPULAR\b/i.test(head);
      if (!HAS_CARD.test(flat(firstText)) && (looksLikePage || (otherTitle && !league.titleRegex.test(head)))) {
        await snap(`${league.key}-wrong-window-${attempt}`);
        log(`  [${league.key}] the window shows another league ("${head.slice(0, 40)}"); selecting ${league.name} again (${attempt}/3).`);
        await closeWindow();
        continue;
      }
      const found = new Map();   // one entry per league id + week; a complete card replaces a half-drawn one
      await scrollToTop();
      await wait(300);
      let text = await readText();
      let foreign = 0;
      for (let step = 0; step < 16; step += 1) {
        for (const card of parseResultsCards(text, { rowsPerRound: league.perRound })) {
          if (!belongsToLeague(league, card)) { foreign += 1; continue; }
          const id = `${card.leagueId}|${card.week}`;
          const old = found.get(id);
          if (!old || (!old.complete && card.complete)) found.set(id, card);
        }
        if ([...found.values()].filter((card) => card.complete).length >= (league.window || 10)) break;   // the window keeps the last 10 rounds
        const moved = await scrollStep();
        if (!moved.moved) break;
        await wait(350);
        text = await readText();
      }
      await evidence(`${league.key}-results`, firstText);
      if (found.size === 0) {
        lastProblem = 'no-cards';
        await snap(`${league.key}-no-cards-${attempt}`);   // taken while the window is still open
        await evidence(`${league.key}-no-cards-${attempt}`, `WINDOW TEXT: ${flat(text).slice(0, 1500)}\nFAILED REQUESTS: ${failures.join(' | ') || 'none seen'}`);
        await closeWindow();
        log(`  [${league.key}] the window showed ${foreign ? 'another league\'s rounds' : 'no round cards'}; opening it again (${attempt}/3).`);
        await wait(1500);
        continue;
      }
      await closeWindow();
      return { cards: [...found.values()], head };
    }
    if (lastProblem === 'load-error') throw new Error(`BetKing's Results window could not load its data in this browser ("issue loading data"). Failed requests: ${failures.slice(-3).join(' | ') || 'none seen'}. Try a visible window:  bash start-results.sh show`);
    if (lastProblem === 'no-cards') throw new Error(`the Results window opened for ${league.name} but showed no rounds`);
    throw new Error(`the Results window kept showing the wrong league instead of ${league.name}`);
  }

  async function reloadList() {
    await page.goto(listUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await wait(2500);
  }

  return Object.freeze({ readCards, reloadList, closeWindow });
}

module.exports = { createResultsWindow };
