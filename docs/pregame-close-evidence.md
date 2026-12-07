# Public Fade: pregame closing-line evidence

The Public Fade grader previously read odds and ticket/handle shares from completed games. Those fields can change after the start. Going forward, a completed response supplies the score and fixture identity only. Existing history is not repaired, relabelled as verified, or overwritten; the tracker shows separate counts for legacy games and games with frozen evidence.

## What “close” means here

This is the first usable consensus observation the app receives between ten and five minutes before the scheduled start, not a sportsbook's official last quote. The stored time is the app's observation time, not the bookmaker's update time. An existing fresh board response for NFL, NBA, NHL or MLB can supply the observation; a cache hit cannot. There is no new quote poll, subscription, API key, or guarantee that a game will be covered.

Postgres independently checks its clock at insert. A unique fixture key (sport, provider event ID, scheduled start, ordered team IDs) plus insert-only writes prevents replacement by later prices or by another replica. Only full-game, non-live, non-alternate, normal-status consensus market pairs with valid prices, matching lines, and ticket shares qualify. Missing handle shares remain null. A missing market, rescheduled fixture, database outage, or missed capture window does not trigger a completed-game odds lookup or a substitute price.

## Free-source rollout

Deploy only after owner review. Postgres is required. Leave `AN_PREGAME_CAPTURE_AUTHORIZED` unset unless the owner has confirmed that this use of the existing feed is permitted at no cost. A publicly accessible response is not a data licence; see [Action Network terms](https://www.actionnetwork.com/terms). With capture off, historical results remain available, but new Public Fade grades cannot be made from final-market prices. No paid alternative is activated.

When enabled, the existing settlement timer checks pending observation dates over the past seven days and joins only completed scores. A missing or postponed final can be retried inside that window. Frozen grades and observations use new tables; neither the legacy JSON store nor permanent Best Bets originals are updated. The existing aggregate strategy views still include legacy games and should not be read as a clean prospective track record. This change is scoped to the Public Fade archive, not every Line Movement screen, a new pick filter, or a full CLV tracker.

## Railway verification after an approved merge

Check that the tracker and Best Bets board still load. Confirm the legacy game count remains visible. If capture is authorized, observe one eligible game: the stored observation and database receipt must both be in the pregame window. After the game, confirm the grade uses those same market values even if the final response differs. If no eligible game has finished, leave the live end-to-end check pending rather than backfilling evidence.
