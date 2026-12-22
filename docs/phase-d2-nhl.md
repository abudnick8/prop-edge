# Phase D2: NHL puck lines and goalie form

## Protocol frozen before the first run, December 22, 2026

No live picks, new pulls or activation. Use the existing NHL lines CSV and NHL goalie game summaries. Regular season only. Split by season start year: 2018–2021 development, 2022–2023 validation, 2024 through the available part of 2026 final check. These are reused archives with a different price source per block, not independent prospective records.

Require a unique date and ordered matchup, two valid prices on a listed ±1.5 line, and a combined implied probability between 1 and 1.12. Remove unresolved scores. Select the shorter-priced puck side, not the moneyline favorite. Exclude equal prices from favorite rules. Report listed +1.5 and −1.5 separately, including how often the moneyline favorite actually has +1.5. Do not price alternate lines by inference.

For each team use only earlier regular-season dates within that season. Rest means no game on the preceding calendar date. Goalie form is total saves divided by total shots faced across the team's last 10 starts (starter only, at least 200 shots). Forecast the most frequent starter in the last five games, requiring at least three starts. For that goalie use up to 10 previous starts, at least five and 120 shots. Compare the forecast to actual starters only after selection. Never require a correct forecast to grade a bet. No postgame starter flags, minutes or saves from the current game as inputs.

Fixed screens for the shorter puck price:

1. All eligible favorites.
2. Rested against a team on consecutive days.
3. Team starter save percentage at least .910.
4. Team starter save percentage at least .010 above opponent.
5. Rule 4 plus rested.
6. Projected goalie save percentage at least .910.
7. Projected goalie save percentage at least .010 above opponent's projection.
8. Rule 7 plus rested.
9. Rule 7 plus rested and a price requiring at most 70% to break even.

Risk one unit per play. Require ≥100 bets, ≥70% wins (80% goal), ≥2 percentage points above mean implied price, positive returns and positive returns after worsening each implied price two points in **each** block. In the final check require a Wilson lower bound above mean implied price and a date-clustered lower return estimate above zero (z=3 for both, nine overlapping screens). Also compare each goalie screen against the same eligible cohort without its goalie threshold. A pass is a candidate for future paper testing only. No prediction-market pricing or claim of executable odds.

## Findings and decision

**Pass on all nine rules.** The [full replay](phase-d2-results.md) included 9,841 games with a distinct shorter puck price out of 10,239 input rows. The rotation forecast identified 10,459 of 17,792 starters when it issued a prediction (58.78%). A projected starter is not a confirmed starter.

Rule 9 had the strongest recent result. Take the shorter-priced side on a listed ±1.5 line only if its team rested, its projected starter had at least a one percentage point save-rate advantage and break-even was at most 70% (American odds of −233 or better for integer prices). It returned +32.46 units on 306 wins and 145 losses in the last block. That is 67.85% against a 63.36% average implied price. Adding two points to the cost still left +17.56 units. However, the 60.96% lower win estimate was below break-even, the lower ROI estimate was −3.40%, and the first two blocks lost 38.17 and 12.79 units. Across all blocks it went 914–549, losing about 18.5 units. An independent recomputation matched the three records and unit totals to two decimals.

The season and side breakdown was added after scoring, not used to select the rule. In the last block 379 of the 451 selections were +1.5. Do not interpret those as 379 moneyline favorites: across **all** valid moneyline pairs in that block the moneyline favorite had a listed +1.5 only 35 times. Earlier source changes coincide with the evaluation boundaries. No single cause can be assigned to the improvement.

## Reproduction and limitations

From the repository root with dependencies installed:

~~~sh
node --import tsx --test script/phase-d2-nhl.test.mjs
node --import tsx script/phase-d2-nhl.mjs /path/to/nhl_lines.csv /path/to/nhl_goalie_cache
~~~

- Inputs are pre-existing local archives, not redistributed. The script reads the CSV then goalies_YYYYZZZZ.json for each consecutive season (e.g. goalies_20252026.json). It prints the combined SHA-256, per-season exclusions and aggregate results. No credentials, network, paid pulls or app startup. Data end December 6, 2026 for lines. Only regular-season NHL game IDs (type 02) count.
- Goalie source: [NHL game-level goalie summaries](https://api.nhle.com/stats/rest/en/goalie/summary), one row per start, with teamAbbrev, opponentTeamAbbrev, homeRoad, gameDate, gameId, gamesStarted, playerId, saves and shotsAgainst. The game must match the NHL schedule by date, home and away. The starter's identity and result on that date never enter the features. Prior starts use game dates, not publication timestamps. Missing games, trades, late scratches and rotation changes can affect the estimates. Team rest is inferred from the last recorded team start, not goalie rest.
- Prices and scores: the CSV contains season, season_type, sport, date, home, away, home_score, away_score, spread_close_home, spread_close_price_home, spread_close_price_away, ml_close_home, ml_close_away and ml_close_suspect. The archive identifies [Sportsbook Review historical data](https://raw.githubusercontent.com/flancast90/sportsbookreview-scraper/main/data/nhl_archive_10Y.json), [ESPN odds](https://sports.core.api.espn.com/v2/sports/hockey/leagues/nhl/events/401458590/competitions/401458590/odds) and [Action Network](https://api.actionnetwork.com/web/v2/scoreboard/nhl) respectively. The away line is the negative of the listed home line. No independent timestamp confirms a fill or simultaneous prices. Scores include the recorded final outcome, not a regulation-only market.
- Lower ROI uses daily summed residuals (net less ROI times stake), squared and summed, with a days/(days−1) variance correction. A single date cannot qualify. Controls retain rest and price restrictions for the combined goalie rules. Screens overlap; do not sum records across rules. The stress test is not a fee model.

The useful next check is prospective: save timestamped confirmed starter announcements and exact two-sided prices before puck drop. Evaluate the frozen rule against the rotation forecast on matched games, log missing confirmations separately and never substitute the postgame starter. This PR does not start that collection.
