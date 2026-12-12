// The odds kept on THIS machine (data/odds.json). One entry per week of the 38-week season:
//   weeks["7"] = { week: 7, roundName: "Week 7", collectedAt: ISO,
//                  fixtures: [ { home: "RMA", away: "SEV",
//                                htft: { "1/1": 2.1, "1/X": 14.2, ... all nine },
//                                correctScore: { "6-0": 61 }            // only fixtures with Barcelona / Real Madrid
//                              }, ... ten fixtures ] }
// A week is only stored when it is COMPLETE (validateWeek finds no problem), so a stored week can always be simulated.
const { readJson, writeJsonAtomic } = require('../store');

const HT_FT_LABELS = Object.freeze(['1/1', '1/X', '1/2', 'X/1', 'X/X', 'X/2', '2/1', '2/X', '2/2']);
const isOdd = (value) => typeof value === 'number' && Number.isFinite(value) && value > 1;

// The correct-score label each winner needs in a fixture: "6-0" when the team is at home, "0-6" when away.
function neededScoreLabels(fixture, winners) {
  const labels = [];
  if (winners.includes(fixture.home)) labels.push('6-0');
  if (winners.includes(fixture.away)) labels.push('0-6');
  return labels;
}

// Returns the list of problems (an empty list = the week is complete and usable).
function validateWeek(week, { weeks = 38, fixturesPerWeek = 10, winners = ['BAR', 'RMA'] } = {}) {
  const problems = [];
  if (!week || typeof week !== 'object') return ['the week is not an object'];
  if (!Number.isInteger(week.week) || week.week < 1 || week.week > weeks) problems.push(`week must be a whole number from 1 to ${weeks}`);
  if (!Array.isArray(week.fixtures)) return [...problems, 'fixtures must be a list'];
  if (week.fixtures.length !== fixturesPerWeek) problems.push(`expected ${fixturesPerWeek} fixtures, found ${week.fixtures.length}`);
  const teams = new Set();
  for (const fixture of week.fixtures) {
    const name = `${fixture?.home ?? '?'} v ${fixture?.away ?? '?'}`;
    if (!fixture || typeof fixture.home !== 'string' || typeof fixture.away !== 'string' || !fixture.home || !fixture.away) { problems.push(`a fixture has no home/away team (${name})`); continue; }
    for (const team of [fixture.home, fixture.away]) {
      if (teams.has(team)) problems.push(`${team} appears twice in the week`);
      teams.add(team);
    }
    const missingHtft = HT_FT_LABELS.filter((label) => !isOdd(fixture.htft?.[label]));
    if (missingHtft.length) problems.push(`${name}: HT/FT odds missing for ${missingHtft.join(', ')}`);
    for (const label of neededScoreLabels(fixture, winners)) {
      if (!isOdd(fixture.correctScore?.[label])) problems.push(`${name}: correct score ${label} odds missing`);
    }
  }
  if (week.fixtures.length === fixturesPerWeek && teams.size !== fixturesPerWeek * 2) problems.push(`expected ${fixturesPerWeek * 2} different teams, found ${teams.size}`);
  for (const code of winners) if (!teams.has(code)) problems.push(`${code} is not playing in this week's fixtures`);
  return problems;
}

function createOddsStore({ file, weeks = 38, fixturesPerWeek = 10, winners = ['BAR', 'RMA'] }) {
  const rules = { weeks, fixturesPerWeek, winners };
  let data = readJson(file, null) || { schema: 1, league: 'laliga', updatedAt: null, weeks: {} };
  if (!data.weeks || typeof data.weeks !== 'object') data.weeks = {};

  const store = {
    file,
    rules,
    getWeek: (number) => data.weeks[String(number)] || null,
    // complete = stored AND still passes validation (a hand-edited or old file cannot sneak in a broken week)
    hasWeek: (number) => Boolean(data.weeks[String(number)]) && validateWeek(data.weeks[String(number)], rules).length === 0,
    storedWeeks: () => Object.keys(data.weeks).map(Number).sort((a, b) => a - b),
    completeWeeks() { return this.storedWeeks().filter((number) => this.hasWeek(number)); },
    missingWeeks() {
      const have = new Set(this.completeWeeks());
      return Array.from({ length: weeks }, (_, index) => index + 1).filter((number) => !have.has(number));
    },
    isComplete() { return this.missingWeeks().length === 0; },
    saveWeek(week) {
      const problems = validateWeek(week, rules);
      if (problems.length) {
        const error = new Error(`Week ${week?.week ?? '?'} odds are incomplete, not stored: ${problems.slice(0, 4).join('; ')}${problems.length > 4 ? ` (+${problems.length - 4} more)` : ''}`);
        error.problems = problems;
        throw error;
      }
      data.weeks[String(week.week)] = week;
      data.updatedAt = new Date().toISOString();
      writeJsonAtomic(file, data);
      return week;
    },
    reset() { data = { schema: 1, league: 'laliga', updatedAt: null, weeks: {} }; writeJsonAtomic(file, data); },
    summary() {
      const complete = this.completeWeeks();
      const missing = this.missingWeeks();
      return { complete: complete.length, total: weeks, missing, updatedAt: data.updatedAt };
    },
  };
  return store;
}

// The odds the strategy needs from one stored week.
//   teamOdds:   { RMA: 14.2, SEV: 17.5, ... }  the team's own HT/FT "ahead at half-time, level at full time" odds (1/X at home, 2/X away)
//   winnerOdds: { BAR: 61, RMA: 48 }           the 6-0 (home) or 0-6 (away) correct-score odds
//   teams:      { RMA: { side, selection, odds, fixture: { home, away } } }
function oddsForStrategy(week, winners = ['BAR', 'RMA']) {
  const teamOdds = {};
  const winnerOdds = {};
  const teams = {};
  for (const fixture of week.fixtures) {
    for (const [side, code] of [['HOME', fixture.home], ['AWAY', fixture.away]]) {
      const selection = side === 'HOME' ? '1/X' : '2/X';
      const odds = fixture.htft?.[selection];
      if (isOdd(odds)) { teamOdds[code] = odds; teams[code] = { side, selection, odds, fixture: { home: fixture.home, away: fixture.away } }; }
      if (winners.includes(code)) {
        const score = fixture.correctScore?.[side === 'HOME' ? '6-0' : '0-6'];
        if (isOdd(score)) winnerOdds[code] = score;
      }
    }
  }
  return { teamOdds, winnerOdds, teams };
}

module.exports = { createOddsStore, validateWeek, oddsForStrategy, HT_FT_LABELS, isOdd, neededScoreLabels };
