import { VERIFIED_LABEL } from "../../../shared/strategy-evidence";

export type TierCard = {
  tier?: string;
  displayTier?: string;
  pregameVerified?: boolean;
  permanentId?: string;
  date?: string;
};

// The issued tier, not the pre-demotion rawTier or the latest action, is authoritative.
export function pickTier(card: TierCard) {
  switch (card.tier) {
    case "Lean": case "Strong": case "Tracking": return card.tier;
    case "Verified":
      return card.displayTier === VERIFIED_LABEL && card.pregameVerified !== false
        ? "Verified" : "Tracking";
    default: return null;
  }
}

export function savedTierFields(row: TierCard) {
  return {tier: row.tier, displayTier: row.displayTier, pregameVerified: row.pregameVerified};
}

// Log dates are Central game dates, identical to the immutable originals endpoint.
export function evidenceDay(card: TierCard) {
  return card.tier === "Verified" && !card.displayTier && card.pregameVerified !== false &&
    card.permanentId && card.date && /^\d{4}-\d{2}-\d{2}$/.test(card.date) ? card.date : null;
}

type Snapshot = {id: string; card?: TierCard};
export function withEvidence(card: TierCard, originals?: Snapshot[]): TierCard {
  if (!evidenceDay(card) || !Array.isArray(originals)) return card;
  const saved = originals.find(row => row?.id === card.permanentId)?.card;
  if (!saved || saved.tier !== card.tier) return card;
  return {...card, ...savedTierFields(saved)};
}
