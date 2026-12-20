# NFL and NBA pick quality

The owner can compare the saved board against a separate pregame experiment under **Line Movement > Research > Moneyline Trial > Pick quality**. Select NFL or NBA. The rule version is `pick-quality-v1`. An observed signal, a qualifying paper bet and a confirmed transaction are three different things.

## What changes, and what does not

- **Saved picks:** The original ID, line, odds, date, grade and tier history remain the record of what was issued. If the current line changes, do not apply its projection to the old line. A missing day is not reconstructed from closing odds.
- **Advice:** The default selector and log stay separate from the experiment. The response and client label unreviewed NFL and NBA signals as tracking or leans, not Strong. An active unreviewed signal is not permission to open another ticket. Unverified changes say PASS for new entries and HOLD for existing tickets.
- **Research:** The strict builder has no minimum daily count, forced parlay leg or automatic minus-spread conversion. An existing team signal does not supply a probability for a different market. The experiment can return zero qualifying bets. It does not place, sell or edit a ticket.
- **Access:** The owner-only GET at `/api/owner/moneyline/pick-quality?sport=nfl` or `?sport=nba` returns a private, non-cacheable comparison for the last 90 Central game dates. The response includes separate `history` and `study` samples, the latest 20 game checks, reasons and input coverage. It is not a public picks feed.
- **Controls:** Existing PostgreSQL trial configuration applies. Without a database, or with `ML_TRIAL_ENABLED=false`, the private report is unavailable. Do not set any activation flags for this study. No new paid odds or split request, account, key, or increase to an existing quota is required.

## Pregame records and matching

1. Reuse the existing board refresh and budgeted price snapshots. Keep the board archive separate from `ml_trial_events`. Record private `quality-watch` changes, including removal and reappearance. The watcher refreshes unchanged near-start evidence at most once per five minutes. A restart cannot turn a removed watch into a current price.
2. Reconcile league, ordered teams, Central game date and provider-specific IDs. An alias is not an ID. Require a verified start, check venue and neutral-site information, and use the earliest supported start. Reject ambiguous games, crossed sides, reused provider IDs and start ranges over 15 minutes. A drift join cannot rely on an earlier decision as its second provider. An unverified prop label may reserve exposure without proving home court.
3. Preserve the existing moneyline decision record. For each early or late window, insert at most one new study frame per league, game day and matchup. Keep links to the source decision, provider event, prices, forecasts, roster evidence, timestamps and reason. Both observation and storage must precede the cutoff. The new checks do not rewrite previously recorded decisions.
4. Early observations use the existing 30 to 245 minute window. Closing prices use the existing 5 to 10 minute snapshot window. A verified earlier kickoff can shorten the time remaining but cannot extend the cutoff. A missed window is not filled with an old quote. The late observation is never silently replaced with an early one.
5. Join only a matching completed ESPN event to the separate `pick_quality_finals` table. For player grades require the expected team and exact athlete ID in that event's final box score. Missing or ambiguous results stay pending. Inserts use a unique frame key and ignore conflicts. No update to the original record is needed.

### Repeat split readings

