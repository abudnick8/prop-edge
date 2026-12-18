// Best Bets track record by tier.
//
// Two views of the same graded log:
//  - byTier (original tier, "rawTier"): what the auto-demotion check measures, so a
//    demoted tier can still recover on its own results.
//  - shownByTier (tier shown on the board): what the Track Record table displays, so a
//    card that appeared under Strong is counted in the Strong row once it is graded.
export interface TierRec { w: number; l: number; p: number; pct: number | null; units: number }
export interface TierWindows { d7: TierRec; d30: TierRec; season: TierRec }
export interface TrackEntry { tier: string; rawTier?: string; result: string; date: string; odds?: string | number | null }

export function tierRecord(list: TrackEntry[], units: (odds: any, result: string) => number): TierRec {
  const w = list.filter(e => e.result === "won").length, l = list.filter(e => e.result === "lost").length;
  const u = Math.round(list.reduce((s, e) => s + units(e.odds, e.result), 0) * 100) / 100;
  return { w, l, p: list.filter(e => e.result === "push").length, pct: w + l ? Math.round((w / (w + l)) * 100) : null, units: u };
}

export function buildTierRecords(
  graded: TrackEntry[], tiers: string[], nowMs: number, units: (odds: any, result: string) => number,
) {
  const within = (e: TrackEntry, days: number) => nowMs - new Date(`${e.date}T12:00:00-06:00`).getTime() <= days * 86400_000;
  const windows = (list: TrackEntry[]): TierWindows => ({
    d7: tierRecord(list.filter(e => within(e, 7)), units),
    d30: tierRecord(list.filter(e => within(e, 30)), units),
    season: tierRecord(list, units),
  });
  const byTier: Record<string, TierWindows> = {};
  const shownByTier: Record<string, TierWindows> = {};
  const shownFromOtherTier: Record<string, number> = {};
  for (const t of tiers) {
    byTier[t] = windows(graded.filter(e => (e.rawTier ?? e.tier) === t));
    const shown = graded.filter(e => e.tier === t);
    shownByTier[t] = windows(shown);
    shownFromOtherTier[t] = shown.filter(e => (e.rawTier ?? e.tier) !== t).length;
  }
  return { byTier, shownByTier, shownFromOtherTier, within };
}
