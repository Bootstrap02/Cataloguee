// A cheap guard for the other big assumption: that a fixture keeps its odds from one season to the next. The results run
// looks at a few fixtures of the round about to be played and compares them with the stored odds for the SAME fixture.
const { HT_FT_LABELS } = require('../odds/oddsStore');

// store: the odds store (fixtureOdds). live: [{ home, away, htft }] read from the page now.
function compareOdds(store, live, { tolerance = 0.01 } = {}) {
  const differing = [];
  let identical = 0;
  for (const fixture of live) {
    const name = `${fixture.home}-${fixture.away}`;
    const have = store.fixtureOdds(fixture.home, fixture.away);
    if (!have) { differing.push({ fixture: name, label: 'not stored', stored: null, live: null }); continue; }
    let same = true;
    for (const label of HT_FT_LABELS) {
      const a = have.htft?.[label];
      const b = fixture.htft?.[label];
      if (typeof a !== 'number' || typeof b !== 'number') continue;
      if (Math.abs(a - b) / a > tolerance) { same = false; differing.push({ fixture: name, label, stored: a, live: b }); break; }
    }
    if (same) identical += 1;
  }
  return { compared: live.length, identical, differing };
}

module.exports = { compareOdds };
