# Smart money: owner-only paper research

Off by default. Requires PostgreSQL and SMART_MONEY_PAPER=true. Do not enable before review of storage permissions. No external requests, UI changes, order placement, grading or changes to issued picks.

GET /api/best-bets/owner/smart-money?date=YYYY-MM-DD uses Central game day. A game/start/minute identifies one immutable frame, keyed separately for doubleheaders. Only fresh builds of today's and tomorrow's existing line boards trigger capture, never history or a cache hit. Next day coverage is opportunistic. No invented open, close, provider timestamp or checkpoint. Last seen is not a verified closing price. Null is not zero.

Each frame stores away/home (totals: over/under) pairs. Spread points are away-side. Book price pairs are exact to each book's line; aggregate splits refer to the market, not a specific book or alternate line. Read before MLB consensus supplementation. Board timestamps are not verified provider refresh times. The sample is game-level. Permanent original IDs reference separate, unchanged tickets. Scheduled start and feed pregame status are both required; late database arrivals are rejected.

Disable by unsetting the flag. This stops reads and capture, not historical retention. Use a disposable database with TEST_DATABASE_URL for integration tests.

## Pressure v1

Replay in observation order. A gap of 8 points signals interest, not a known professional bettor. Test 15+ points with <50% tickets and >=55% handle over 10 minutes of continuous observations ending in a changed reading. A 10-point handle jump within five minutes in the last hour is a late increase. A swing from +8 to -8 flags a reversal.

Measure half-point spread/total moves or two points of de-vigged moneyline probability at matched books. Reverse movement requires a majority of at least two measured books moving against 60% tickets since first seen. Steam proxy requires three distinct books moving together and none materially opposite over consecutive observations within five minutes. This is sampled movement, not timestamped order flow. Null means insufficient coverage.

Moneyline split confirmation uses only already stored PropLine/DraftKings and Playbook audit evidence available at that time. Require both gaps >=8, ages <=30 minutes and identified nonoverlapping upstream books. Unknown overlap, opposing gaps and insufficient coverage remain separate. No extra provider calls. Never count a second publisher of the same data as a second vote.
