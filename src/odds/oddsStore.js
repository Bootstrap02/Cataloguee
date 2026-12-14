// The odds kept on THIS machine (data/odds.json), stored BY FIXTURE, not by week number.
//
// Why: every season the same 380 fixtures are played (each team hosts every other team once), but a new season puts them
// in DIFFERENT weeks. "Week 11" has other matches this season than last. A fixture ("RMA hosts SEV") is the thing that
// keeps its odds, so that is what the odds are filed under.
//
//   fixtures["RMA-SEV"] = { home: "RMA", away: "SEV",
//                           htft: { "1/1": 2.1, "1/X": 14.2, ... all nine },
//                           correctScore: { "6-0": 61 },          // only fixtures with Barcelona / Real Madrid
//                           week: 7, collectedAt: ISO }            // where / when it was read (information only)
//
// A fixture only counts as stored when it is COMPLETE, so everything stored can be simulated. A whole season is 380.
// Files written by the first version (weeks -> fixtures) are converted automatically when loaded.
const fs = require('node:fs');
const path = require('node:path');
const { readJson, writeJsonAtomic } = require('../store');
const { LALIGA_TEAMS } = require('../page/league');

const HT_FT_LABELS = Object.freeze(['1/1', '1/X', '1/2', 'X/1', 'X/X', 'X/2', '2/1', '2/X', '2/2']);
const isOdd = (value) => typeof value === 'number' && Number.isFinite(value) && value > 1;
const pairKey = (home, away) => `${home}-${away}`;

// The correct-score label each winner needs in a fixture: "6-0" when the team is at home, "0-6" when away.
function neededScoreLabels(fixture, winners) {
  const labels = [];
  if (winners.includes(fixture.home)) labels.push('6-0');
  if (winners.includes(fixture.away)) labels.push('0-6');
  return labels;
}

// Problems with ONE fixture's odds (empty list = complete).
function validateFixture(fixture, { winners = ['BAR', 'RMA'] } = {}) {
  if (!fixture || typeof fixture.home !== 'string' || typeof fixture.away !== 'string' || !fixture.home || !fixture.away) return ['a fixture has no home/away team'];
  const name = pairKey(fixture.home, fixture.away);
  const problems = [];
  const missingHtft = HT_FT_LABELS.filter((label) => !isOdd(fixture.htft?.[label]));
  if (missingHtft.length) problems.push(`${name}: HT/FT odds missing for ${missingHtft.join(', ')}`);
  for (const label of neededScoreLabels(fixture, winners)) if (!isOdd(fixture.correctScore?.[label])) problems.push(`${name}: correct score ${label} odds missing`);
  return problems;
}

// Problems with a whole ROUND as read from the page (10 different fixtures, 20 different teams, each one complete).
function validateWeek(week, { weeks = 38, fixturesPerWeek = 10, winners = ['BAR', 'RMA'] } = {}) {
  const problems = [];
  if (!week || typeof week !== 'object') return ['the week is not an object'];
  if (!Number.isInteger(week.week) || week.week < 1 || week.week > weeks) problems.push(`week must be a whole number from 1 to ${weeks}`);
  if (!Array.isArray(week.fixtures)) return [...problems, 'fixtures must be a list'];
  if (week.fixtures.length !== fixturesPerWeek) problems.push(`expected ${fixturesPerWeek} fixtures, found ${week.fixtures.length}`);
  const teams = new Set();
  for (const fixture of week.fixtures) {
    const own = validateFixture(fixture, { winners });
    problems.push(...own);
    if (!fixture || typeof fixture.home !== 'string' || typeof fixture.away !== 'string') continue;
    for (const team of [fixture.home, fixture.away]) { if (teams.has(team)) problems.push(`${team} appears twice in the week`); teams.add(team); }
  }
  if (week.fixtures.length === fixturesPerWeek && teams.size !== fixturesPerWeek * 2) problems.push(`expected ${fixturesPerWeek * 2} different teams, found ${teams.size}`);
  return problems;
}

