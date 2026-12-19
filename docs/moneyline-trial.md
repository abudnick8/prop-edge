# Moneyline trial: pregame-v1

This is a prospective comparison, not an approved betting system. The original board, the first trial decision and the last trial decision are distinct records. No closes from before this trial are counted. Each round uses one side, one execution book and one real quote. The comparison stores all eligible two-sided quotes and the source snapshot ID; the underlying snapshot retains rejected inputs. No Action Network splits are copied here.

## Frozen protocol

- The early observation is the first fresh snapshot 30 to 245 minutes before the scheduled game. The optional NBA slate is requested 110 to 120 minutes before the first start, subject to a separate budget reserve. The closing observation needs its own 5 to 10 minute capture. A missed window records PASS, not an interpolated quote. A price must have been collected in the last 10 minutes, with a book update no older than 30 minutes. The database rejects writes at or after start.
- Match teams, sides, full-game two-way moneyline and start. Remove each book's margin, identify a clear retail favorite across at least three retail books, exclude the best executable book from the median and require the same favorite. Sharp is a separate two-book Pinnacle/Circa reference. The agreement arm requires the combined and sharp probabilities to independently clear the return hurdle, not an invented blend.
- Use the home probability once; the away probability is its complement. Stake 1 unit. A buy requires a favorite above 50%, estimated decimal payout at least 1.02, no conflict and usable evidence. Ties push. Only completed ESPN finals grade. Independent closing value needs a later two-book capture. No receipt means no realized cash-out.
- ESPN schedules and injuries are checked before scoring. NBA uses prior ten team games and minutes at risk for listed players. Missing minutes do not stand for zero. Test unresolved players in/out on both teams. NFL uses the existing Sleeper roster to verify the starting QB against ESPN. NFL news is a veto, not a fitted injury bonus. NFL news/form and combined/splits therefore share coefficients; never add their records. No new fantasy-scoring inputs.
- Playbook moneyline share requires receipt and provider timestamps within 30 minutes. No spread or other provider fallback. Playbook does not represent the same betting population as BetMGM. A fresh receipt without a provider update is insufficient. Unavailable terms, quota or a missing key means less coverage, not a substitute feed.

## Fitted parameters and limits

The coefficients in server/ml-model.ts are refits, not holdout results. Training rows: 3,903 NBA games (2021-10-19 through 2026-02-12) and 1,216 NFL games (2021-09-09 through 2026-01-04). One valid two-way price per game with matching winner, complete complementary wager and stake shares and overround 1.00 to 1.12. NBA additionally requires both morning injury reports. The historical market was one book's close, not a synchronized executable consensus.

Use logit(home fair probability) as offset and first predictor. Add home-minus-away prior-ten scoring margin (reset each season, sum divided by max of 5 and game count), days since last game capped at 5 NBA or 14 NFL, then optional home-minus-away lost and uncertain rotation minutes, then optional home tickets minus 50 and home handle minus tickets in percentage points. Divide predictors by training population SD, add intercept. Minimize summed binary negative log likelihood plus 25 times the sum of squared coefficients, including intercept. Export coefficients divided by their scales, intercept unchanged. No Elo in this live variant: the available team schedules cannot reproduce the historical multi-season seed.

With training restricted to earlier seasons in each walk-forward fold from 2023, the reduced NBA combined rule went 41-22 (+6.91 units) at the historical 2% hurdle. Approximate date-clustered return interval: -9.3% to +31.3%. NFL form with splits went 32-22 (-1.76 units). These are historical diagnostics, not the original Elo study or a validation of live inputs. No synchronized sharp + split + news replay exists.

