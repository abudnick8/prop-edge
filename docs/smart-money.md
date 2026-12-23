# Smart money: owner-only paper research

Off by default. Requires PostgreSQL and SMART_MONEY_PAPER=true. Do not enable before review of storage permissions. No external requests, UI changes, order placement, grading or changes to issued picks.

GET /api/best-bets/owner/smart-money?date=YYYY-MM-DD uses Central game day. A game/start/minute identifies one immutable frame, keyed separately for doubleheaders. Only fresh builds of today's and tomorrow's existing line boards trigger capture, never history or a cache hit. Next day coverage is opportunistic. No invented open, close, provider timestamp or checkpoint. Last seen is not a verified closing price. Null is not zero.

Each frame stores away/home (totals: over/under) pairs. Spread points are away-side. Book price pairs are exact to each book's line; aggregate splits refer to the market, not a specific book or alternate line. Read before MLB consensus supplementation. Board timestamps are not verified provider refresh times. The sample is game-level. Permanent original IDs reference separate, unchanged tickets. Scheduled start and feed pregame status are both required; late database arrivals are rejected.

Disable by unsetting the flag. This stops reads and capture, not historical retention. Use a disposable database with TEST_DATABASE_URL for integration tests.
