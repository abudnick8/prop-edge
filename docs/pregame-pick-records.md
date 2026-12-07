# Best Bets pregame records

The server refreshes the Best Bets board on startup and once per minute, with at most one refresh in flight. Opening a page is not required. The server runs the existing selection rules before sending the board to clients. A failed capture is not treated as a successful refresh. Historical picks are not backfilled.

## Reading the record

- `GET /api/best-bets/originals?date=YYYY-MM-DD` lists original observations for the Central-time game date, including selections no longer on the board.
- `GET /api/best-bets/originals/:id` returns the original evidence. Results on Best Bets links to that record for newly captured picks.
- `GET /api/best-bets/board` returns the current board. The permanent ID is separate from the legacy display/ranking slot. An entry without a permanent ID on this response is not a new confirmed pregame recommendation.

Each original includes the event, market, side, player if applicable, original line and American price, the source of the price, the selected market's ticket percentages, scheduled start and server capture time (UTC). For team picks, spread context is stored separately so moneyline splits cannot be confused with spread splits. A moneyline has no point line. A hitter's 1+ hit is represented as over 0.5. Missing prices and splits are null; never substitute −110, 50%, or a model probability. Capture time means when the app observed the pick, not the sportsbook's last update.

## Storage and failure behavior

Railway uses the existing PostgreSQL connection (`DATABASE_URL`) and a dedicated `best_bet_originals` table. Inserts are keyed by stable ID; conflicts return the original without updating it. The insert checks the database clock against scheduled start. A configured database outage does not silently switch to ephemeral storage. Local runs without PostgreSQL use atomically published per-ID files under the server's data directory. No Google account or spreadsheet is required.

Unknown start times and picks first seen after start are not archived as pregame records. Results, withdrawals and subsequent changes never delete an archived original. The archive is evidence collection only: no PASS, SWITCH or cash-out alerts are enabled.

## Verify

Run `npx tsx --test server/pick-evidence.test.ts server/final-settlement.test.ts` and `npm run build`. After deployment, verify the production board and results load; inspect the date archive for the next eligible pick and confirm that the original ID, terms and timestamp remain identical after a refresh.
