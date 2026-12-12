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
| `npm run odds` | Reads every round's odds for a whole season: all nine HT/FT odds of every fixture, plus the 6-0 / 0-6 odds of Barcelona and Real Madrid. Saves them in `data/odds.json`. **Local only, nothing is sent to the backend.** | ~2 hours (38 rounds). Resumable: run again and it collects only what is missing. |
| `npm run results` | Reads which week is about to be played and the finished weeks' results, simulates every finished week **in order** on the stored odds, prints the books, and sends the state to the backend. | about a minute. Run it every 25-30 minutes. |

## Setup (once)

```
npm install
npm run setup          # backend address, sync key, starting balance of the simulated account (default N10,000)
npm run odds           # leave it for the ~2 hours
npm run results        # first run: starts simulating from the round about to be played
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
- Weeks are simulated strictly in order and never skipped. If a week's odds or results are missing, the run stops AT that
  week and the next run carries on from it. (`--skip-week N` moves past a week that can never be read.)

## Backend

Saves to the backend's new `/laligasim` section (see the backend additions). It sends **only the books**: strategy
memory (bases, deficits, big deficits, broken targets, bank), the account, the cursor, and one money row per round. No match
results, no odds. Versioned: a save built on an old version is refused (409), never overwritten, and a new computer
automatically takes over from the newest backend state.

- `npm run results -- --no-sync` skips the backend. `npm run sync:push | sync:pull | sync:status` (add `-- --force` to settle a conflict).
- `npm run results -- --every 30` keeps running every 30 minutes; keys: **u** send now, **r** run now, **q** quit.
- `npm run results -- --reset` starts the simulation over (the old state is backed up).

## Assumptions to check on the first real runs

1. **The odds of a fixture stay the same from season to season.** The stored odds are reused for every later season.
   Each results run compares the upcoming round's odds with the stored ones and prints a WARNING if they differ.
   If they do, the simulation is only an approximation; collect again with `npm run odds -- --reset`.
2. **The Results window can be read for earlier weeks.** The latest finished week is read as the live system does. Older
   weeks are read through the week chips or a "Week N" control inside the window; a week is accepted only when the window
   itself says "Week N" and lists all 10 fixtures. If it cannot, the run stops there and saves a screenshot + page text
   in `data/evidence/`. Running every 25-30 minutes keeps catch-ups short.
3. Browser parts (headless reading, week selection) could not be tried against the live site while building this, so the
   first odds and results runs are where selector surprises, if any, will show. Everything else is covered by
   `npm test` (36 tests, no browser needed).

## Layout

```
run-odds.js  run-results.js  status.js  sync-cli.js  setup.js  login.js  demo.js
src/odds/     oddsStore.js (local odds, strict validation)  oddsCollector.js (the 2-hour loop)
src/sim/      simulate.js (one week)  account.js  runner.js (a results run)  simStore.js  report.js  oddsCheck.js
src/sync/     backendClient.js  syncManager.js
src/page/     headless browser + read-only page readers
src/strategy/ laLigaStrategy.js (unchanged copy)
data/         odds.json, sim-state.json, logs, evidence, backups   (git-ignored)
```
# Old-Campusbuy