Leave `AN_PREGAME_CAPTURE_AUTHORIZED` unchanged. Without the existing explicit permission, the new watcher omits the total split, ticket shares, split source and spread context. This does not disable the original pick archive or the other studies. See the [Action Network terms](https://www.actionnetwork.com/terms) and the existing pregame capture policy.

When permitted, the totals comparison pairs the first named, priced NBA total at least 30 minutes before start with a final observation of the same game, provider, side and line. The initial money share must exceed the ticket share by at least 20 percentage points. Compare holding the pick in the new-entry set against skipping it when the gap falls below 20. Both use the first price. Report pairs with advancing provider clocks separately. This is not an execution price, an opposite-side bet or a cash-out.

## Rules frozen for the experiment

- **Exposure:** Skip a game with conflicting positions on the same team market, total or player market. Deduplicate repeated ideas. Split one unit equally across remaining qualifiers before looking at results. A pending selection keeps its share. Compare against the same selections without the cap, not against another model.
- **Price:** Match event, player, market, side and line. Require both sides, valid American odds, plausible combined implied probabilities and three distinct eligible retail books. Require receipt within 10 minutes and a provider update within 30 minutes, no later than receipt. Neither a fetch time nor an end-of-game price substitutes for a provider clock.
- **Direction:** Start with the retail favorite after removing the book margin. The best-price book and the remaining books must agree with that side. Do not force a side when tied. Non-moneyline markets require a half-point line in this protocol. Estimated return is win probability times decimal payout, less one. Require at least 2%, including the conservative scenario. The price limit uses that same threshold.
- **NFL:** Use prior completed weeks only. Combine season and last-five attempts, carries or targets at 65/35 and corresponding efficiency at 70/30. Require at least six distinct games and, for passing, five with 15 or more attempts. Check ESPN depth and injuries, Sleeper status, PPR points and yards allowed by position, pressure and explosive rates, pace, kickoff weather, personnel and game script. Run the projection again omitting each prior game in turn. A price decision that depends on one game fails. Without a trustworthy quote clock a timely posted line may support a forecast diagnostic, not a stake.
- **NBA:** Require a pregame confirmed active five for both teams, identifiable rosters and ten completed prior boxes. Normalize possessions for overtime. Use pace, offense versus opponent defense, absent rotation minutes, starter changes, rest and neutral court. Evaluate margin and total separately. The component coefficients are hypotheses, not validated effects. Do not infer confirmation from a final lineup.
- **Exit and replacement:** HOLD unless the owner verifies the current net return including stake and it exceeds expected remaining payout by more than 0.02 units per unit staked. Verification ends after 60 seconds or sooner when the quote expires, the game starts, or the ticket, decision or amount changes. The exit log is for an already completed sale only. A reviewed SWITCH must identify one current alternative, its market, book, price and limit. Never hold both positions. An ordinary model flip is not an offer.

The game study uses the existing team and news comparison as its NFL moneyline control. An NBA moneyline, an NBA total and each NFL player market have separate forecasts. A signal under study does not turn into a public BET.

## Interpreting the numbers

The saved-picks replay matches the permanent ID and terms, then checks pregame timestamps, status and price. Final advice filters the same tickets at their original prices. It does not claim the first price was still available. The price-only check is arithmetic on saved forecasts. A single original cannot establish a three-book pregame panel. Keep that result unavailable rather than reporting a 0% return.

The prospective report compares each window separately. It includes candidate coverage, missing evidence, pass reasons, pending results, actual risk, net units, ROI, worst end-of-day drawdown, returns at five odds points worse, a day-grouped approximate lower 95% return bound and probability calibration. Compare Brier score and log loss only on the same observations. Lower scores are better. Positive improvement means the model beat its comparator. A later independent close requires fresh Pinnacle and Circa prices on the same terms after the decision and before the cutoff. Do not add overlapping study rows together.

**Promotion is manual.** The review registry is empty. The existing public switch cannot approve a model by itself. Require a separate review per moneyline league, strategy and version: 300 or more distinct settled bets, at least 70% wins, a later non-overlapping confirmation period, reviewed coverage and calibration, positive ROI and lower return bound, positive returns at worse prices, an advantage over price-matched alternatives, positive independent closing value and improved paired Brier and log loss. The 80% goal is not a guarantee. The moneyline review cannot authorize a prop, spread or total.

## Reproducing checks without live writes

Run from the repository root with Node 20 and installed dependencies. Use an isolated local PostgreSQL database, never the application database. The integration cases require `TEST_DATABASE_URL`. Keep all exports outside the checkout.

~~~sh
node --import tsx --test --test-concurrency=1 server/pick-quality.test.ts server/pick-study.test.ts server/ml-promotion.test.ts server/board-lock.test.ts
node --import tsx --test --test-concurrency=1 $(rg --files -g '*.test.ts' | sort)
NODE_OPTIONS=--max-old-space-size=4096 npm run build
node --check dist/index.cjs
~~~

The production start command reads the checked-in server and client under `dist`. Rebuild both after source edits. Check `npm run check` against the base revision separately from runtime tests.

~~~sh
node --import tsx script/pick-quality-replay.ts "$SNAPSHOT" "$FIRST_DAY" "$LAST_DAY" all
node --import tsx script/pick-pricing-replay.ts "$TICKS"
python script/pick-component-inputs.py "$ARCHIVE" | node --import tsx script/pick-components.ts "$SCHEDULE" "$PROPS" "$SNAPSHOT"
~~~

- **Board input:** JSON object with `originals`, `log` and optional `props` arrays, not nested response envelopes. Use original observations with cards, the matching pregame log including statuses and grades, and optionally pregame prop rows with outcomes. Dates are inclusive `YYYY-MM-DD` Central game days. The last argument can also be `nfl` or `nba`.
- **Price input:** Existing compact [OpticOdds historical](https://developer.opticodds.com/reference/get_fixtures-odds-historical) exports. Fixture arrays `sample.json`, `todo.json` and `todo_nfl.json` use `lg,id,away,home,start,hs,as`. Each `hist_*.json` contains fixtures with `id,odds`; each stream uses `b,m,n,e` for sportsbook, market, outcome and ticks. Ticks are [Unix seconds, American price, points, suspended]. The offline test observes the last state at 30 minutes before start and an independent reference at five minutes. No simulated receipt times.
- **Component input:** Python with pandas and pyarrow. Use [nflverse weekly stats](https://nflreadr.nflverse.com/reference/load_player_stats.html) as `stats_player_week_YYYY.csv` for 2024 to 2026, [NBA player boxes](https://github.com/llimllib/nba_data/blob/main/docs/DATA_DICTIONARY.md) as `players_YYYY.parquet` and [injury bulletins](https://github.com/sportsdataverse/sportsdataverse-data/releases/tag/nba_stats_injury_report) as `injury_report_YYYY.parquet` for seasons ending in 2025 and 2026. Optional `nba_archive.csv` comes from the [BetMGM closing-price archive](https://www.kaggle.com/datasets/caseydurfee/mgm-grand-nba-betting-data). The optional TypeScript arguments are the [nflverse schedule](https://nflreadr.nflverse.com/articles/dictionary_schedules.html) and saved props JSON files with `rows` or `props`. These checks isolate usage or absence effects. They cannot establish what was tradable before kickoff.

The offline tools read local files and print summaries only. Do not commit raw provider data, trial exports, private results or owner identifiers.
