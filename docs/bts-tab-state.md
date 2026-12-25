# Beat the Streak: tab state and record accuracy

Base: main at 9b12ac0. The previous motion change only swapped the title icon. On December 25 CT, the public picks feed returned the 8 AM release notice, the history feed returned October 7 as its last graded day and the streak feed returned a goal of 57. The UI called that day yesterday, asserted a no-game schedule before release, showed a denominator of 56 and printed unavailable Moneyball records as zero. History eagerly mounted over 27,000 DOM elements including the rest of the page.

## Scope

- Separate pre-release, confirmed no-game, empty, available, loading, stale and failed responses. Keep the normal public reads and scoring untouched. Show accurate dates and records only on the relevant tab and retain access to saved picks. Avoid fabricated picks, record totals or live signals.
- Use the same streak goal for description, counter and fill. Distinguish a connected idle feed from a live game and clean up pending reconnects on exit. Check analytics, history, team and related MLB Lab views.
- Bound initial history rendering and leave all days accessible. Check narrow titles and controls with a local owner layout fixture, never a real owner action.

## Verification

Run focused and regression tests, rebuild the tracked Vite client and verify phone and desktop interactions, including pre-release, simulated errors, populated records, history browsing and no-game responses. Review the public app read-only. Open a review PR, with no merge, deployment, feed, scoring or storage changes.
