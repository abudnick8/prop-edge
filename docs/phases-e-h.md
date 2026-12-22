# E–H: four-sport paper study, version 1

Written protocol before scoring. Use the existing owner shadow pipeline. No public selections, repricing, changes to settlement, exchange proxies, paid feeds or automated trades.

- E: For NFL, NHL, NBA and MLB favorites require three two-sided books, remove the hold, exclude the best offer from the median forecast and require agreement on side. Compare the estimate with ask plus fees on exact Phase C Robinhood terms when present. Keep sportsbook controls separate. Require a 5 percentage point cushion, no more than 10 points (check outliers), cost ≤70%. This is an estimate, not a known true probability.
- F: Track actually listed NFL +3.5, NBA +6.5, NHL +2.5 and MLB +1.5 only when shorter in their market. Separate consensus from off-consensus lines. No invented ladders. For props use the issued side probability against the first exact price, with held markets excluded from paper signals.
- G: Compare fresh existing moneyline trial form, player availability, positive money vs ticket differential, sharp-book agreement and sensitivity checks on the same fixture. Missing evidence cannot count as agreement. No NFL or NHL injury coefficient invented, no unsupported MLB agreement.
- H: Record first observations before start per game, rule and venue, even passes. Settle at the exact original terms. Separate sport, rule, line family and venue. Compare positive returns after two points worse cost and ≥70% wins (80% goal) at least two points above average cost in each of three consecutive 100-decision blocks. Require conservative uncertainty bounds and independent review. No automatic publication.

Historical diagnostic: use single-book archive open no-vig favorite vs close paid price as an opening-anchor comparison only, not a reconstruction of the multi-book or Robinhood trial. Count only valid paired prices; record exact target lines separately. Audit first priced prop records, no assumed −110. Test 2018–21, 2022–23 and 2024–26 through archive cutoff. Never promote from these diagnostics.

## Replay on December 22, 2026

Run with the existing local lines archive (one CSV per league) and the saved [recent NFL props response](https://clubhouse-iq.up.railway.app/api/nfl/props/graded). The script prints SHA-256 digests. The archives are not redistributed; refreshing a rolling endpoint changes the sample. Historical feeds include [nflverse](https://github.com/nflverse/nfldata), [Sportsbook Review archive](https://github.com/flancast90/sportsbookreview-scraper), [ESPN](https://www.espn.com/) and [Action Network](https://www.actionnetwork.com/). Actual availability varies by season. Exclude duplicate ordered team/date keys, including ambiguous doubleheaders, and suspect moneylines. A dash means no qualifying sample, not zero losses.

    node --import tsx script/phase-eh.mjs history/odds graded.json

One unit risked per observation. Each cell is wins-losses, net units. The second group uses actual shorter-side spread prices capped at 70%, not simulated alternate odds.

Test | 2018–21 | 2022–23 | 2024–26 partial
---|---:|---:|---:
NFL opening estimate | none | 2-0, +1.23 | 10-5, +1.52
NBA opening estimate | none | 8-12, −6.66 | 27-23, −5.89
NHL opening estimate | 15-10, +1.26 | none | 12-15, −5.73
MLB opening estimate | 3-5, −2.60 | 6-1, +3.19 | 3-9, −6.73
NFL +3.5 | 44-39, +0.20 | 12-21, −10.48 | 18-18, −2.57
NBA +6.5 | none | none | none
NHL +2.5 | none | 34-29, −2.92 | 0-1, −1.00
MLB +1.5 | 2960-2074, −101.12 | 2033-1496, −133.55 | 3394-2308, −170.83

NFL opening estimate: 12-5, +2.74 units, +2.11 under stress. Selected for a separate prospective paper test after looking at the results. Only 17 qualifying games. A move away from the favorite could reflect new information. The prospective first timestamped check is not a close and is not a repeat of this historical result.

Prop snapshot digest 2793b1c328af23fe50ce23f297bfad127b07aebe538bbe543d0332e9c3aadc5c. Of 60 recent records, 22 distinct first lines in the returned sample left just nine priced and settled (2-7, −5.36 units). Two passed the edge screen alone after excluding held markets, both lost; neither was a favorite. Require side-specific book probability above 50% prospectively. The rolling sample is not full history.

## Running and interpreting the trial

With database-backed Phase B shadow capture enabled, E–H runs after board publication. Set BEST_BETS_EH_SHADOW=false to opt out. The owner-only [D2C](phase-d2c.md) manual endpoint also follows this shadow switch unless NHL_D2C_PAPER is explicitly set. No automatic starter announcements or Robinhood trading. No new paid provider requests. Manual Phase C quotes remain optional and are evaluated only on matching terms received within two minutes. Missing Robinhood information means no Robinhood entry, never a sportsbook proxy.

The owner Best Bets preview shows saved checks, sample size, wins, units and two-point stress. The [line movement board](https://clubhouse-iq.up.railway.app/api/line-movement?day=today) must have a current observation within 30 minutes. This clock is for the board, not proof of executable individual book timestamps. Off-consensus does not prove a formal alternate ladder. Opening timestamps must precede the current observation. G only runs with qualifying existing trial evidence, including a positive split gap, clear injury checks, form, sharp confirmation and the conservative scenario floor. Coverage is not guaranteed. A December 22 pregame dry run on 14 games produced 14 E passes.

The private best_bets_eh_v1 table locks the first row per rule, game or prop ID, and venue. Only settlement fields can change through this code. Grades use the saved side and line, a matched final or the original prop result. Pushes are excluded. Unresolved old games or duplicate exposures hold a group in Tracking. Each group is independent for reporting, not an additive portfolio. Gate labels only request review: each consecutive 100/100/remaining block must pass the protocol plus a three-standard-error Wilson lower bound over cost and positive day-clustered lower profit. A separate review of coverage, calibration, selection effects and independent evidence is still needed. No live strategy qualified.
