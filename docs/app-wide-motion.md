# App-wide motion plan

Baseline: main at 39201bc. Keep the existing navy, cream and teal visual language. Make motion a quiet response to a choice, not an indication that a price changed or a game started.

## Audit

- App.tsx wraps the hash routes in a scrollable main area with a sticky top bar, desktop sidebar, fixed mobile tabs and overlays. Preserve the route tree and scroll containers. The mobile top bar already contains the logo, connection status, owner login, Ask and notifications.
- Sidebar.tsx owns active markers. The mobile marker has a centering transform. Keep the marker anchored and animate its appearance, not its position.
- Shared BetsTabs, UI buttons and Radix tabs cover only part of the interface. Dashboard quick links, BTS, EndZone, All Picks and Best Bets results use custom controls. Add named opt-ins at the interaction points rather than applying motion to every button or card.
- Brain, Best Bets and Live Scores already use a persisted pause setting. The connection ping, dashboard dots and BTS pulses are separate. Use the same preference for decorative motion throughout the shell.

## Implementation

1. Move preference observation into one app-level provider. Keep existing local shortcuts synchronized. Include a compact, accessible top-bar control, with a narrow-width layout for owner, Ask, status, notification and motion controls.
2. Briefly draw the active navigation accent and a route-entry light along the top of the new view. Only the path, not the query string, can retrigger it. Never animate the route container or add page remounts. Keep overlays, focus and sticky positioning intact.
3. Add small press, keyboard focus and hover responses to opted-in groups. Accent home shortcuts, daily picks, sport tools, filters, tabs and result lists without moving hit targets. Keep feedback readable and avoid persistent highlight loops on lists.
4. Respect reduced motion, paused mode and hidden tabs. Preserve the Brain signal effects and their data checks. No new requests, fake indicators, data changes, backend changes or dependencies.

## Verification

Run focused tests and the production client build. Exercise navigation, pause, device reduction and existing Brain controls in Chrome. Check desktop, 375px mobile and a 320px top bar, including active filters and route changes. Capture a short public-only demo if practical. Open a review PR; do not deploy or merge.
