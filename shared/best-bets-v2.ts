/**
 * Best Bets Today improvements (plan of Dec 20, 2026).
 *
 * Phase 1 (always on, display only):
 *   - Tier rule: a card is Strong (or Verified) only when its strategy passed the pregame check with
 *     at least 30 graded picks at 70% or better and positive units. Everything else shows as Tracking,
 *     sits below Lean and carries a 0.5u stake note. New cards only: saved originals keep their tier.
 *   - Break-even next to the expected hit rate on every card.
 *   - Per-source goal tracker (70% minimum, 80% goal, units).
 * Phase 2 (owner-only): new pull and switch rules, private Tracking for losing sources, Parlay Check
 *   shadow picks.
 * Phase 3 (BEST_BETS_V2=true, off by default): PASS gate, losing sources leave the public board,
 *   shadow auto-promotion and stake guidance.
 *
 * Pure functions only. Nothing here reads or writes a saved pick.
 */

export const STRONG_MIN_GRADED = 30;
export const STRONG_MIN_PCT = 70;
export const GOAL_PCT = 80;
/** A card is a BET only when its expected hit rate beats break-even by at least this many points. */
export const PASS_MARGIN = 2;
export const TRACKING_STAKE = 0.5;
export const HEAVY_PRICE = -400;
export const HEAVY_STAKE = 0.25;
export const MAX_UNITS_PER_GAME = 1;
export const SHADOW_DAYS = 14;
/** Price assumed when a spread or total card has no saved price (same as the grader). */
export const ASSUMED_PRICE = -110;

export function v2Enabled(env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {}): boolean {
  return /^(1|true|on|yes)$/i.test(String(env.BEST_BETS_V2 ?? "").trim());
}

/** "+114" / "-245" / -110 → integer American price, or null. */
export function americanOf(odds: unknown): number | null {
  if (odds == null || odds === "") return null;
  const n = Number(String(odds).replace(/[+\u2212]/g, m => (m === "\u2212" ? "-" : "")));
  return Number.isInteger(n) && Math.abs(n) >= 100 ? n : null;
}

/** Break-even win rate in percent for an American price (-245 → 71.0, +114 → 46.7). */
export function breakEvenPct(american: number): number {
  const p = american < 0 ? -american / (-american + 100) : 100 / (american + 100);
  return Math.round(p * 1000) / 10;
}

/** Units won or lost at 1u risk, same formula as the server grader (missing price counts as -110). */
export function unitsFor(odds: unknown, result: string): number {
  const price = americanOf(odds) ?? ASSUMED_PRICE;
  if (result === "won") return price < 0 ? 100 / Math.abs(price) : price / 100;
  if (result === "lost") return -1;
  return 0;
}

export interface Rec { w: number; l: number; p: number; pct: number | null; units: number }
export function recOf(rows: Array<{ odds?: unknown; result: string }>): Rec {
  const w = rows.filter(r => r.result === "won").length, l = rows.filter(r => r.result === "lost").length;
  const p = rows.filter(r => r.result === "push").length;
  const units = Math.round(rows.reduce((s, r) => s + unitsFor(r.odds, r.result), 0) * 100) / 100;
  return { w, l, p, pct: w + l ? Math.round((w / (w + l)) * 1000) / 10 : null, units };
}

// ─── Source categories ─────────────────────────────────────────────────────

export interface CategoryInput {
  source?: string; sport?: string; pick?: string; odds?: unknown; id?: string;
  grade?: { market?: string; kind?: string } | null;
}
export interface Category { key: string; label: string }

export const CATEGORY_LABEL: Record<string, string> = {
  "nfl-pow": "NFL Pick of the Week",
  "nfl-props": "NFL player props",
  "nhl-plus15-heavy": "NHL +1.5 strategy (shorter than -200)",
  "nhl-plus15": "NHL +1.5 strategy (-200 or longer)",
  "nhl-fav-ml": "NHL favorite ML strategy",
  "nba-strategy-ml": "NBA strategy MLs",
  "nba-strategy-total": "NBA strategy totals",
  "nba-strategy-spread": "NBA strategy spreads",
  "nfl-strategy-ml": "NFL strategy MLs (spread conversions)",
  "nfl-strategy-total": "NFL strategy totals",
  "nba-parlay-model": "NBA Parlay Check model",
  "mlb-parlay-model": "MLB Parlay Check model",
  "bts": "Beat the Streak",
  "daily-min": "Daily minimum fill",
};

