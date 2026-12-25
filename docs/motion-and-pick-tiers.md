# Motion and pick tiers

Base: eabd970, following the shared navigation and motion preference work in #153. This is a presentation-only change. Do not change which picks are shown, how they are selected, or what their odds, status or grades mean.

## Motion audit and approach

1. Continue beyond navigation. Add short feedback to opening pick details, expanding card summaries and using drawers. Keep click targets, scroll, fixed layers and focus stable. Let data remain legible throughout.
2. Bring measured chart and meter emphasis to selected data views, without inventing movement in values. Opt into feedback on filters and tools including Props Hub, Markets and analysis views. Do not animate all rows or replay an entrance on every refresh.
3. Use the existing shared motion state. Respect pause, device reduction and hidden documents, with static final states and no new timers, polling, dependencies or replayed network requests.

## Tier scope pending screenshot confirmation

Identify the exact section from the user image before editing labels. Trace the displayed pick to its source. Use only the tier issued for that pick, not a score guess, another product’s tier system, today’s status or a pre-demotion grade. Never auto-upgrade a pick or imply verification without the required evidence. Distinguish missing data from a real tier. Preserve action, history and tracking semantics.

## Verification and delivery

Check focused tier behavior after scope confirmation, client regressions and the production bundle. In Chrome, exercise real interactions at desktop and mobile widths, narrow-screen fit, pause and reduced motion. Confirm no pick generation or server changes. Prepare a review PR only, not a merge or deployment.