Data provenance: [NBA BetMGM](https://www.kaggle.com/datasets/caseydurfee/mgm-grand-nba-betting-data), [NFL BetMGM](https://www.kaggle.com/datasets/caseydurfee/mgm-grand-nfl-betting-data), [NBA reports](https://github.com/sportsdataverse/sportsdataverse-data/releases/tag/nba_stats_injury_report), [NBA logs](https://github.com/llimllib/nba_data), [NFL schedules](https://nflreadr.nflverse.com/articles/dictionary_schedules.html), [ESPN NBA](https://www.espn.com/nba/injuries), [ESPN NFL](https://www.espn.com/nfl/injuries), [Sleeper](https://docs.sleeper.com/), [Playbook](https://api.playbook-api.com/betting-splits-api), [Odds API](https://the-odds-api.com/liveapi/guides/v4/).

Do not promote on sample size alone. Review by league, strategy and version after 300 distinct qualifying decisions and a later untouched confirmation period. Require paired forecast and calibration checks, positive flat and worse-price returns, a positive lower uncertainty bound, price-matched controls and favorable independent closing value. Check 70% and 80% win-rate targets separately. No setting may promote an unreviewed model.

## NFL and NBA provider comparison (split-audit-v1)

The owner-only split comparison shows seven days by league, independent of scorecard strategy filters. PASS for real bets. No sale, switch, grading or promotion. The first combined prediction is the first matched decision, not necessarily a public pick. Saved cards retain their original permanent IDs, forecasts and prices.

The minute job reads only stored records. Each fresh funded early or closing decision can receive a new immutable observation when its board or provider evidence arrives. The unique key includes the decision and source record IDs. No historical reconstruction, provider requests or overwriting a decision. The exact odds snapshot must still be within ten minutes and pregame. For an NBA board ten minutes earlier, require verified PropLine alignment and stop at the earlier time.

Both tests use the saved team and news inputs and the same best retail favorite quote. Require a qualifying forecast at 2% expected return and a strictly positive money-minus-ticket gap from that provider alone. This is a research filter, not a trained probability adjustment or proof of sharp action. PropLine must match both DraftKings prices; the displayed retail offer may be at another book. Playbook is aggregate sentiment, not a DraftKings quote. Each source needs its own update within 30 minutes. A side's last change is not the board update. Movement compares the closing favorite with that same team at the first valid early sample, only for matching event IDs and strictly advancing source time.

## Favorite value and public betting (favorite-edge-v1)

Only new, immutable NBA/NFL split observations and MLB research frames carry this versioned evidence. Older records remain unchanged. No external calls, public advice, sales, switches, promotion or new grades. The owner view shows the most recent saved test, not an executable quote. A missing measurement is unknown, never a win.

- Use the existing favorite, full-game retail price, team estimate and availability checks. Compare estimated win probability with break-even and report expected return, not just win likelihood. Keep the existing 2% hurdle and scenario veto. NFL starter news is a gate, not a probability bonus. Record reported player status changes, MLB batting order and probable starter changes. MLB keeps its existing game identity, starter reprice and settlement checks.
- For a closing frame, use the most recent comparable early frame. Measure the same team's change in median no-vig probability across at least three common retail books whose timestamps advanced. Subtract it from that team's model change over the same period. This is not causal attribution to news. Do not compare raw American price differences or two different favorites.
- Reverse movement requires a stable ticket majority, the same provider and event identities, a later source clock and a move against the majority. Only a move toward the current favorite supports it. Positive money minus tickets is a separate bet-size proxy. A combined paper qualifier requires both signals from one feed, a qualifying model and Pinnacle and Circa each independently clearing 2% at the retail price. Never blend feeds or treat the gap as proof of a professional bettor.

### Owner strategy performance

The read-only performance panel compares the market favorite, positive money gap, reverse movement toward the favorite, team/news value, sharp confirmation and the combined test. It uses saved favorite-edge-v1 observations only. Select a league, window, split source and (for MLB) settlement terms. Book, price band and strategy filters on the separate scorecard do not apply.

Keep the last valid pregame observation per game in that window before checking qualification. Never add windows, feeds or strategies together. Complete evidence restricts closing comparisons to games with all inputs, not games where all tests passed. Missing inputs are not losses. Risk one unit at the saved price. Only wins and losses count toward 300; pushes, voids, unresolved cases and pending entries are separate. Closing value uses a later eligible fair price, not the entry itself. A 70% floor and 80% goal are targets, not demonstrated results. No automatic promotion or public card changes.

### Historical check of the gap only

Run `node --import tsx script/favorite-gap-replay.ts nba_archive.csv nfl_archive.csv` on [NBA BetMGM](https://www.kaggle.com/datasets/caseydurfee/mgm-grand-nba-betting-data) and [NFL BetMGM](https://www.kaggle.com/datasets/caseydurfee/mgm-grand-nfl-betting-data) archives. Use unique IDs, valid two-sided shares and odds, one winner and a clear favorite. Risk one unit per game at the recorded American price. These are descriptive, single-book records without synchronized entry times, sharp quotes or news. They do not validate PropLine, Playbook, reverse movement or the combined test.

| League and sample dates | All favorites | Positive gap W-L | Win rate | Units | ROI |
|---|---:|---:|---:|---:|---:|
| NBA 2021-10-19 to 2026-02-12 | 5,562 | 1,158-674 | 63.21% | -85.02 | -4.64% |
| NFL 2021-09-09 to 2026-01-04 | 1,203 | 294-133 | 68.85% | +7.67 | +1.80% |

Neither cleared 70%. The target remains 80%, with profitability, worse-price, independent closing value and untouched confirmation requirements unchanged. Synchronized rules require prospective evidence.

## NHL private trial (nhl-form-v1)

Choose NHL under Line Movement > Moneyline trial. The game card is PASS, even when a paper screen qualifies. It is not the separate opening-line Lead Tracker. Do not sell or switch from this experiment. No public board writes.

- Reuse existing moneyline snapshots only. No extra Odds API request. The NHL schedule currently funds a main-start close, not a guaranteed pair of early and closing observations. If an existing snapshot also covers a later start, it can qualify as an early quote. No two-window movement without two independent clocks and matching identities.
- Use the [NHL schedule and scores](https://api-web.nhle.com/v1/score/2026-12-19) to verify the regular-season fixture, both teams and exact start. Use the [team schedule](https://api-web.nhle.com/v1/club-schedule-season/BOS/20262027) for ten prior completed regular-season games in the same season, excluding the game day. Margin is the home team's mean goal differential minus the away team's. Rest is the difference in days since last game, capped at four days per team.
- The form probability is the retail no-vig home logit plus a fitted intercept, margin and rest adjustment, converted back to probability. Use the complement for the away favorite. [Official starters](https://api-web.nhle.com/v1/gamecenter/2026020567/boxscore) must be explicitly marked before puck drop. [ESPN injuries](https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/injuries) and goalies are vetoes, not fitted player effects. Missing, stale, uncertain or conflicting reports block the team screen. Prices and independent split evidence can still be studied.
- Only timestamped [Playbook](https://api.playbook-api.com/betting-splits-api) NHL moneylines may enter a split test. At most one slate per early/closing window per Eastern day, within the existing monthly limit after reserving daily NBA and NFL capacity. No substitution of historical data, PropLine, or a local receipt time. The audit migration expands the league check without rewriting any observations. Use the existing six favorite tests and 2% return hurdle. Only the matching official NHL game ID can grade once, including overtime or shootout. No regulation-only lines.

## Historical backtests (offline)

Run `node --import tsx script/moneyline-history.ts nba_archive.csv nfl_archive.csv nhl_splits.json mlb_splits.json nhl_lines.csv` and compare its JSON with `server/data/ml-history.json`. The five input fingerprints are in argument order. No credentials, requests or database writes. Only aggregate counts, parameters and fingerprints ship; the owner endpoint keeps the historical panel separate from live filters, paper records, closing values and the 300-decision review.

The first two inputs are the BetMGM archives linked above. The other split inputs are archived [NHL](https://api.actionnetwork.com/web/v2/scoreboard/nhl?bookIds=15&date=20241008) and [MLB](https://api.actionnetwork.com/web/v2/scoreboard/mlb?bookIds=15&date=20240328) Action Network scoreboard records. The nine-field moneyline array contains away/home American prices at 2/3, ticket shares at 4/5 and handle at 7/8. Require named opponents, one event ID, unique matchup per day, a non-tied result, complete balanced shares and unequal payouts. Exclude overlapping preseason dates before October 8, 2024 for hockey, unnamed later records and ambiguous doubleheaders. These are single-source snapshots without verified entry times. Do not infer a live bet, pitcher terms or real-time sharp movement.

| Archive | All favorites W-L | ROI | Money gap W-L | ROI |
|---|---:|---:|---:|---:|
| NBA | 3773-1789 | -4.01% | 1158-674 | -4.64% |
| NFL | 800-403 | -4.06% | 294-133 | +1.80% |
| NHL | 730-467 | -3.31% | 195-128 | -1.91% |
| MLB | 2644-1987 | -5.47% | 1313-982 | -5.39% |

The NHL lines file combines [historical prices](https://github.com/flancast90/sportsbookreview-scraper), [ESPN odds](https://sports.core.api.espn.com/v2/sports/hockey/leagues/nhl/events) and [Action Network](https://api.actionnetwork.com/web/v2/scoreboard/nhl?bookIds=15&date=20241008). Fit only 2018-19 through 2023-24 (6,023 games). The 2024-25 and 2025-26 later-season replay uses a single closing price pair rather than the live multibook panel. Among 2,201 priced games only four qualified, 4-0 for +2.77 units. Far too few to infer an edge. This is a separate test of form and rest without pregame goalie or injury archives, not validation of the full strategy.