/** Item 4: sources that leave the public board until they earn their way back. */
export const TRACKING_CATEGORIES = ["nhl-plus15-heavy", "nfl-strategy-ml", "nba-strategy-ml", "nba-strategy-total"] as const;

export function cardCategory(c: CategoryInput): Category {
  const sport = String(c.sport ?? "").toUpperCase();
  const market = c.grade?.market;
  const mk = (key: string): Category => ({ key, label: CATEGORY_LABEL[key] ?? key });
  switch (c.source) {
    case "NFL Pick of the Week": return mk("nfl-pow");
    case "NFL Prop": return mk("nfl-props");
    case "Beat the Streak": return mk("bts");
    case "Daily Minimum": return mk("daily-min");
    case "Parlay Check Model": return mk(`${sport.toLowerCase()}-parlay-model`);
    case "Verified Strategy": {
      if (sport === "NHL") {
        if (market === "spread") { const o = americanOf(c.odds); return mk(o != null && o < -200 ? "nhl-plus15-heavy" : "nhl-plus15"); }
        return mk("nhl-fav-ml");
      }
      if (sport === "NBA" || sport === "NFL") return mk(`${sport.toLowerCase()}-strategy-${market === "total" ? "total" : market === "spread" ? "spread" : "ml"}`);
      return mk(`${sport.toLowerCase()}-strategy-${market ?? "other"}`);
    }
    default: return { key: String(c.source ?? "other").toLowerCase().replace(/[^a-z0-9]+/g, "-"), label: String(c.source ?? "Other") };
  }
}

// ─── Tier rule (item 0 and item 7) ─────────────────────────────────────────

export interface PregameRecord { passed?: boolean; n?: number; w?: number; l?: number; units?: number }

/** Strong requires the strategy's pregame evidence: passed, ≥30 graded, ≥70%, positive units. */
export function strongEligible(pre: PregameRecord | null | undefined): boolean {
  if (!pre || pre.passed !== true) return false;
  const w = Number(pre.w ?? 0), l = Number(pre.l ?? 0);
  const n = Number(pre.n ?? w + l);
  return n >= STRONG_MIN_GRADED && w + l > 0 && (100 * w) / (w + l) >= STRONG_MIN_PCT && Number(pre.units ?? 0) > 0;
}

/** Item 7: a source below 70% after 30 graded picks cannot show as Strong. */
export function sourceBelowMinimum(rec: Rec | null | undefined): boolean {
  return !!rec && rec.w + rec.l >= STRONG_MIN_GRADED && (rec.pct ?? 0) < STRONG_MIN_PCT;
}

/** Item 4: a Tracking source returns once it has ≥30 graded picks at ≥70% with positive units. */
export function returnsFromTracking(rec: Rec | null | undefined): boolean {
  return !!rec && rec.w + rec.l >= STRONG_MIN_GRADED && (rec.pct ?? 0) >= STRONG_MIN_PCT && rec.units > 0;
}

// ─── Expected hit rate and break-even (item 3) ─────────────────────────────

export interface HitRate { pct: number; basis: string; n: number | null }
export interface PriceCheck {
  breakEven: number | null;
  /** Price used for the break-even. */
  price: number | null;
  assumedPrice: boolean;
  hit: number | null;
  hitBasis: string | null;
  margin: number | null;
  verdict: "BET" | "PASS" | null;
  text: string;
}

