# MLB moneyline trial: mlb-research-v1

**PASS.** This is a private paper comparison, not a public recommendation or a simulation of a verified sportsbook ticket. The 2023 holdout lost money. MLB is not eligible for the public promotion path. No bookmaker or provider settings change with this build.

## Historical check

Use the [archived opening quotes](https://github.com/ArnavSaraogi/mlb-odds-scraper/releases/tag/dataset) and official MLB regular-season results for [2021](https://statsapi.mlb.com/api/v1/schedule?sportId=1&season=2021&gameType=R), [2022](https://statsapi.mlb.com/api/v1/schedule?sportId=1&season=2022&gameType=R) and [2023](https://statsapi.mlb.com/api/v1/schedule?sportId=1&season=2023&gameType=R). With dependencies installed, run:

```sh
node --import tsx script/mlb-moneyline-replay.ts /path/to/mlb_odds_dataset.json
```

Archive SHA-256: `3f952fd0bfae9f4f2d17e66692cb936ce6e1a5f6b415318012090c85933b882b`. No database or API key is needed. The optional second argument is a local directory of compact official results named YEAR.json, each an array of [date, gamePk, doubleHeader, home name, away name, home score, away score] after filtering final regular-season games and excluding resumptions. No provider archive is redistributed.

- Match the official date and ordered clubs to a unique archive game. Require matching scores for verification only. Exclude doubleheaders and duplicate books. Require two valid opposing American prices, a two-way implied sum from 1 to 1.12 and at least three retail books. Prices at different books may have opened at different times, so this does not establish simultaneous availability.
- Divide each book's home probability by the two-way sum. Select the consensus favorite, find its best retail price and exclude that book from the reference median. Require agreement on the favorite. Stake one unit at the observed price, not a flat payout.
- Require ten earlier single-game regular-season dates per club in the same season. Use the home-minus-away difference in average run margin over those ten games and days since the last eligible game, with each club's days capped at four. Today's results never enter the predictors.
- Fit 3,630 games in 2021 and 2022 with the home market logit as offset. Predictors are intercept, that same logit, run-margin difference and rest difference. Start at zero and use 1,200 mean log-likelihood gradient steps of size 0.1. The four offsets are approximately 0.038819, -0.047347, 0.011487 and -0.042433. Freeze them for 2023.

| 2023 test | W-L | Win rate | Net units | Return |
|---|---:|---:|---:|---:|
| Every qualifying favorite | 1,086-772 | 58.45% | -50.46 | -2.72% |
| Market probability at the 2% threshold | 93-80 | 53.76% | -12.83 | -7.42% |
| Baseball form at the 2% threshold | 137-117 | 53.94% | -19.91 | -7.84% |

Across all 1,858 holdout games, Brier score was 0.241294 for form versus 0.241165 for market. Log loss was 0.675375 versus 0.675141. Lower is better for both. This is a price and form check, not a historical replay of time-stamped splits, late news, lineups, synchronized closing prices or executable cash-outs. Do not backfill any of those with later data.

## Pregame evidence

The owner selects MLB in the [Line Movement scorecard](https://clubhouse-iq.up.railway.app/#/line-movement). The MLB job uses only already funded [full-game moneyline snapshots](https://the-odds-api.com/liveapi/guides/v4/). No new paid request, activation or increase in an allowance is made. A schedule alone is not a price. Early captures must be 30 to 245 minutes before start, closing captures 5 to 10 minutes. A snapshot can be at most 10 minutes old and a book update at most 30 minutes old. Only actual available windows count. The current budget can leave early windows and entire games without a price.

- **Identity:** Resolve the exact official date, ordered teams, start, game number and gamePk before saving. Only nine-inning regular-season fixtures qualify. [Tampa Bay at New York, September 22, 2026](https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=2026-09-22&hydrate=probablePitcher,lineups,linescore) has two game IDs, 823543 and 823494. Do not join by name or proximity alone.
- **Baseball checks:** Compare the scheduled pitchers and both nine-player orders to the [official game feed](https://statsapi.mlb.com/api/v1.1/game/823494/feed/live). Check [player handedness](https://statsapi.mlb.com/api/v1/people?personIds=656876,608331,700250), prior three calendar days of [reliever pitch counts](https://statsapi.mlb.com/api/v1/game/823494/boxscore), park weather and a matching [ESPN availability report](https://site.api.espn.com/apis/site/v2/sports/baseball/mlb/injuries) no older than 30 minutes. Use prior-season Statcast [batter](https://baseballsavant.mlb.com/leaderboard/custom?year=2025&type=batter&filter=&min=1&selections=pa,xwoba&csv=true) and [pitcher](https://baseballsavant.mlb.com/leaderboard/custom?year=2025&type=pitcher&filter=&min=1&selections=pa,xwoba&csv=true) xwOBA with at least 50 plate appearances for each starter and six covered bats per lineup. These are context and eligibility checks, not fitted boosts. The MLB form arms pass on incomplete or conflicting evidence.
- **Signals:** Test retail, baseball form, the independent Pinnacle and Circa pair, retail with a positive favorite handle-minus-ticket gap, form with that gap and a stricter variant requiring both selections to have changed in 30 minutes. Only an exact [PropLine](https://prop-line.com/docs) DraftKings snapshot with matching game, book prices, timestamps and percentages can filter a sample. A change can be price-only. Neither splits nor sharp prices are added to the form probability. Missing PropLine data affects only its arms. Never borrow a clock from [Playbook](https://api.playbook-api.com/betting-splits-api). A real in-season MLB split still needs verification. Keep provider information private under the [research terms](https://prop-line.com/terms).
- **Rechecks:** A new split, quote, batting order or pitcher can append a new frame. A starter change requires both a later price capture and later book timestamps. A bounded recheck can recover failed baseball inputs while the original price remains fresh. The prior frame, board IDs, original prices and linked source evidence stay intact. Stale, incomplete or conflicting evidence does not create an executable price.

## Scorekeeping and limits

- The private tables are insert-only. Store the first attempted test even when the early window was missed. First priced is the first verified retail opportunity, not the first time the signal cleared. Latest is the last check. Every favorite uses the first verified price without a 2% return hurdle. Common-game results take the first observation with all four sources together; the recent-change test is a stricter subset. Never sum overlapping rows. A paper qualifier requires a probability above 50% and at least 2% estimated net return per unit staked.
- Grade once by gamePk. Require a matching full final on the official schedule and live feed. Ignore observations saved at or after the first actual pitch or scheduled start, whichever is earlier. Postponements, suspensions, mismatches and shortened games do not become losses. A missing final remains pending; uncertain outcomes require review. Action uses the final regardless of pitcher changes. Listed requires both saved starters to start, otherwise void or review. These are hypothetical terms, not bookmaker-specific guarantees. An original card with unknown terms never inherits the paper filter. Confirmed exits are separate from simulated results. No model-generated sale, switch or cash-out valuation.
- Count an independent close only if both sharp books have later updates before the cutoff. Review Brier score, log loss, calibration, price-matched controls, worse prices and returns with game-day uncertainty. A positive headline hit rate alone is insufficient.
- No public use without at least 300 distinct settled decisions per league, strategy and version, a later untouched sample, at least 70% wins with 80% the goal, positive returns and lower confidence bound, independent closing value, better calibration and separate approval. The current public allowlist does not admit MLB.
