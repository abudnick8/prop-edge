# Phase D2B: NHL pregame goalie study

Research only. Freeze before scoring. Never replace an original pick or activate a bet.

1. Compare the shorter full-game ±1.5 price (D2 paired price checks, no ties, at most 70% implied) with at least one day off for that team. Require both starters explicitly announced by NHL or team, identified by NHL ID, game, team and date. Review the actual words, not projected lists. Record UTC observation and storage before a fresh paired quote and decision before scheduled start. First decision only. Keep subsequent changes in the grade, flag substitutions separately. Missing evidence means PASS.
2. For each goalie use the current regular season's last ten appearances including relief, prior dates only, at least five appearances and 150 unblocked attempts. Compute 100 × sum(all-strength goals saved above expected) / sum(unblocked attempts). Require a strictly positive advantage over the opponent. Pin the data release before decision. No fitting or threshold search.
3. Compare with the same eligible pool without the GSAx filter and D2 rule 9 (projected starter save percentage gap ≥ .010). Report overlap and disagreements on common coverage. Run a separate retrospective rotation forecast with dated appearances, never postgame identity. Untimed prices and a later model release cannot qualify as confirmed decisions.
4. Keep [D2 gates](phase-d2-nhl.md): three nonoverlapping periods, each ≥100 plays, ≥70% wins (80% goal), ≥2 points over break-even, positive units even after two points of price stress and final-period uncertainty checks. For prospective data use consecutive NHL seasons beginning 2026-27. No promotion from exploratory results. Sportsbook research is not Robinhood pricing.

## Confirmed starters: one observation, zero bets

No archived game had both time-stamped starter announcements and a verified pregame price in the supplied D2 data. The existing NHL snapshot plan does not include puck lines. Final starter flags are not announcement times. Do not assign a win percentage to this empty historical sample.

The [first manual record](phase-d2b-observations.json) was logged before [Boston at New York](https://api-web.nhle.com/v1/gamecenter/2026020591/boxscore) on December 22. [Boston announced Jeremy Swayman](https://www.nhl.com/bruins/news/need-to-know-bruins-at-islanders-x6211); [NHL.com announced Semyon Varlamov](https://www.nhl.com/news/nhl-status-report-news-and-notes-december-22-2026). Neither team played [the preceding day](https://api-web.nhle.com/v1/score/2026-12-21). Last ten through Dec 20: Varlamov +0.825 on 370 attempts (+0.223 per 100), Swayman −8.389 on 416 (−2.017 per 100).

**PASS**: [ESPN DraftKings](https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard?dates=20261222) showed NYI +1.5 at −270 versus BOS −1.5 at +220. The shorter side required 72.97%. This is an observed pregame display, not a provider update time, closing-price guarantee or fill. Ticket split unavailable. No Robinhood quote inferred.

This is a manually reviewed ledger, not a scraper or scheduled service. Verify the official matchup, starter wording, roster IDs, prior-day schedule, and both sides of the same event before entering a row. URLs may change; timestamps record observation, not original publication. Store the announcements first, then capture the quote and record the decision within five minutes before start. Never overwrite an entry. The CLI checks consistency, not truth of source text. It rejects duplicate IDs and a changed decision. Use the exported settle function only with an OFF result keyed by game, date and teams. Unknown actual starters leave change status null. This initial implementation pins one release and 2026 dates; add a separately pinned vintage before extending coverage. Never refresh previously recorded features.

## Exploratory replay: projections, not confirmed starters

Of 444 D2 regular-season rows through Dec 6, 12 failed market checks, 167 failed rest or price, 44 lacked both usable rotation forecasts and 34 more lacked adequate goalie data. All 970 NHL appearances in the overlapping cache through Dec 7 matched by game, date, player, team, opponent and venue. Only earlier dates inform a forecast. The Dec 21 model release postdates all these games, so even these prior-date estimates may reflect later model calibration.

Screen | W-L | Hit | Mean break-even | Units | Units at +2 points
---|---:|---:|---:|---:|---:
Eligible, no gap filter | 114-73 | 60.96% | 63.15% | −7.52 | −13.03
Positive GSAx advantage | 56-30 | 65.12% | 62.94% | +2.75 | +0.01
Common coverage | 107-67 | 61.49% | 63.23% | −5.89 | −11.04
Rule 9 on common coverage | 41-19 | 68.33% | 63.10% | +5.31 | +3.28
GSAx on common coverage | 54-27 | 66.67% | 63.16% | +4.23 | +1.61
Both select | 38-17 | 69.09% | 63.26% | +5.48 | +3.60
Rule 9 only | 3-2 | 60.00% | 61.42% | −0.17 | −0.32
GSAx only | 16-10 | 61.54% | 62.97% | −1.25 | −2.00

One unit risked per play. Common coverage requires usable projected save percentages for both teams. Overlap is descriptive, not a newly validated screen. GSAx did not outperform rule 9 on the shared pool. The 86-play screen's D2 lower bounds were 48.94% wins and −18.39% ROI. Neither the sample nor the uncertainty supports promotion.

## Reproduce offline

Use the [D2 archives](phase-d2-nhl.md), including [NHL goalie summaries](https://api.nhle.com/stats/rest/en/goalie/summary), and the [pinned goalie-game-gsax.csv](https://github.com/nightlydata-official/nhl-analytics-open-data/blob/8e703cc56bcd7fdc2c31c1110e625bbec69d2482/data/goalie-game-gsax.csv). Data credit: [Puck Nightly](https://pucknightly.com/data-license), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We filter, aggregate and normalize its model estimates, not official saves. Shootouts and empty nets are excluded. Raw archives are not redistributed.

    node --import tsx script/phase-d2b.mjs nhl_lines.csv goalies_20262027.json goalie-game-gsax.csv docs/phase-d2b-observations.json
    node --import tsx --test --test-force-exit script/phase-d2*.test.mjs

The CLI emits SHA-256 hashes in argument order. Original odds digest: d1ebedd2fed09cab8835a991baae1c7bd1d43be1360b6fb5b6704ea4bdbae963. NHL digest: d8d7ca17718c8ec154723873cf1ba31f8aef9991bebe69eb962f709ef73348de. The GSAx digest is enforced in code.
