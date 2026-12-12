// READ-ONLY market opener for the BetKing virtual La Liga page.
//
// Extracted from the Cataloguea project's betkingMarketFlow.js (the part that was proven on the live page):
// dismiss a promotional pop-up, open "More Markets", pick a category chip (HT/FT, Correct Score) and expand a
// fixture so its odds show. It contains NO bet-slip, stake or place-bet code at all: this project never bets.
//
// A promotional dialog may be dismissed only through a control that clearly just closes it. Anything that could
// play, join, claim, accept, or bet is never clicked.

// The market categories seen on the real page (the category chips inside "More Markets").
const OBSERVED_BETKING_MARKET_CATEGORIES = Object.freeze([
  'Favourites', 'Popular', 'Over/Under', 'Home Goals', 'Away Goals', '1X2 & GG/NG',
  '1X2 & O/U 1.5', '1X2 & O/U 2.5', 'HT/FT', 'Half Time', 'Total Goals', 'Correct Score',
]);

const ATTRIBUTE_CATEGORY = 'data-cataloguea-category';
const ATTRIBUTE_CLOSE = 'data-cataloguea-close';

// A promotional dialog may be dismissed only through a control that clearly just closes it.
// Anything that could play, join, claim, accept, or bet is never clicked.
const SAFE_CLOSE_LABEL = '^(\\u00d7|\\u2715|\\u2716|x|close|dismiss|not now|no,? thanks|maybe later|later|skip|cancel)$';
const UNSAFE_CLOSE_WORDS = 'play|join|claim|deposit|bet|accept|agree|continue|sign|register|log\\s*in|get started|win|enter|download|install';
const ESSENTIAL_ONLY_LABEL = 'essential|reject|decline|necessary';

function norm(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}


