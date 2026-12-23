# Smart money: owner-only paper research

On by default at Railway startup with PostgreSQL; an explicit SMART_MONEY_PAPER=false overrides it. Outside Railway set SMART_MONEY_PAPER=true to opt in. Reuses the existing pregame board with no extra odds requests, no orders and no changes to issued picks.

GET /api/best-bets/owner/smart-money?date=YYYY-MM-DD uses Central game day. A game/start/minute identifies one immutable frame, keyed separately for doubleheaders. Only fresh builds of today's and tomorrow's existing line boards trigger capture, never history or a cache hit. Next day coverage is opportunistic. No invented open, close, provider timestamp or checkpoint. Last seen is not a verified closing price. Null is not zero.

Each frame stores away/home (totals: over/under) pairs. Spread points are away-side. Book price pairs are exact to each book's line; aggregate splits refer to the market, not a specific book or alternate line. Read before MLB consensus supplementation. Board timestamps are not verified provider refresh times. The sample is game-level. Permanent original IDs reference separate, unchanged tickets. Scheduled start and feed pregame status are both required; late database arrivals are rejected.

Disable by setting the flag to false. This stops reads and capture, not historical retention. Use a disposable database with TEST_DATABASE_URL for integration tests.

## Pressure v1

Replay in observation order. A gap of 8 points signals interest, not a known professional bettor. Test 15+ points with <50% tickets and >=55% handle over 10 minutes of continuous observations ending in a changed reading. A 10-point handle jump within five minutes in the last hour is a late increase. A swing from +8 to -8 flags a reversal.

Measure half-point spread/total moves or two points of de-vigged moneyline probability at matched books. Reverse movement requires a majority of at least two measured books moving against 60% tickets since first seen. Steam proxy requires three distinct books moving together and none materially opposite over consecutive observations within five minutes. This is sampled movement, not timestamped order flow. Null means insufficient coverage.

Moneyline split confirmation uses only already stored PropLine/DraftKings and Playbook audit evidence available at that time. Require both gaps >=8, ages <=30 minutes and identified nonoverlapping upstream books. Unknown overlap, opposing gaps and insufficient coverage remain separate. No extra provider calls. Never count a second publisher of the same data as a second vote.

## Robinhood paper comparison v1

Uses owner-confirmed Phase C quotes already saved against permanent game ticket IDs. Manual entry stays manual. Each quote is replayed only against frames stored by receipt time. The current comparison uses the latest receipt, never a best historical price. It expires at five minutes or scheduled start, and a subsequent spread or total line change requires a new quote. Historical entries are diagnostic, not independent graded bets.

Require exact full-game moneylines or half-point spreads/totals, owner-confirmed settlement, three or more matching two-way retail books, and unanimous favorite direction. Remove vig per book and take the median. All units are cents per $1 contract. Maximum whole-cent ask rounds down the lesser of 70 and fair percentage minus 5, less the fee. Use unrounded edge for the 5 to 10 point screen. A larger gap needs manual mismatch review. This is a price test independent of pressure, not an approved bet, trade or exit signal.

## Best Bets / Smart Money trial

Conflict veto (NFL, NBA, NHL, MLB): when a side has at least 55% of handle, fewer than 50% of tickets and a gap of at least 15 percentage points, PASS on both sides of that market if the opening-to-current move favors the other side. Use two-sided normalized moneyline probabilities, signed away spread or total points. Flat, missing or inconsistent data do not establish a conflict and never independently qualify an entry. The trial also rejects majority adverse movement among at least two comparable books. A price check cannot override the veto.

Apply the trial veto to frames marked conflictRule=1 going forward. Earlier paper entries retain the first price and grade. On the official board a conflict prevents new saves and switches, marks pregame originals withdrawn, and leaves frozen results alone. Tracking-only and withdrawn entries stay in history, outside the headline.

Owner-only tab and GET /api/best-bets/owner/smart-money/trial?days=7&sport=All. The server needs SMART_MONEY_PAPER=true in the Railway prop-edge service. Check the deployment, then verify increasing saved frame counts on two distinct pregame board refreshes. A 200 HTML app shell is not a successful API response. The client does not start collection. Do not backfill missed pregame observations.

Today, 7 days and 14 days are inclusive Central calendar dates. The record is a replay of immutable pregame evidence. Take the first qualifying side per game/start/market with the minority-ticket screen, no conflicting audited splits, and either independent split confirmation or matched-book movement support. Require three or more valid two-way books unanimously favoring that side at the observed line. Never switch to a later side. Multiple markets on one game can be correlated.

Use only completed, strictly matched scoreboard results. Missing finals remain pending; ties at the line are pushes. Neither enters the win-rate denominator. This is direction accuracy, not realized Robinhood return. Current private quote checks are separate. No trade, public recommendation, result ledger or automatic promotion changes. A short 1–2 week observation period is exploratory only.

Bet cards show the best available matching sportsbook price at the first qualifying observation. One unit risked per pick; net units use decimal payout minus one on wins and minus one on losses. ROI excludes pushes and pending results. Never substitute a sportsbook entry for a Robinhood execution. Stale or withdrawn support and a matching Robinhood PASS move the card to tracking without changing its original record. GET /api/health/smart-money returns only current Central day aggregate database write counts and timestamps, cached for 15 seconds.
