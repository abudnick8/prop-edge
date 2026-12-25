# Brain motion plan

Start from main at 3a891f9. Keep the existing navy, cream and teal interface, with a single light-trace motif linking the Brain and the game boards. Motion is decorative, not a second data source.

1. Add a shared Motion control reachable on the affected screens. Persist pause locally, respect system reduced motion on first paint and on changes, and stop repeating effects in background tabs. Keep labels and keyboard focus visible even with animation off.
2. Illuminate the Brain map's existing paths only for regions with readings. Give hover, focus and tap a visible response without automatically changing the selected region.
3. Add an interactive breakdown in Flow / Game scan. Size each segment from the filtered decisions, link it to the existing filters, and keep the raw counts accessible. Use brief entrance and content-change feedback, never synthetic updates.
4. Extend the visual language to Best Bets and Live Scores. Tie highlights to actual score or board changes and suppress activity indicators when underlying data is missing or stale. Keep all pricing, publishing, polling and grading logic intact.
5. Verify the interaction rules with focused tests. Rebuild the tracked client, check mobile and desktop in Chrome, and exercise keyboard focus, persisted pause, reduced motion, empty states and layout stability. Submit a review PR only.

## Guardrails

- No new network requests, timers for fake activity, server behavior, picks, or runtime dependencies.
- Use CSS transforms, opacity and small SVG strokes. Avoid page-wide transitions, moving tap targets, autoplay navigation, sound, and continuously animated card lists.
- Existing content and decisions remain usable without motion. Background accents carry no information that is missing from static text.