function createMarketReader({ page, config = {}, selectors = {} } = {}) {
  if (!page || typeof page.evaluate !== 'function') {
    throw new TypeError('A Playwright page is required for the market flow.');
  }
  const overrides = selectors?.marketFlow ?? {};
  const waitMs = config.marketWaitTimeoutMs ?? 4000;
  const actionTimeout = Math.max(config.actionTimeoutMs ?? 1000, 3000);
  const intervalMs = 120;

  const pause = (milliseconds) => page.waitForTimeout(milliseconds);

  async function pollUntil(read, accept, timeoutMs = waitMs) {
    const deadline = Date.now() + timeoutMs;
    let last = await read();
    while (!accept(last) && Date.now() < deadline) {
      await pause(intervalMs);
      last = await read();
    }
    return last;
  }

  // ---- reading the market view -------------------------------------------------------

  async function readMarketState({ roundName, home, away }) {
    return page.evaluate(({ round: wantedRound, home: wantedHome, away: wantedAway, headerSelector }) => {
      const text = (element) => (element ? (element.textContent || '').replace(/\s+/g, ' ').trim() : '');
      const up = (value) => String(value || '').replace(/\s+/g, ' ').trim().toUpperCase();
      const selected = document.querySelector(headerSelector || '[data-testid="selected-market-name"]');
      // The active category is also shown as the title next to the "More Markets" / "Close Markets"
      // toggle (recording). Read it from there when the test id is absent on this layout.
      const toggle = [...document.querySelectorAll('span,div,button,a,p')]
        .find((element) => element.children.length === 0 && /^(More|Close)\s+Markets$/i.test(text(element)));
      let headerCategory = null;
      if (toggle) {
        const toggleText = text(toggle);
        let node = toggle.parentElement;
        for (let depth = 0; depth < 4 && node && headerCategory === null; depth += 1) {
          const rest = text(node).replace(toggleText, '').replace(/\s+/g, ' ').trim();
          if (rest && rest.length <= 40) headerCategory = rest;
          node = node.parentElement;
        }
      }
      const rounds = [...document.querySelectorAll('[data-testid="league-round"]')]
        .filter((round) => up(text(round.querySelector('[data-testid="round-name"]'))) === wantedRound);
      const matches = rounds.length === 1
        ? [...rounds[0].querySelectorAll('[data-testid="match"]')].filter((match) => (
          up(text(match.querySelector('[data-testid="teams-home-name"]'))) === wantedHome
          && up(text(match.querySelector('[data-testid="teams-away-name"]'))) === wantedAway))
        : [];
      const row = matches.length === 1 ? matches[0] : null;
      return {
        selectedMarketName: selected ? text(selected) : null,
        headerCategory,
        panelOpen: Boolean(toggle) && /^close/i.test(text(toggle)),
        roundCount: rounds.length,
        matchCount: matches.length,
        matchHome: row ? text(row.querySelector('[data-testid="teams-home-name"]')) : null,
        matchAway: row ? text(row.querySelector('[data-testid="teams-away-name"]')) : null,
        marketTitles: rounds.length === 1
          ? [...rounds[0].querySelectorAll('*')]
            .filter((element) => element.children.length === 0 && !element.closest('[data-testid="match"]'))
            .map(text)
            .filter((value) => value && value.length <= 40 && !/^\d{1,2}:\d{2}$/.test(value))
          : [],
        chipTexts: [...document.querySelectorAll('[data-testid="market-selector-tab"]')].map(text),
        // The grid prints each label (1-0, 1/X, 0 ...) in a caption directly ABOVE its odd and the
        // page has no per-selection test id for it (see diagnostics.json). Walk the fixture in
        // document order and pair each odd with the nearest label before it. Older layouts that
        // use data-testid="selection-name" are still read the same way.
        ...(() => {
          if (!row) return { labels: [], odds: [], oddsCount: 0, expanded: false, bodyOpen: false };
          const nodes = [...row.querySelectorAll('[data-testid="selection-name"], [data-testid="typography-caption--inherit"], [data-testid="match-odd-value"]')];
          const labels = [];
          const odds = [];
          let pending = null;
          for (const node of nodes) {
            const kind = node.getAttribute('data-testid');
            if (kind === 'match-odd-value') {
              labels.push(pending === null ? '' : pending);
              odds.push(text(node));
              pending = null;
            } else {
              const value = text(node);
              if (value && value.length <= 12) pending = value;
            }
          }
          // bodyOpen: the fixture's accordion is open even while its odds are still loading (grey
          // empty cells); such a row must be waited for, never clicked, or the click would close it.
          // Each fixture is a <details data-testid="accordion-details">; its real state is the open flag
          // (a collapsed row still has its body in the page, so the body's presence proves nothing).
          const details = row.querySelector('[data-testid="accordion-details"]');
          const bodyOpen = details ? details.open === true : !!row.querySelector('[data-testid="accordion-body-inner"]');
          return { labels: labels.every((label) => label === '') ? [] : labels, odds, oddsCount: odds.length, expanded: odds.length > 0, bodyOpen };
        })(),
      };
    }, {
      round: norm(roundName), home: norm(home), away: norm(away), headerSelector: overrides.categoryHeader || null,
    });
  }

  // ---- overlays (promotional dialogs) ---------------------------------------------------------

  async function detectOverlays() {
    return page.evaluate(() => {
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        const style = window.getComputedStyle(element);
        return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
      };
      return [...document.querySelectorAll('.dialog__backdrop, [role="dialog"], [aria-modal="true"], dialog[open]')]
        .filter(visible)
        .map((node) => ({
          tag: node.tagName.toLowerCase(),
          classes: typeof node.className === 'string' ? node.className.slice(0, 120) : '',
          text: (node.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 200),
        }));
    });
  }

  // Tries Escape, then a control that clearly only closes the dialog. Cookie or consent dialogs
  // are never accepted: only an explicit essential-only or reject control is allowed for them.
  // Promotional pop-ups that the ordinary dialog markup does not describe (for example the "Penalty Shootout -
  // Daily Free to Play" game window): a fixed element covering most of the screen. The betslip, the Results
  // window and the "Bet Placed" window are also large, so they are recognised by their text and left alone.
  async function findCoverOverlay() {
    return page.evaluate(() => {
      const text = (element) => (element.innerText || '').replace(/\s+/g, ' ').trim();
      const width = window.innerWidth;
      const height = window.innerHeight;
      const covers = [...document.querySelectorAll('body *')].filter((element) => {
        const style = getComputedStyle(element);
        if (style.position !== 'fixed' || style.display === 'none' || style.visibility === 'hidden') return false;
        const box = element.getBoundingClientRect();
        return box.width >= width * 0.6 && box.height >= height * 0.6 && Number(style.opacity || 1) > 0.05;
      });
      const known = /VIRTUALS BETSLIP|Standings|Bet Placed|Total Stake|You'?re in the game/i;
      const cover = covers.filter((element) => !known.test(text(element))).pop();
      if (!cover) return null;
      const inner = [...cover.querySelectorAll('iframe,img,div')].map((element) => ({ element, box: element.getBoundingClientRect() }))
        .filter((item) => item.box.width > 100 && item.box.height > 100 && item.box.width * item.box.height < width * height * 0.9)
        .sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height)[0];
      const box = inner ? inner.box : cover.getBoundingClientRect();
      return { text: text(cover).slice(0, 80), rect: { left: box.left, top: box.top, right: box.right, bottom: box.bottom } };
    });
  }

  async function dismissCoverOverlay() {
    const cover = await findCoverOverlay();
    if (!cover) return null;
    await page.keyboard.press('Escape');
    await pause(250);
    if (!(await findCoverOverlay())) return { ok: true, status: 'DISMISSED', via: 'escape', text: cover.text };
    // The close control: the top-right-most button or icon in the pop-up's header area.
    await page.evaluate((target) => {
      const candidates = [...document.querySelectorAll('button,[role="button"],svg,[class*="close" i],[aria-label*="close" i]')].filter((element) => {
        const box = element.getBoundingClientRect();
        return box.width > 8 && box.width <= 80 && box.height > 8 && box.height <= 80
          && box.top >= target.top - 4 && box.top <= target.top + 90 && box.right <= target.right + 20 && box.left >= target.left + (target.right - target.left) * 0.5;
      }).sort((a, b) => (b.getBoundingClientRect().right - a.getBoundingClientRect().right) || (a.getBoundingClientRect().top - b.getBoundingClientRect().top));
      const best = candidates[0];
      if (best) (best.closest('button,[role="button"]') || best).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    }, cover.rect);
    await pause(300);
    if (!(await findCoverOverlay())) return { ok: true, status: 'DISMISSED', via: 'close-control', text: cover.text };
    // Last resort: click where the pop-up's own close button sits (top right corner, as in the screenshot).
    try {
      await page.mouse.click(cover.rect.right - 36, cover.rect.top + 36);
    } catch (error) { /* continue */ }
    await pause(400);
    return (await findCoverOverlay())
      ? { ok: false, status: 'OVERLAY_NOT_DISMISSED', overlays: [{ text: cover.text }] }
      : { ok: true, status: 'DISMISSED', via: 'corner-click', text: cover.text };
  }

  async function clearOverlays() {
    let overlays = await detectOverlays();
    if (overlays.length === 0) return (await dismissCoverOverlay()) ?? { ok: true, status: 'NO_OVERLAY' };
    const consent = /cookie|consent|privacy/i.test(overlays.map((overlay) => overlay.text).join(' '));
    if (!consent) {
      await page.keyboard.press('Escape');
      await pause(150);
      overlays = await detectOverlays();
      if (overlays.length === 0) return { ok: true, status: 'DISMISSED', via: 'escape' };
    }
    const tagged = await page.evaluate(({ safeSource, unsafeSource, essentialSource, consentDialog, attribute }) => {
      const safe = new RegExp(safeSource, 'i');
      const unsafe = new RegExp(unsafeSource, 'i');
      const essential = new RegExp(essentialSource, 'i');
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const roots = [...document.querySelectorAll('.dialog__backdrop, [role="dialog"], [aria-modal="true"], dialog[open]')].filter(visible);
      for (const root of roots) {
        const candidates = [...root.querySelectorAll('button,[role="button"],a,[aria-label],[class*="close" i]')].filter(visible);
        for (const candidate of candidates) {
          const aria = (candidate.getAttribute('aria-label') || candidate.getAttribute('title') || '').trim();
          const label = (aria || candidate.textContent || '').replace(/\s+/g, ' ').trim();
          const classes = typeof candidate.className === 'string' ? candidate.className : '';
          if (unsafe.test(label)) continue;
          const allowed = consentDialog
            ? essential.test(label)
            : (safe.test(label) || /close|dismiss/i.test(aria) || /close/i.test(classes));
          if (allowed) {
            candidate.setAttribute(attribute, '1');
            return { label: label.slice(0, 40), tag: candidate.tagName.toLowerCase(), classes: classes.slice(0, 80) };
          }
        }
      }
      return null;
    }, { safeSource: SAFE_CLOSE_LABEL, unsafeSource: UNSAFE_CLOSE_WORDS, essentialSource: ESSENTIAL_ONLY_LABEL, consentDialog: consent, attribute: ATTRIBUTE_CLOSE });
    if (tagged) {
      try {
        await page.locator(`[${ATTRIBUTE_CLOSE}="1"]`).first().click({ timeout: actionTimeout });
      } finally {
        await page.evaluate((attribute) => {
          document.querySelectorAll(`[${attribute}]`).forEach((element) => element.removeAttribute(attribute));
        }, ATTRIBUTE_CLOSE);
      }
      await pause(200);
      overlays = await detectOverlays();
      if (overlays.length === 0) return { ok: true, status: 'DISMISSED', via: 'close-control', control: tagged };
    }
    return { ok: false, status: 'OVERLAY_NOT_DISMISSED', overlays, consent };
  }

  async function waitForOverlayCleared(timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if ((await detectOverlays()).length === 0) return true;
      await pause(200);
    }
    return false;
  }

  // Clicks a NAVIGATION control (never an odd). If an overlay intercepts the click, it is
  // dismissed (or a person is given time to dismiss it) and the click is tried once more.
  async function safeClick(locator) {
    try {
      await locator.click({ timeout: actionTimeout });
      return;
    } catch (error) {
      const blocked = /intercepts pointer events|Timeout/i.test(error.message);
      if (!blocked) throw error;
      const cleared = await clearOverlays();
      if (!cleared.ok && !(await waitForOverlayCleared(config.overlayWaitMs ?? 20000))) {
        const detail = (cleared.overlays ?? []).map((overlay) => overlay.text).join(' | ').slice(0, 160);
        throw new Error(`Blocked by an overlay that could not be dismissed safely: ${detail}`);
      }
      await locator.click({ timeout: actionTimeout });
    }
  }

  // Finds the category chip INSIDE the More Markets panel (never a same-named element elsewhere,
  // such as the favourites star) and tags it for the click.
  async function tagCategoryChip(category) {
    return page.evaluate(({ wanted, known, attribute }) => {
      const text = (element) => (element.textContent || '').replace(/\s+/g, ' ').trim();
      const up = (value) => String(value).replace(/\s+/g, ' ').trim().toUpperCase();
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const toggle = [...document.querySelectorAll('span,div,button,a,p')]
        .find((element) => element.children.length === 0 && /^(More|Close)\s+Markets$/i.test(text(element)));
      if (!toggle) return { found: false, reason: 'TOGGLE_NOT_FOUND' };
      const knownSet = new Set(known.map(up));
      let node = toggle.parentElement;
      let panel = null;
      for (let depth = 0; depth < 8 && node; depth += 1) {
        const leaves = [...node.querySelectorAll('*')].filter((element) => element.children.length === 0 && knownSet.has(up(text(element))));
        if (new Set(leaves.map((leaf) => up(text(leaf)))).size >= 6) { panel = node; break; }
        node = node.parentElement;
      }
      if (!panel) return { found: false, reason: 'PANEL_NOT_FOUND' };
      const matches = [...panel.querySelectorAll('*')].filter((element) => (
        element.children.length === 0 && up(text(element)) === up(wanted) && visible(element)
        && !element.closest('[data-testid="league-round"]') && !toggle.contains(element)
      ));
      if (matches.length === 0) return { found: false, reason: 'CHIP_NOT_FOUND' };
      matches[0].setAttribute(attribute, '1');
      return { found: true, matches: matches.length, panelTag: panel.tagName.toLowerCase(), panelClasses: typeof panel.className === 'string' ? panel.className.slice(0, 80) : '' };
    }, { wanted: category, known: OBSERVED_BETKING_MARKET_CATEGORIES, attribute: ATTRIBUTE_CATEGORY });
  }

  // The page lists every fixture as a collapsed accordion; only some are open. When our fixture's
  // grid is not in the page, open it by clicking the teams row (never the stats icon, never an
  // odd). Clicking only happens when no odds are present, so an open fixture is never collapsed.
  async function expandFixture(fixture) {
    const tagged = await page.evaluate(({ round: wantedRound, home: wantedHome, away: wantedAway, attribute }) => {
      const text = (element) => (element ? (element.textContent || '').replace(/\s+/g, ' ').trim().toUpperCase() : '');
      const rounds = [...document.querySelectorAll('[data-testid="league-round"]')]
        .filter((round) => text(round.querySelector('[data-testid="round-name"]')) === wantedRound);
      if (rounds.length !== 1) return false;
      const matches = [...rounds[0].querySelectorAll('[data-testid="match"]')].filter((match) => (
        text(match.querySelector('[data-testid="teams-home-name"]')) === wantedHome
        && text(match.querySelector('[data-testid="teams-away-name"]')) === wantedAway));
      if (matches.length !== 1) return false;
      const target = matches[0].querySelector('[data-testid="accordion-summary"]') || matches[0].querySelector('[data-testid="teams"]');
      if (!target) return false;
      target.setAttribute(attribute, '1');
      return true;
    }, { round: norm(fixture.roundName), home: norm(fixture.home), away: norm(fixture.away), attribute: ATTRIBUTE_CATEGORY });
    if (!tagged) return false;
    try {
      await safeClick(page.locator(`[${ATTRIBUTE_CATEGORY}="1"]`).first());
    } finally {
      await page.evaluate((attribute) => {
        document.querySelectorAll(`[${attribute}]`).forEach((element) => element.removeAttribute(attribute));
      }, ATTRIBUTE_CATEGORY);
    }
    return true;
  }

  // ---- stage: market category ----------------------------------------------------------

  // Step screenshots: when a directory is set (setCaptureDirectory), every navigation step saves a
  // numbered PNG, so a failure shows exactly which step it stopped at. Best effort, never throws.
  let captureDirectory = null;
  let captureCounter = 0;
  function setCaptureDirectory(directory) {
    captureDirectory = directory || null;
  }
  async function snap(label) {
    if (!captureDirectory) return null;
    try {
      captureCounter += 1;
      const safe = String(label).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
      const file = `${require('node:path').join(captureDirectory, `step-${String(captureCounter).padStart(3, '0')}-${safe}.png`)}`;
      await page.screenshot({ path: file });
      return file;
    } catch (error) {
      return null;
    }
  }

  // Returns the first VISIBLE chip in the market chip row whose text is exactly `name`.
  async function findVisibleChip(name) {
    const chips = page.locator(overrides.categoryChip || '[data-testid="market-selector-tab"]')
      .filter({ hasText: new RegExp(`^\\s*${escapeRegex(name)}\\s*$`, 'i') });
    const count = await chips.count();
    for (let index = 0; index < count; index += 1) {
      if (await chips.nth(index).isVisible()) return chips.nth(index);
    }
    return null;
  }

  // Opens a market exactly as the owner does it on the real page:
  //   1. More Markets (always first; the page opens on Popular or Favourites, so the category
  //      chips are only reachable through it),
  //   2. the category chip inside the panel (HT/FT, Total Goals, Correct Score),
  //   3. when the market has its own chip inside that category (HT Correct Score lives INSIDE
  //      Correct Score), that sub-chip,
  //   4. the fixture's own row, opened if it is collapsed.
  // The Popular row has a shortcut chip also called "Correct Score"; it is NOT used, because the
  // page header stays on Popular. The category counts as open only when the page header names it,
  // the market only when its title is shown, and the fixture must list selection labels.
  async function openMarketCategory(category, fixture, options = {}) {
    const market = options.market ?? category;
    const target = norm(category);
    const needsSubMarket = norm(market) !== target;
    const KNOWN_SUB_MARKETS = ['HT CORRECT SCORE'];
    const observed = (state) => state.headerCategory || state.selectedMarketName || null;
    // The header next to More Markets is the truth for the active category. The selected-market
    // test id is only used when the header could not be read.
    const categoryActive = (state) => (state.headerCategory
      ? norm(state.headerCategory) === target
      : norm(state.selectedMarketName) === target);
    const marketShown = (state) => (state.marketTitles.some((name) => norm(name) === norm(market))
      || (!needsSubMarket && !state.marketTitles.some((name) => KNOWN_SUB_MARKETS.includes(norm(name)))
        && state.marketTitles.length > 0 && categoryActive(state)));
    const fullyActive = (state) => categoryActive(state) && marketShown(state) && state.labels.length > 0;
    const opened = (state, via, attempts) => ({
      status: 'MARKET_CATEGORY_OPENED',
      evidence: {
        category,
        market,
        observedCategory: observed(state),
        observedMarkets: state.marketTitles,
        labelsInFixture: state.labels,
        via,
        attempts,
      },
    });
    const attempts = [];
    let state;
    try {
      const cleared = await clearOverlays();
      if (!cleared.ok) {
        attempts.push({ via: 'overlay', status: cleared.status, overlays: cleared.overlays });
        if (!(await waitForOverlayCleared(config.overlayWaitMs ?? 20000))) {
          return { status: 'MARKET_CATEGORY_NOT_OPENED', evidence: { category, market, reason: 'OVERLAY_BLOCKING', attempts } };
        }
      }

      state = await readMarketState(fixture);
      if (state.roundCount !== 1 || state.matchCount !== 1) {
        return { status: 'FIXTURE_ROW_NOT_AVAILABLE', evidence: { category, market, state } };
      }
      await snap(`${category}-start`);
      if (fullyActive(state)) return opened(state, 'already-active', attempts);

      const confirm = async (via, predicate) => {
        state = await pollUntil(() => readMarketState(fixture), predicate);
        attempts.push({
          via,
          selectedMarketName: state.selectedMarketName,
          headerCategory: state.headerCategory,
          panelOpen: state.panelOpen,
          markets: state.marketTitles,
          labels: state.labels.length,
          odds: state.oddsCount,
        });
        await snap(`${category}-${via}`);
        return predicate(state);
      };

      // Step 1 and 2: More Markets, then the category chip inside the panel.
      if (!categoryActive(state)) {
        const toggle = overrides.moreMarkets
          ? page.locator(overrides.moreMarkets).first()
          : page.getByText(/^(More|Close)\s+Markets$/i).first();
        if (await toggle.count() === 0) {
          attempts.push({ via: 'more-markets', found: false });
          return { status: 'MARKET_CATEGORY_NOT_OPENED', evidence: { category, market, reason: 'MORE_MARKETS_NOT_FOUND', attempts, lastState: state } };
        }
        if (!state.panelOpen) {
          await safeClick(toggle);
          await pause(200);
        }
        state = await pollUntil(() => readMarketState(fixture), (current) => current.panelOpen, 3000);
        attempts.push({ via: 'more-markets', panelOpen: state.panelOpen, headerCategory: state.headerCategory });
        await snap(`${category}-more-markets-open`);

        const tagged = await tagCategoryChip(category);
        attempts.push({ via: 'panel-chip', tagged });
        if (!tagged.found) {
          return { status: 'MARKET_CATEGORY_NOT_OPENED', evidence: { category, market, reason: tagged.reason, attempts, lastState: state } };
        }
        try {
          await safeClick(page.locator(`[${ATTRIBUTE_CATEGORY}="1"]`).first());
        } finally {
          await page.evaluate((attribute) => {
            document.querySelectorAll(`[${attribute}]`).forEach((element) => element.removeAttribute(attribute));
          }, ATTRIBUTE_CATEGORY);
        }
        if (!(await confirm('category-clicked', categoryActive))) {
          return { status: 'MARKET_CATEGORY_NOT_OPENED', evidence: { category, market, reason: 'CATEGORY_HEADER_DID_NOT_CHANGE', attempts, lastState: state } };
        }
      }

      // Step 3: a sub-chip inside the category (for example HT Correct Score inside Correct Score).
      if (!marketShown(state)) {
        const marketChip = await findVisibleChip(market);
        if (!marketChip) {
          attempts.push({ via: 'market-chip', found: false, chips: state.chipTexts });
          return { status: 'MARKET_CATEGORY_NOT_OPENED', evidence: { category, market, reason: 'MARKET_CHIP_NOT_FOUND', attempts, lastState: state } };
        }
        await safeClick(marketChip);
        if (!(await confirm('market-chip-clicked', marketShown))) {
          return { status: 'MARKET_CATEGORY_NOT_OPENED', evidence: { category, market, reason: 'MARKET_TITLE_DID_NOT_CHANGE', attempts, lastState: state } };
        }
      }

      // Step 4: the fixture row must be open to show its selections.
      if (state.labels.length === 0 && state.bodyOpen) {
        // Already open, odds still loading (owner's Week 3 Total Goals run): wait, do not click.
        state = await pollUntil(() => readMarketState(fixture), (current) => current.labels.length > 0, 8000);
        attempts.push({ via: 'wait-for-odds', labels: state.labels.length });
        await snap(`${category}-wait-for-odds`);
      } else if (state.labels.length === 0 && !state.expanded) {
        const expanded = await expandFixture(fixture);
        attempts.push({ via: 'expand-fixture', clicked: expanded });
        await snap(`${category}-expand-fixture`);
      }
      if (await confirm('labels-shown', fullyActive)) return opened(state, 'more-markets-panel', attempts);
      return { status: 'MARKET_CATEGORY_NOT_OPENED', evidence: { category, market, reason: 'NO_SELECTION_LABELS', attempts, lastState: state } };
    } catch (error) {
      return { status: 'MARKET_CATEGORY_NOT_OPENED', evidence: { category, market, attempts, error: error.message.split('\n')[0], lastState: state ?? null } };
    }
  }


  return Object.freeze({ clearOverlays, openMarketCategory, setCaptureDirectory });
}

module.exports = { createMarketReader, norm };
