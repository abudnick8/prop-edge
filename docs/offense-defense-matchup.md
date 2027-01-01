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
