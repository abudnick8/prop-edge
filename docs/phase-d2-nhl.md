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
