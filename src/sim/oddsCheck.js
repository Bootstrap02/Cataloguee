// A cheap guard for the one big assumption of this project: that a fixture's odds stay the same from one season to
// the next. The results run looks at the odds of the round about to be played and compares them with the stored ones.
const { HT_FT_LABELS } = require('../odds/oddsStore');

// stored: a stored week. live: [{ home, away, htft: { '1/X': 14.2, ... } }] read from the page now.
function compareOdds(stored, live, { tolerance = 0.01 } = {}) {
  const differing = [];
  let compared = 0;
  let identical = 0;
  for (const fixture of live) {
    const have = stored?.fixtures?.find((item) => item.home === fixture.home && item.away === fixture.away);
    if (!have) { differing.push({ fixture: `${fixture.home}-${fixture.away}`, label: '(fixture)', stored: null, live: null }); compared += 1; continue; }
    compared += 1;
    let same = true;
    for (const label of HT_FT_LABELS) {
      const a = have.htft?.[label];
      const b = fixture.htft?.[label];
      if (typeof a !== 'number' || typeof b !== 'number') continue;
      if (Math.abs(a - b) / a > tolerance) { same = false; differing.push({ fixture: `${fixture.home}-${fixture.away}`, label, stored: a, live: b }); break; }
    }
    if (same) identical += 1;
  }
  return { compared, identical, differing };
}

module.exports = { compareOdds };
