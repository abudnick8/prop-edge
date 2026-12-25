# Locked pick outcomes

Base: main at 27d59a2. A lock describes whether the selection can still change. It is not an outcome. Preserve the lock and display the result independently.

## Audit

- Best Bets and Brain share a daily board keyed by saved permanent ID. Best Bets already prints some grades, but switches locked to final. Brain Flow can replace the result with a score. Home previews exclude started selections.
- Game Scan has a separate research journal. Its public response supplies aggregate learning, not the outcome of the particular side. Scan IDs alone omit line and price. The existing journal grades priced non-props only.
- Daily MLB and weekly NFL locks, hitter and personal prop cards have separate result feeds. Matching just a player, week or team is not sufficient. A user-selected bracket simulation or access restriction is not a graded ticket.

## Approach

1. Use a common text badge for LOCKED plus WIN, LOSS, PUSH or VOID. Distinguish live, pending and unavailable grades. Scores and original ticket terms remain visible. Use the issued grade, never derive an official outcome from a scoreboard or current line.
2. Connect official cards and locked summaries to the existing saved result. Scope team and prop lookups by the original event, player or selection, market, side and line as applicable. Show only verified outcomes, never treat missing data as a loss.
3. Keep research visually and logically separate. Surface read-only evidence for an exact paper ticket or supported prop, without changing journal writes or settlement rules. Identify unsupported or unsaved research sides as ungraded.
4. Add regression checks for opposing sides, changed lines, ambiguous events, unavailable grades, live versus final and void/push. Rebuild the tracked client. Check mobile and desktop with public data and local fixtures, including any screenshot-specific view. Attach a public-only preview and open a review PR. No pick, price, ranking, history, grading or deployment changes.
