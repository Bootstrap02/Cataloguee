// Does a results card really belong to La Liga? Right after the league tab is clicked, the window can still show the
// previous league's rounds for a moment; those must never be simulated. (Copied logic from the Cataloguea observer.)
function belongsToLeague(league, card) {
  const codes = new Set(card.rows.flatMap((row) => [row.home, row.away]));
  if (!codes.size) return false;
  const mine = [...codes].filter((code) => league.teams.includes(code)).length;
  return mine / codes.size >= 0.8;
}
module.exports = { belongsToLeague };