export function hitRateFor(c: CategoryInput & { edge?: { model?: number | null } | null },
  ctx: { byCategory?: Record<string, Rec>; archive?: { w: number; l: number } | null; pregame?: PregameRecord | null } = {}): HitRate | null {
  const model = c.edge?.model;
  if (c.source !== "Verified Strategy" && typeof model === "number" && model > 0 && model < 100) return { pct: Math.round(model * 10) / 10, basis: "model", n: null };
  const rec = ctx.byCategory?.[cardCategory(c).key];
  if (rec && rec.w + rec.l >= 20 && rec.pct != null) return { pct: rec.pct, basis: `${rec.w + rec.l} graded`, n: rec.w + rec.l };
  const pre = ctx.pregame;
  const pw = Number(pre?.w ?? 0), pl = Number(pre?.l ?? 0);
  if (pre && pw + pl >= 20) return { pct: Math.round((1000 * pw) / (pw + pl)) / 10, basis: `${pw + pl} pregame`, n: pw + pl };
  const a = ctx.archive;
  if (a && a.w + a.l >= 20) return { pct: Math.round((1000 * a.w) / (a.w + a.l)) / 10, basis: "archive", n: a.w + a.l };
  if (rec && rec.w + rec.l > 0 && rec.pct != null) return { pct: rec.pct, basis: `${rec.w + rec.l} graded`, n: rec.w + rec.l };
  return null;
}

const who = (basis: string | null) => basis === "model" ? "model" : "strategy";
const pctTxt = (n: number) => `${Math.round(n)}%`;

export function priceCheckFor(odds: unknown, market: string | undefined, hit: HitRate | null): PriceCheck {
  let price = americanOf(odds), assumed = false;
  if (price == null && (market === "spread" || market === "total")) { price = ASSUMED_PRICE; assumed = true; }
  const be = price == null ? null : breakEvenPct(price);
  const h = hit?.pct ?? null;
  const margin = be != null && h != null ? Math.round((h - be) * 10) / 10 : null;
  const verdict = margin == null ? null : margin >= PASS_MARGIN ? "BET" : "PASS";
  let text: string;
  if (be == null) text = h != null ? `Expected hit rate ${pctTxt(h)} (no saved price)` : "No saved price";
  else if (h == null) text = `Break-even ${be.toFixed(1)}%${assumed ? " at an assumed -110" : ""} · no hit rate yet`;
  else text = `Break-even ${be.toFixed(1)}%${assumed ? " (assumed -110)" : ""} · ${who(hit!.basis)} hits ${h.toFixed(1)}%${hit!.basis !== "model" ? ` (${hit!.basis})` : ""}`;
  return { breakEven: be, price, assumedPrice: assumed, hit: h, hitBasis: hit?.basis ?? null, margin, verdict, text };
}

/** "PASS: price too short (needs 69%, strategy hits 62%)" */
export function passText(pc: PriceCheck): string {
  return `PASS: price too short (needs ${pctTxt(pc.breakEven ?? 0)}, ${who(pc.hitBasis)} hits ${pctTxt(pc.hit ?? 0)})`;
}

// ─── Stakes (item 6 and the Tracking note) ─────────────────────────────────

export interface Stake { units: number; note: string | null }
export function stakeFor(c: { tier?: string; odds?: unknown; watchOnly?:boolean }, v2: boolean): Stake {
  if(c.watchOnly)return {units:0,note:"Watch only. No stake."};
  const price = americanOf(c.odds);
  if (v2 && price != null && price <= HEAVY_PRICE) return { units: HEAVY_STAKE, note: "Parlay leg or 0.25u" };
  if (c.tier === "Tracking") return { units: TRACKING_STAKE, note: "Tracking: 0.5u max" };
  return { units: 1, note: null };
}

/** Item 6: at most 1 unit across all cards on the same game. Scales stakes down evenly. */
export function capPerGame<T extends { matchup?: string; gameTime?: string | null; stakeUnits?: number; stakeNote?: string }>(cards: T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const c of cards) {
    if (!c.matchup) continue;
    const k = `${c.matchup}|${c.gameTime ?? ""}`;
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  const out = new Map<T, T>();
  for (const list of Array.from(groups.values())) {
    const total = list.reduce((s, c) => s + (c.stakeUnits ?? 1), 0);
    if (list.length < 2 || total <= MAX_UNITS_PER_GAME + 1e-9) continue;
    const f = MAX_UNITS_PER_GAME / total;
    for (const c of list) {
      const u = Math.floor((c.stakeUnits ?? 1) * f * 100) / 100;
      out.set(c, { ...c, stakeUnits: u, stakeNote: `Max 1u across this game: ${u}u here` });
    }
  }
  return cards.map(c => out.get(c) ?? c);
}

