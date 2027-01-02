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

/** True when the saved odds are a real price (missing or zero odds are graded at an assumed -110). */
export function hasSavedPrice(odds: unknown): boolean {
  if (odds == null || odds === "") return false;
  const n = Number(String(odds).replace("+", ""));
  return Number.isFinite(n) && Math.abs(n) >= 100;
}

export type StartBucket = "recommended" | "not_recommended" | "switched" | "no_status";
/** Board status the bet had at game start (the last pregame status saved on the log row). */
export function startBucket(e: { boardStatus?: string | null }): StartBucket {
  const s = e.boardStatus;
  return s === "recommended" || s === "not_recommended" || s === "switched" ? s : "no_status";
}

/**
 * Honest headline split of the graded log (display only, nothing is regraded):
 *  - headline: still recommended at game start AND a real saved price.
 *  - notRecommended / switched / noStatus: shown on their own lines, never in the headline.
 *  - noPrice: recommended at start but no saved price (graded at an assumed -110), not in the headline.
 *    noPriceCount counts every graded bet without a saved price, in any bucket.
 */
export function countedPick(e:{tier?:string;boardStatus?:string|null;odds?:unknown;entryAction?:string}){
  return (e.entryAction===undefined||e.entryAction==="recommended")&&
    e.tier!=="Tracking"&&startBucket(e)==="recommended"&&hasSavedPrice(e.odds);
}
export function headlineSplit<T extends TrackEntry & { boardStatus?: string | null }>(graded: T[], units: (odds: any, result: string) => number) {
  const by = (b: StartBucket) => graded.filter(e => startBucket(e) === b);
  const rec = by("recommended");
  return {
    headline: tierRecord(rec.filter(countedPick), units),
    trackingOnly: tierRecord(rec.filter(e=>e.tier==="Tracking"&&hasSavedPrice(e.odds)),units),
    notRecommended: tierRecord([...by("not_recommended"),
      ...rec.filter(e=>e.tier!=="Tracking"&&hasSavedPrice(e.odds)&&!countedPick(e))], units),
    switched: tierRecord(by("switched"), units),
    noStatus: tierRecord(by("no_status"), units),
    noPrice: tierRecord(rec.filter(e => !hasSavedPrice(e.odds)), units),
    noPriceCount: graded.filter(e => !hasSavedPrice(e.odds)).length,
    all: tierRecord(graded, units),
  };
}

export type HeadlineSplit = ReturnType<typeof headlineSplit>;
const wlp = (r: TierRec) => `${r.w}-${r.l}${r.p ? `-${r.p}` : ""}`;
const un = (r: TierRec) => `${r.units >= 0 ? "+" : ""}${r.units.toFixed(2)}u`;
const any = (r: TierRec) => r.w + r.l + r.p > 0;
/** Text for the headline and the separate lines under it (display only). Empty buckets are left out. */
export function splitLines(s: Omit<HeadlineSplit, "all"|"trackingOnly"> & { all?: TierRec;trackingOnly?:TierRec }): { headline: string; lines: string[] } {
  const lines: string[] = [];
  if(s.trackingOnly&&any(s.trackingOnly))lines.push(`Tracking only: ${wlp(s.trackingOnly)}, ${un(s.trackingOnly)}, not counted`);
  if (any(s.notRecommended)) lines.push(`Not recommended at entry or start: ${wlp(s.notRecommended)}, ${un(s.notRecommended)}, not counted`);
  if (any(s.switched)) lines.push(`Switched sides before start: ${wlp(s.switched)}, ${un(s.switched)}, not counted`);
  if (any(s.noStatus)) lines.push(`Start status not saved: ${wlp(s.noStatus)}, ${un(s.noStatus)}, not counted`);
  if (s.noPriceCount) lines.push(`No saved price: ${s.noPriceCount} graded, not counted`);
  return { headline: `Recommended at game start: ${wlp(s.headline)}, ${un(s.headline)}`, lines };
}

/** Units for one graded log row at its saved price; a missing price is graded at an assumed -110. */
export function logUnits(odds: any, result: string): number {
  const o = Number(String(odds ?? "-110").replace("+", ""));
  const price = Number.isFinite(o) && o !== 0 ? o : -110;
  if (result === "won") return price < 0 ? 100 / Math.abs(price) : price / 100;
  if (result === "lost") return -1;
  return 0;
}
