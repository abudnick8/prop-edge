# Offense versus defense in pick review

Base: main 4f628716. Work on feature/offense-defense-matchup, review PR only. A matchup is evidence about this market, not a replacement for price, validation, availability or official settlement.

## Review and implementation sequence

1. Trace the existing Brain inputs, moneyline and strategy selections, official cards, NFL weekly and MLB daily selections, Game Scan, saved evidence and UI. Inventory existing scoring, form and advanced-stat sources. Check recent strategy history and league-specific backtests before enabling any gate.
2. Define one typed matchup and review function for the browser and server. Project both teams with league-average scoring multiplied by relative scoring offense and the opposing relative points allowed. Expose both directions, ranks, units, samples, timestamps, provenance, market-specific reasoning and clear limitations. Never grade a player prop from team scores.
3. Read current regular-season league data using free keyless sources. Validate season, sample, league coverage, team aliases and freshness; cross-check independent feeds where available. Deduplicate concurrent fetches and bound cache life and timeouts. An unavailable or conflicting input is not an average team. No fallbacks to historical tables. Serve a read-only slate lookup without invoking the publisher.
4. Use the same pregame review for each applicable pick path and present the evidence alongside the actual pick in Brain and supporting views. Compare a signed spread from the selected side and totals against the stated line. Apply only validated thresholds and safeguards. Never promote a tier from matchup evidence alone, turn a pass into a bet or change the original price. No rewriting saved, started, locked, dropped, switched or historical picks, permanent IDs, grades or records. Keep paper research separate.
5. Exercise both directions, missing or partial inputs, bad lines, aliases, early samples, season changes, cross-feed disagreement, cache failures, historical cutoff and duplicate events. Check eligible versus protected decisions, price and evidence behavior, source isolation, board and journal regressions. Build tracked client/server artifacts. Inspect public-only examples on desktop and mobile; report measurement limits and unverified cases in the PR. No merge or deployment.

## Acceptance

- A reader can see which offense faces which defense, the sample and source, and whether the combined comparison supports, opposes or does not distinguish the selected side or total.
- All leagues degrade safely when information is missing or out of season. A failure must not stall the official board or issue a synthetic recommendation.
- Replaying an old pick must not attach later team performance to its original evidence. Research and current reviews cannot mutate grading or backfill historical decisions.

## Implementation and audit

The Brain reads a single optional league feed. Best Bets attaches both directions after selection and pricing, before capture. Game Scan reviews each side at its signed line, and the moneyline promotion check adds a reason, not a new probability. A prop's team projection is context only. The stored card wins during refreshes and concurrent saves, including when the original predates the review.

The comparison for each offense is its scoring rate times the opposing team's allowed rate divided by league scoring per team-game. The denominator uses total points, goals or runs divided by total team-games. Home adjustment is zero. A selected side is compared to zero on moneylines or to the signed handicap on spreads. For totals the gap is projected combined score minus the line for overs, reversed for unders. The following absolute cutoffs are inclusive. Smaller gaps are neutral. The verdict does not gate a pick, tier or stake.

| League | Minimum games per team | Moneyline | Spread | Total |
| --- | ---: | ---: | ---: | ---: |
| NFL | 4 | 6.5 | 4 | 3.5 |
| NBA | 10 | 4.5 | 3 | 3.5 |
| NHL | 10 | 0.65 | 0.95 | 0.30 |
| MLB | 20 | 1.0 | 0.9 | 0.8 |

The projection is descriptive, not a calibrated win probability. It does not adjust for pace, strength of schedule, injuries, goaltenders or starting pitchers. The 30 recorded game fixtures check the arithmetic and market signs, not profitability.

### Changes that can affect newly generated picks

- NFL Pick of the Week previously compared points scored with points scored. It now uses the two projected scores inside the existing -8/+10 scoring term. The positional comparison uses both defenses within -9/+12, and no longer falls back to static ranks. Player props show a rank only for a complete current league-wide position table.
- MLB Pick of the Day replaces a runs-scored differential with the two-sided projection inside -6/+8. Good opposing pitching lowers expected runs instead of raising them. Team Wins Today uses OBP plus SLG, same-season data, verified pitcher hand and fixture-specific prices. A game with incomplete inputs is omitted rather than assigned a synthetic average.
- These corrections can change **new** confidence grades and order. The matchup verdict itself never changes an action. The pre-existing MLB random simulation and side-reversal logic are not a new matchup rule and remain a separate follow-up.

### Source and freshness policy

- Regular-season scoring tables: [NFL](https://site.api.espn.com/apis/v2/sports/football/nfl/standings), [NBA](https://site.api.espn.com/apis/v2/sports/basketball/nba/standings), [NHL](https://site.api.espn.com/apis/v2/sports/hockey/nhl/standings), [MLB](https://site.api.espn.com/apis/v2/sports/baseball/mlb/standings). NBA uses ESPN alone. Multiple ESPN endpoints count as a single provider.
- Fresh schedule checks follow standings, not the other way around. The two ESPN scoreboards must agree on the event list and states, for example [NBA schedule](https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=20270101&limit=100) and [alternate endpoint](https://site.web.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=20270101&limit=100). Verified same-day finals are removed. A live or uncertain team gets no projection. A profile expires after three hours or a Central date change.
- Cross-checks: [NFL game scoring](https://site.web.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard), [NHL standings](https://api-web.nhle.com/v1/standings/now), and [MLB official regular-season standings](https://statsapi.mlb.com/api/v1/standings?leagueId=103,104&season=2027&standingsTypes=regularSeason&hydrate=team). MLB must have current-season games confirmed by StatsAPI. There is no prior-season fallback.