// ─── Pull and switch rules (item 2) ────────────────────────────────────────

export const PULL_TEXT = "If not bet yet: pass. If already bet: hold to grade, or sell/hedge if your book offers a cash-out";

export interface PullInput {
  /** Confirmed injury or lineup change (player ruled out, prop pulled, dropped from lineup). */
  injury?: string | null;
  /** Current price for the same side and line, if known. */
  currentPrice?: number | null;
  /** Expected hit rate for the card, in percent. */
  hitPct?: number | null;
  /** The model now prefers another bet on the same game and market. */
  flip?: { pick: string; marginPct: number | null } | null;
  /** The old rule's reason, for the record (e.g. ticket splits moved). */
  oldReason?: string | null;
}
export interface PullDecision { red: boolean; reason: string | null; switchTo: string | null; text: string }

export function pullDecision(x: PullInput): PullDecision {
  const red = (reason: string, switchTo: string | null = null): PullDecision => ({
    red: true, reason, switchTo,
    text: `Not recommended anymore: ${reason}. ${PULL_TEXT}.${switchTo ? ` Switching to ${switchTo}.` : ""}`,
  });
  if (x.injury) return red(x.injury);
  if (x.currentPrice != null && x.hitPct != null) {
    const be = breakEvenPct(x.currentPrice);
    if (be > x.hitPct) return red(`the price moved to ${x.currentPrice > 0 ? "+" : ""}${x.currentPrice}, past its ${x.hitPct.toFixed(1)}% hit rate (needs ${be.toFixed(1)}%)`);
  }
  if (x.flip && x.flip.marginPct != null && x.flip.marginPct >= PASS_MARGIN) return red("the model flipped sides with a clear margin", x.flip.pick);
  return {
    red: false, reason: null, switchTo: null,
    text: x.oldReason ? `Still recommended. ${x.oldReason[0].toUpperCase()}${x.oldReason.slice(1)} is not a reason to pull on its own.` : "Still recommended.",
  };
}

// ─── Shadow comparison (item 5) ────────────────────────────────────────────

export interface ShadowRow {
  key: string; date: string; sport: string; gameId: string; matchup: string; gameTime: string;
  market: "ml" | "spread" | "total"; side: string; line: number | null; price: number | null;
  modelPct: number; breakEven: number | null; margin: number | null;
  strategy: { pick: string; side: string; line: number | null; price: number | null; result?: string } | null;
  pick: string; capturedAt: string; result: "pending" | "won" | "lost" | "push" | "void"; detail?: string;
}
export interface ShadowSummary {
  sport: string; start: string | null; days: number; complete: boolean;
  shadow: Rec; strategy: Rec; paired: number; beats: boolean;
}
export function shadowSummary(rows: ShadowRow[], sport: string, today: string): ShadowSummary {
  const mine = rows.filter(r => r.sport === sport);
  const start = mine.map(r => r.date).sort()[0] ?? null;
  const days = start ? Math.floor((Date.parse(today + "T12:00:00Z") - Date.parse(start + "T12:00:00Z")) / 86_400_000) + 1 : 0;
  const graded = mine.filter(r => ["won", "lost", "push"].includes(r.result));
  const shadow = recOf(graded.map(r => ({ odds: r.price, result: r.result })));
  const paired = graded.filter(r => r.strategy && ["won", "lost", "push"].includes(r.strategy.result ?? ""));
  const strategy = recOf(paired.map(r => ({ odds: r.strategy!.price, result: r.strategy!.result! })));
  const complete = days >= SHADOW_DAYS;
  const beats = complete && shadow.w + shadow.l >= 10 && strategy.w + strategy.l >= 10 &&
    (shadow.pct ?? 0) > (strategy.pct ?? 0) && shadow.units > strategy.units;
  return { sport, start, days, complete, shadow, strategy, paired: paired.length, beats };
}
