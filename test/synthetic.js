// SYNTHETIC data for tests and `npm run demo`. It is NOT real BetKing data: a valid 38-week double round-robin of
// the 20 La Liga codes, with made-up (but deterministic) odds and scores, so the whole pipeline can be exercised
// without a browser.
const { LA_LIGA_CODES } = require('../src/page/laLigaReader');
const { HT_FT_LABELS } = require('../src/odds/oddsStore');

function lcg(seed) {
  let value = seed >>> 0;
  return () => { value = (Math.imul(value, 1664525) + 1013904223) >>> 0; return value / 4294967296; };
}

// Circle method: weeks 1-19, then the same pairings with home and away swapped (weeks 20-38).
function schedule(codes = LA_LIGA_CODES) {
  const teams = [...codes];
  const rounds = [];
  for (let round = 0; round < 19; round += 1) {
    const fixtures = [];
    for (let i = 0; i < 10; i += 1) {
      const a = teams[i];
      const b = teams[19 - i];
      fixtures.push((round + i) % 2 === 0 ? { home: a, away: b } : { home: b, away: a });
    }
    rounds.push(fixtures);
    teams.splice(1, 0, teams.pop());   // rotate everyone except the first team
  }
  return [...rounds, ...rounds.map((fixtures) => fixtures.map((f) => ({ home: f.away, away: f.home })))];
}

function oddsWeek(week, { winners = ['BAR', 'RMA'], seed = 1, fixtures = schedule()[week - 1], flat = null } = {}) {
  const random = lcg(seed * 1000 + week);
  return {
    week, roundName: `Week ${week}`, collectedAt: '2026-12-11T08:00:00.000Z',
    fixtures: fixtures.map((fixture) => {
      const htft = {};
      for (const label of HT_FT_LABELS) htft[label] = flat?.htft ?? Math.round((1.5 + random() * 40) * 100) / 100;
      if (flat?.protect) { htft['1/X'] = flat.protect; htft['2/X'] = flat.protect; }
      const correctScore = {};
      if (winners.includes(fixture.home)) correctScore['6-0'] = flat?.winner?.[fixture.home] ?? Math.round((40 + random() * 80) * 100) / 100;
      if (winners.includes(fixture.away)) correctScore['0-6'] = flat?.winner?.[fixture.away] ?? Math.round((40 + random() * 80) * 100) / 100;
      return { home: fixture.home, away: fixture.away, htft, ...(Object.keys(correctScore).length ? { correctScore } : {}) };
    }),
  };
}

// rows in the shape the Results window reader returns
function resultRows(week, { seed = 1, fixtures = schedule()[week - 1], override = {} } = {}) {
  const random = lcg(seed * 7919 + week);
  const goals = (mean) => { let n = 0; let p = Math.exp(-mean); let s = p; const u = random(); while (u > s && n < 8) { n += 1; p *= mean / n; s += p; } return n; };
  return fixtures.map((fixture) => {
    const key = `${fixture.home}-${fixture.away}`;
    if (override[key]) return { home: fixture.home, away: fixture.away, halfTime: { home: override[key].ht[0], away: override[key].ht[1] }, fullTime: { home: override[key].ft[0], away: override[key].ft[1] } };
    const h1 = goals(0.7); const a1 = goals(0.55); const h2 = goals(0.8); const a2 = goals(0.6);
    return { home: fixture.home, away: fixture.away, halfTime: { home: h1, away: a1 }, fullTime: { home: h1 + h2, away: a1 + a2 } };
  });
}

function fullOddsStoreData(opts = {}) {
  const weeks = {};
  for (let week = 1; week <= 38; week += 1) weeks[String(week)] = oddsWeek(week, opts);
  return { schema: 1, league: 'laliga', updatedAt: '2026-12-11T10:00:00.000Z', weeks };
}

module.exports = { schedule, oddsWeek, resultRows, fullOddsStoreData, lcg };
