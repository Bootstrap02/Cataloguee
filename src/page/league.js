// The La Liga (Kings Liga) tab on BetKing's Scheduled Leagues page, as the proven Cataloguea observer knows it.
//   tabIndex 1 = second tab of the five (League 0, Liga 1, Champions 2, Italiano 3, Bundliga 4)
//   perRound 10 matches; the Results window keeps the LAST 10 ROUNDS (3 minutes each = 30 minutes)
const LALIGA_TEAMS = ['ATM', 'RAY', 'OSA', 'RMA', 'VIL', 'CEL', 'RSO', 'ESP', 'BET', 'ALV', 'RST', 'GET', 'ATH', 'LEV', 'MLG', 'BAR', 'DLC', 'SEV', 'ELC', 'VAL'];
const LALIGA = Object.freeze({ key: 'laliga', name: 'La Liga (Kings Liga)', tabLabel: /^KINGS\s+LIGA$/i, tabIndex: 1, titleRegex: /Kings\s+Liga/i, teams: LALIGA_TEAMS, perRound: 10, weeks: 38, window: 10, roundMin: 3 });
module.exports = { LALIGA, LALIGA_TEAMS };
