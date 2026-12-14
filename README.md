# laliga-sim

Simulates the La Liga **6-0 strategy** on BetKing virtuals **without placing a single bet**.

It reads the odds and the results (headless browser), works out the stakes the strategy *would* have placed, checks
them against the real results, and keeps the books: how much was staked, returned, and whether the simulated account
is winning or losing. After every run it saves the books to the backend. The strategy maths is the Cataloguea
`laLigaStrategy.js`, copied unchanged, so the stakes are the ones the live system would give.

There is no bet-slip, stake-entry or place-bet code in this project at all.

## Two programs

| | what it does | how long |
|---|---|---|
| `npm run odds` | Reads the odds of every round: all nine HT/FT odds of every fixture, plus the 6-0 / 0-6 odds of Barcelona and Real Madrid. Saves them **by fixture** (e.g. "Real Madrid v Sevilla") in `data/odds.json`. A season is 380 fixtures. **Local only, nothing is sent to the backend.** | ~2 hours. Resumable. It stops by itself when all 380 fixtures are stored. |
| `npm run results` | **One visit to the Results window takes all the rounds it shows (the last 10 = 30 minutes).** Every round not simulated yet is simulated, oldest first, on the stored odds of its fixtures; the books are printed after each round; the state is sent to the backend. | about a minute. Run it every 25-30 minutes, or `-- --every 30`. |

Odds are filed by fixture, not by week number, because every season plays the same 380 fixtures but puts them in different weeks.
An odds file from the first version (by week) is converted automatically.

## Setup (once)

```
npm install
npm run setup          # backend address, sync key, starting balance of the simulated account (default N10,000)
npm run odds           # leave it for the ~2 hours (skip it if data/odds.json already has the whole season)
npm run results        # first run: simulates every round the Results window shows
```
Needs Node 18+ and Google Chrome (or `npx playwright install chromium` and `SIM_BROWSER_CHANNEL=chromium`).
If BetKing ever asks for a login: `npm run login` (a visible window, log in once; headless runs reuse it).
Add `-- --show` to either program to watch the browser.

## What a results run prints

Per simulated week: the results, every stake from the odds (2 winners + up to 20 protecting options, with normal + big
split), WON/LOST, and staked / returned / net. Then the account and the strategy memory:

```
ACCOUNT (simulated)
  started with     N10,000
  balance now      N2,337
  NET PROFIT/LOSS  -N7,663   (losing)
  lowest point     N2,192  (N7,808 below the start)
```
"Lowest point" counts the moment a round's stakes are out, so it is the money you would really have needed.
`npm run results -- --brief` prints one line per week. `npm run status` shows the books any time (no browser);
`npm run status -- --server` also asks the backend. `npm run demo` shows the output on **made-up** data, offline.

## Rules the simulation follows (same as the live loop)

- Winner = Barcelona / Real Madrid 6-0 (home) or 0-6 (away); base N10,000 split equally. Protecting option = a team's
  HT/FT **ahead at half-time, level at full time** (1/X at home, 2/X away), for all 20 teams.
- A bet is placed when its stake is at least N10. An option under N10 is not bet, still counts as a loss and carries forward.
- A winning option repays its whole ticket (normal + big stake) at its odds. A 6-0 resets only that winner.
- **Difference from real life:** every bet that *can* be placed is treated as placed. A real round can run out of time.
- Rounds are simulated strictly oldest first, each exactly once (a round is recognised by its season id + week). If a round's odds
  are missing the run stops AT it; run `npm run odds`, then run again soon, while the round is still in the window.
  If more than 30 minutes pass, rounds fall out of the window: the run says `GAP: Week x-y` and those rounds cannot be simulated.
  (`--skip-week N` moves past a round on purpose.)

## Backend

Saves to the backend's new `/laligasim` section (see the backend additions). It sends **only the books**: strategy
memory (bases, deficits, big deficits, broken targets, bank), the account, the cursor, and one money row per round. No match
results, no odds. Versioned: a save built on an old version is refused (409), never overwritten, and a new computer
automatically takes over from the newest backend state.

- `npm run results -- --no-sync` skips the backend. `npm run sync:push | sync:pull | sync:status` (add `-- --force` to settle a conflict).
- `npm run results -- --every 30` keeps running every 30 minutes; keys: **u** send now, **r** run now, **q** quit.
- `npm run results -- --reset` starts the simulation over (the old state is backed up).
- First-run choices: default = every round in the window; `--from-week N` = start at week N of the window; `--from-now` = ignore the rounds shown now, simulate only later ones.

## Assumptions to check on the first real runs

1. **A fixture keeps its odds from one season to the next.** Each results run compares the coming round's odds with the odds
   stored for the same fixtures and prints a WARNING if they differ. If they do, the simulation is only an approximation;
   collect again with `npm run odds -- --reset`.
2. **The Results window is read with the proven Cataloguea reader** (real mouse click on the list icon, scroll, round cards).
   If it cannot be read the run says why and saves a screenshot + page text in `data/evidence/`.
3. The headless browser parts cannot be tried without the live site, so they are where surprises show first. Everything else is
   covered by `npm test` (no browser needed).

## Layout

```
run-odds.js  run-results.js  status.js  sync-cli.js  setup.js  login.js  demo.js
src/odds/     oddsStore.js (local odds by fixture, strict validation)  oddsCollector.js (the 2-hour loop)
src/sim/      simulate.js (one week)  account.js  runner.js (a results run)  simStore.js  report.js  oddsCheck.js
src/sync/     backendClient.js  syncManager.js
src/page/     headless browser + read-only page readers (resultsWindow.js / resultsCards.js are the proven Cataloguea reader)
src/strategy/ laLigaStrategy.js (unchanged copy)
data/         odds.json, sim-state.json, logs, evidence, backups   (git-ignored)
```
