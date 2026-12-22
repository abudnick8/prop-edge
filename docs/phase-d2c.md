# D2C: confirmed goalie paper decisions

Plan before implementation. Owner only, disabled by default. No original pick edits, public cards, order placement, paid calls or inferred Robinhood prices.

1. Log reviewed NHL starter announcements against the official game before puck drop. Freeze a dated Puck Nightly snapshot and NHL save form for each goalie. No postgame starter substitution. Use the announced goalie's prior starts instead of D2's rotation estimate: this is a new test, not continuation of its record.
2. Take one paired ESPN DraftKings ±1.5 observation after confirmation. Track the shorter side, rest, the 70% cap, positive GSAx per 100 gap and at least .010 save-rate advantage separately. Save all filters, even when passing. Compare agreement vs each single signal and with vs without the cap. No picking a new cutoff from results.
3. Require explicit matching Robinhood terms, ask and fees for a separate Robinhood paper decision. Require both goalie signals, rest, a qualifying sportsbook benchmark and all-in cost ≤70¢ and no worse than the book. Otherwise PASS. No win estimate derived from price.
4. Lock first decision under its game ID. Grade the original side at final, even if starters change. Compare flat-risk profit, win rate, sample and worse-price stress separately by venue. Use D2B gates before considering any public change.

## Historical check: why separate price from win rate?

These are exploratory [D2](phase-d2-nhl.md) results using projected goalies and untimed sportsbook snapshots. They are not the new confirmed-starter rule or Robinhood trades. With one unit risked per bet:

Screen | 2018–21 units | 2022–23 units | 2024–26 partial units | Overall W-L | Overall units
---|---:|---:|---:|---:|---:
Rested goalie advantage, implied price ≤70% | −38.17 | −12.79 | +32.46 | 914-549 | −18.50
Same conditions, implied price >70% | −15.27 | −12.42 | −20.18 | 342-180 | −47.87
Rested vs back-to-back alone | −7.15 | −9.44 | −6.86 | 472-282 | −23.45
Capped plus team save-rate advantage | −47.12 | +4.63 | +6.60 | 556-357 | −35.88

The expensive group won 65.52% yet lost in every period. Avoiding it reduced losses, not proof of a winning strategy. Rest alone and stacking team save rate also failed. These overlapping cohorts cannot be summed. Run with the same archives:

    node --import tsx script/phase-d2c-controls.mjs nhl_lines.csv nhl_goalie_cache

## Owner operation

Requires a separate decision to enable NHL_D2C_PAPER=true with DATABASE_URL. No scheduled pulls, new secrets, public card, client UI or production activation. GET /api/best-bets/owner/nhl-paper returns the ledger and overlapping cohort counts, wins, units and stress. POST to that path in order, once per step:

1. confirm: send step, numeric game and home and away objects. Each has NHL player (numeric ID), team (NHL abbreviation), source (official NHL team/league news URL), confirmed:true. Owner must read each announcement, check game and player identity, and reject projections. Article contents are not auto-verified. The server checks [game status](https://api-web.nhle.com/v1/gamecenter/2026020591/boxscore), [prior schedule](https://api-web.nhle.com/v1/score/2026-12-21), [NHL game logs](https://api-web.nhle.com/v1/player/8473575/game-log/20262027/2) and [Puck Nightly data](https://github.com/nightlydata-official/nhl-analytics-open-data). It freezes aggregates, game IDs, sources and digest. Regular season 2026–27 only. GSAx through the file's last prior date, no more than seven days old; official starts through yesterday. Same minimums as [D2B](phase-d2b.md). Missing or conflicting evidence can block entry.
2. price: send step and game. Optionally include robinhood with confirmed:true, market:full-game-puck-line, team, numeric line, UTC start, contract, venue (Kalshi, CDNA or Rothera), outcome (Yes or No), bid, ask and fee in cents per $1 payout. Confirm live terms including overtime and settlement before submitting. Manual receipt is not a verified fill. First valid observation locks even a PASS. [ESPN](https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard?dates=20261222) provides the paired benchmark. No ticket split is inferred. Failed input or unavailable feed returns an unsaved PASS; track coverage separately. Database time must be before start and within two minutes of request.
3. grade: send step and game after OFF. No replacing earlier steps. Win and control reflect the saved shorter side even on a PASS. Only non-null book and robinhood results count toward their respective paper records. A change of starter is flagged when knowable. No automated refunds or repricing: exclude disputed or void markets from inference pending review.

Data credit: [Puck Nightly](https://pucknightly.com/data-license), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Transformations: last ten appearances, all-strength GSAx per 100 unblocked attempts. No claim of independent validation. Owner-selected games are subject to selection bias; collect a full prospective slate with missing-game reasons before judging performance.
