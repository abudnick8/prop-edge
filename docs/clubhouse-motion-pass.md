# Clubhouse motion pass

Base: 3df1edd, the merged #154. This pass adds motion people can notice before clicking, without implying that a feed is updating or a pick has moved.

## Audit

The shell has an entrance line and a rare logo glow. The dashboard date and Today header, league tools, Fantasy and result headers are mostly still. The Brain map and live scores already have activity. Line Movement game prices and dashboard score cards lack the same change feedback. Previous card disclosures, chips and charts should remain intact.

## Design

1. Add a small custom sports mark: a ball follows a curved, stitched play path and settles back into place. Use a compact identity accent in the shell and selected page titles, not a loop per card. Keep the graphic decorative, noninteractive and separate from data labels. Keep mobile actions in their existing positions.
2. Bring short feedback to pick cards, score and line cards, results, league controls and Fantasy. Use user intent or a genuine change in a known reading, never a poll timestamp. Do not animate the initial value or a different game. Limit rapid repeats, and do not touch ranking, tiers, odds, picks, grading, feeds or polling.
3. Reuse the global motion preference. Pause, reduced motion and hidden tabs must leave a legible static design. No new timers, loaders, data sources or effects that transform a route container.

## Acceptance

Run focused and regression tests and rebuild the tracked client only. Test at 320, 375 and 1390 CSS pixels in Chrome against public data. Check idle progression, static fallback, preference sync, real interactions, stable geometry, preserved tier labels and overflow. Record a short public-only mobile demo. Open a review PR, with no merge or deployment.
