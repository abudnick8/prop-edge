import type { BestBet } from "@shared/best-bets-board";

// Presentation only: keep the locked board intact, including its ordering.
export function boardPreview(bets: BestBet[], now: number) {
  const active = bets.filter(b => b.tier === "Strong" && b.permanentId &&
    (!["NBA","NFL"].includes(b.sport) || !!b.reviewPR) &&
    b.status?.state === "recommended" && Date.parse(b.gameTime ?? "") > now);
  const changes = bets.filter(b => (b.status?.state === "switched" || b.status?.state === "not_recommended")
    && Date.parse(b.gameTime ?? "") > now);
  return { active, changes };
}