function createOddsStore({ file, weeks = 38, fixturesPerWeek = 10, winners = ['BAR', 'RMA'], teams = LALIGA_TEAMS }) {
  const rules = { weeks, fixturesPerWeek, winners };
  const total = teams.length * (teams.length - 1);   // 20 teams -> 380 fixtures a season
  let migratedFrom = null;
  let data = readJson(file, null) || { schema: 2, league: 'laliga', updatedAt: null, fixtures: {} };
  if (!data.fixtures && data.weeks) {                  // first-version file: weeks -> fixtures
    const fixtures = {};
    for (const week of Object.values(data.weeks)) {
      for (const fixture of week.fixtures || []) {
        if (!validateFixture(fixture, { winners }).length) fixtures[pairKey(fixture.home, fixture.away)] = { ...fixture, week: week.week, collectedAt: week.collectedAt };
      }
    }
    migratedFrom = { weeks: Object.keys(data.weeks).length };
    data = { schema: 2, league: 'laliga', updatedAt: data.updatedAt, fixtures };
  }
  if (!data.fixtures || typeof data.fixtures !== 'object') data.fixtures = {};

  const valid = (home, away) => {
    const fixture = data.fixtures[pairKey(home, away)];
    return fixture && validateFixture(fixture, { winners }).length === 0 ? fixture : null;
  };
  const persist = () => {
    // the first save after converting an old file keeps the old file next to it
    if (migratedFrom && fs.existsSync(file)) { try { fs.copyFileSync(file, path.join(path.dirname(file), 'odds-by-week-backup.json')); } catch (error) { /* best effort */ } migratedFrom = null; }
    writeJsonAtomic(file, data);
  };

  const store = {
    file,
    rules,
    total,
    migratedFrom,
    fixtureOdds: (home, away) => valid(home, away),
    // every fixture of a round (or of a results card) with its stored odds: { fixtures: [...], missing: ["RMA-SEV", ...] }
    fixturesFor(rows) {
      const found = [];
      const missing = [];
      for (const row of rows) { const fixture = valid(row.home, row.away); if (fixture) found.push({ home: fixture.home, away: fixture.away, htft: fixture.htft, ...(fixture.correctScore ? { correctScore: fixture.correctScore } : {}) }); else missing.push(pairKey(row.home, row.away)); }
      return { fixtures: found, missing };
    },
    // the fixtures of a round that are NOT stored yet
    missingForRound: (matches) => matches.filter((m) => !valid(m.home, m.away)).map((m) => pairKey(m.home, m.away)),
    storedCount() { let n = 0; for (const key of Object.keys(data.fixtures)) { const [h, a] = key.split('-'); if (valid(h, a)) n += 1; } return n; },
    missingFixtures() {
      const out = [];
      for (const home of teams) for (const away of teams) if (home !== away && !valid(home, away)) out.push(pairKey(home, away));
      return out;
    },
    isComplete() { return this.storedCount() >= total && this.missingFixtures().length === 0; },
    // Adds the fixtures of a COMPLETE round that are not stored yet (what is stored is kept as it is, unless overwrite is true).
    saveWeek(week, { overwrite = false } = {}) {
      const problems = validateWeek(week, rules);
      if (problems.length) {
        const error = new Error(`Week ${week?.week ?? '?'} odds are incomplete, not stored: ${problems.slice(0, 4).join('; ')}${problems.length > 4 ? ` (+${problems.length - 4} more)` : ''}`);
        error.problems = problems;
        throw error;
      }
      let added = 0;
      for (const fixture of week.fixtures) {
        const key = pairKey(fixture.home, fixture.away);
        if (valid(fixture.home, fixture.away) && !overwrite) continue;
        data.fixtures[key] = { ...fixture, week: week.week, collectedAt: week.collectedAt };
        added += 1;
      }
      if (added) { data.updatedAt = new Date().toISOString(); persist(); }
      return { added };
    },
    reset() { data = { schema: 2, league: 'laliga', updatedAt: null, fixtures: {} }; writeJsonAtomic(file, data); },
    summary() {
      const missing = this.missingFixtures();
      return { complete: total - missing.length, total, missing, updatedAt: data.updatedAt };
    },
  };
  return store;
}

// "42 fixtures (RMA-SEV, BAR-VAL, ...)" for messages
function describeMissing(missing, show = 4) {
  if (!missing.length) return 'none';
  return `${missing.length} fixture${missing.length === 1 ? '' : 's'} (${missing.slice(0, show).join(', ')}${missing.length > show ? ', ...' : ''})`;
}

// The odds the strategy needs from one round of fixtures.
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

module.exports = { createOddsStore, validateWeek, validateFixture, oddsForStrategy, describeMissing, HT_FT_LABELS, isOdd, neededScoreLabels, pairKey };
