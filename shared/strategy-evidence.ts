/**
 * Pregame evidence check for the line-movement strategies.
 *
 * The seven strategies were selected on the legacy Action Network archive. Its
 * stored "closing" lines can include changes made after the game started, so
 * those records are not proof. A strategy is shown as Verified only after it
 * passes the same test it was selected with, using only games graded from lines
 * this app froze 5–10 minutes before the scheduled start.
 *
 * Display only: picks, tiers, sort order and saved pick records do not change.
 */

/** Same bar the archive selection uses (server/fade-public.ts). */
export const PREGAME_MIN_BETS = 60;

export const TRACKING_LABEL = "Tracking – not verified";
export const TRACKING_SHORT = "Tracking";
export const VERIFIED_LABEL = "Verified";

export const ARCHIVE_BANNER =
  "Archive record graded on closing lines that may include post-start numbers. " +
  "Each rule shows as Tracking – not verified until it passes the same test on lines frozen 5–10 minutes before start.";

export interface PregameEvidence {
  n: number;
  w: number;
  l: number;
  units: number;
  roi: number | null;
  h1Units: number;
  h2Units: number;
  /** Bets still needed to reach PREGAME_MIN_BETS. */
  needed: number;
  passed: boolean;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Same gate as the archive: n ≥ 60, positive net units, and positive units in
 * both chronological halves. Plays must be in date order.
 */
export function pregameGate(plays: Array<{ result: 1 | -1; units: number }>): PregameEvidence {
  const n = plays.length;
  const w = plays.filter(p => p.result === 1).length;
  const units = plays.reduce((a, p) => a + p.units, 0);
  const mid = Math.floor(n / 2);
  const h1 = plays.slice(0, mid).reduce((a, p) => a + p.units, 0);
  const h2 = plays.slice(mid).reduce((a, p) => a + p.units, 0);
  const passed = n >= PREGAME_MIN_BETS && units > 0 && h1 > 0 && h2 > 0;
  return {
    n, w, l: n - w,
    units: r2(units),
    roi: n ? Math.round((units / n) * 1000) / 10 : null,
    h1Units: r2(h1), h2Units: r2(h2),
    needed: Math.max(0, PREGAME_MIN_BETS - n),
    passed,
  };
}

export function isPregameVerified(s?: { pregame?: { passed?: boolean } | null } | null): boolean {
  return s?.pregame?.passed === true;
}

export function strategyStatusLabel(s?: { pregame?: { passed?: boolean } | null } | null): string {
  return isPregameVerified(s) ? VERIFIED_LABEL : TRACKING_LABEL;
}

/** Label for the top Best Bets tier given how many strategies passed. */
export function topTierLabel(passedCount: number, total: number): string {
  if (total > 0 && passedCount >= total) return VERIFIED_LABEL;
  if (passedCount > 0) return "Verified + Tracking";
  return TRACKING_LABEL;
}

/** Signed percentage with a real minus sign, e.g. "+7.2%" or "−3.2%". */
export function signedPct(x: number, digits = 1): string {
  const v = Number(x.toFixed(digits));
  if (v === 0) return `${(0).toFixed(digits)}%`;
  return `${v > 0 ? "+" : "\u2212"}${Math.abs(v).toFixed(digits)}%`;
}

export function pregameProgress(p?: PregameEvidence | null): string {
  if (!p || p.n === 0) return `Pregame: 0 of ${PREGAME_MIN_BETS} bets`;
  if (p.passed) return `Pregame: ${p.w}-${p.l} · ${signedPct(p.roi ?? 0)} ROI · passed`;
  return `Pregame: ${p.w}-${p.l} (${p.n} of ${PREGAME_MIN_BETS} bets${p.n >= PREGAME_MIN_BETS ? ", not passing" : ""})`;
}
