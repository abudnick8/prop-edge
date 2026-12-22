# Clubhouse IQ: Phase C2 automated pricing review

**Decision on December 22, 2026: keep Phase C manual.** No reviewed source establishes all three requirements: a no-cost automated feed without new credentials, permission to retain and analyze quotes on the hosted service, and a verifiable Robinhood buy price for the exact contract. This is a release decision, not a claim that no such feed exists. No quote endpoints, accounts, live data collection, or trades were used in this review.

## What the app needs

For NFL, NBA, NHL and MLB, compare a one-contract buy on the exact outcome with the same sportsbook pick. A price a person could pay matters more than the last reported trade. The [Robinhood order guide](https://robinhood.com/us/en/support/articles/trading-event-contracts/) names KalshiEX, ForecastEX, Rothera and Crypto.com Derivatives North America (CDNA). That list does not establish which venue carries any particular game or that every exchange listing is offered through Robinhood. Do not hard-code a sport-to-venue map.

## Source decisions

| Source | What the published material establishes | Decision for Clubhouse IQ |
| --- | --- | --- |
| Robinhood | The [current agent tool list](https://robinhood.com/us/en/support/articles/trading-with-your-agent/) does not list a prediction-market quote tool. [Terms](https://cdn.robinhood.com/assets/robinhood/legal/Robinhood%20Terms%20and%20Conditions.pdf) limit content to personal, noncommercial use and restrict copying for distribution or commercial use. | Preferred source. No documented permission found for this hosted workflow. Do not scrape pages, reuse account sessions or use unofficial endpoints. [Transaction history](https://robinhood.com/us/en/support/articles/event-contracts-taxes-statements/) can reconcile fills and fees, not reconstruct missed pregame asks. |
| Rothera | [Market data](https://rothera.io/market-data/) describes real-time depth, reference data and history, distinguishes public volume reports, and flags credentials, agreements and licensing for certain products. | First exchange inquiry for game markets. No confirmed no-cost live access with retention rights. Historical trades and volume files are not a live order book. |
| Crypto.com / CDNA | [Predictions API](https://data.crypto.com/) advertises keyless personal access, sports contracts and a price route. The linked [July EULA, §1](https://data.crypto.com/static/eula.pdf?v=eula_v3) restricts copying, derivative works and automation except where specifically permitted. The [site terms](https://www.nadex.com/legal/) are not a data license. | First inquiry for a keyless technical pilot. Confirm hosted retention, analysis rights, specific leagues and props, timestamps and executable depth. A price route alone proves none of these. No data pull authorized. |
| Kalshi | [Quick start](https://docs.kalshi.com/getting_started/quick_start_market_data) documents unauthenticated market data and a bids-only book. [Developer agreement, §3](https://assets.kalshi.com/Kalshi-Developer-Agreement.pdf) limits API use to a member’s own trading on Kalshi and restricts collection, storage and sharing. | Do not ingest for Robinhood paper research under standard access. A reciprocal ask derived from the opposite bid is an exchange calculation, never a Robinhood observation. |
| ForecastEx | [Rulebook, Rule 411 and proprietary information provisions](https://www.cftc.gov/filings/orgrules/rules08272622461.pdf) address participant access and restrictions on redistribution. | No verified free permitted route for these sports markets. Do not add it to the manual venue list without specific contract and permission evidence. |

Keyless access and owner-only display do not by themselves authorize copying, persistent storage or analytics. Permission for internal testing is separate from permission to publish prices or derived signals. No paid feeds, new keys or OddsPapi. Recheck provider terms immediately before any implementation.

## Fee discrepancy that affects breakeven

The [Robinhood overview](https://robinhood.com/us/en/support/articles/event-contracts-overview/) describes rounding up and a maximum commission of one cent per contract. The [RHD fee schedule](https://cdn.robinhood.com/assets/robinhood/legal/RHD_Fee_Schedule.pdf) gives a probability-weighted calculation, rounding and separate exchange charges, without stating that cap in the formula. A flat two-cent total is not verified for every contract.

For one hypothetical 50¢ contract without Gold, 10% × 0.50 × 0.50 × 1 gives $0.025, or 3¢ rounded up before a cap, versus 1¢ with the stated cap. That two-point difference could consume the entire proposed edge threshold. Do not silently pick either interpretation. Require explicit total fees for that side, size and venue from an authorized preview or owner confirmation. A quote with unknown fees is not eligible for return or edge calculations.

For an exact binary $1 payout held to settlement, a hypothetical 65¢ ask plus 1¢ confirmed total fees needs 66% wins. A book price of -200 implies 66.67% before removing margin. The 0.67 percentage point difference is a cost comparison, not evidence of a winning strategy. Exclude mismatched push, overtime, partial payout, void and player participation rules.

## Proposed pilot after permission and separate approval

1. **Verify rights first.** Record provider, terms version, permitted use, storage period, redistribution limits, rate limits and cost. Missing or expired authorization stops collection. If the provider does not allow the required retention, do not start.
2. **Match the contract.** Use the immutable pick ID plus event, league, scheduled time, participants, athlete, market, period, line, side, Yes/No interpretation, settlement rules, venue and contract ID. Verify Robinhood availability separately. Skip ambiguous matches, reschedules and live games. A permanent ID alone does not pin the line.
3. **Schedule from issuance.** Use the existing Phase C two-minute windows beginning at issuance, T−60 and T−5. Record only real observations. If first published at T−20, mark T−60 missed. One receipt may satisfy overlapping windows but counts once. Never backfill an earlier window with a later price.
4. **Validate at receipt.** Require an open market, source timestamp, server receipt before start, non-crossed side-specific bid and ask, and at least one contract at the ask. Initially reject quotes older than 30 seconds or future-dated; measure whether the feed supports that limit. Check game status and the earlier of original and current start before writing. Reject delayed responses after kickoff. Show the reason for an unavailable quote.
5. **Isolate evidence.** Keep a distinct, append-only research series for authorized exchange observations, with provider observation ID, timestamps, size, fee source and original sportsbook terms. Deduplicate retries, not genuine changes. Never insert proxy prices into the [manual journal](../server/phase-c.ts), overwrite a published pick, or alter Phase B. Preserve all valid readings subject to licensed retention. No hidden fallback to trades, midpoints, sportsbook prices or historical closes.
6. **Check against manual quotes.** For each venue and market family, pair at least 30 distinct pregame contracts with owner-confirmed Robinhood readings within 15 seconds. Include both outcomes. Report attempted and missed windows, unmatched contracts, age, median and 95th-percentile absolute ask differences, signed bias and fee differences. Reject a candidate for comparison if any mapping is wrong or the 95th-percentile ask difference exceeds 1¢. These are proposed operational screens, not validation of returns. Even a passing exchange series stays labeled as a proxy.
7. **Grade separately.** Use the last eligible pregame observation per permanent ID within each series, never the cheapest later-selected price. No quote means no priced grade. Keep real fills, paper prices and exchange proxies separate. No promotion, betting instructions or order placement.

### Offline acceptance examples

| Synthetic case | Expected result |
| --- | --- |
| Quote source gives only a last trade, or a bid but no buy-side ask | Unavailable, even when the sportsbook has a price |
| Same event and side but +1.5 vs +2.5, regulation vs full game, or a possible sportsbook push vs binary loss | Reject mismatch |
| Approved exchange feed, exact contract, no direct Robinhood observation | Exchange research only; Robinhood remains missing |
| Source says T−3 seconds but database receives at T+1 second | Reject; no late insert |
| Manual receipts at T−60 and T−5 cost 61¢ and 65¢ including fees | Retain both; grade once at 65¢, not 61¢ |
| Feed permission lapses, fee is unknown, or scheduled game starts early | Stop or exclude as applicable; no guessed values |

## Next decision

Ask Robinhood first for direct quote access. In parallel, request written terms from Rothera and CDNA for an exchange-only comparison. No outreach has been sent. If neither path qualifies, the next useful change is a private manual-entry reminder and missed-window report, not a scraper.

**Draft provider inquiry:** Does your no-cost access allow a hosted sports research app to collect time-stamped best bids, asks, size, contract rules and identifiers at issuance and 60 and 5 minutes before games, without a new credential? May we retain those snapshots under a pick ID, calculate fee-adjusted paper returns and show them to the owner only? Please specify permitted retention, reporting restrictions, supported leagues, quote latency, rate limits, fee fields, and whether your prices represent a Robinhood customer’s buy quote or only your exchange book. Please separately identify any permission required for future public display.
