/**
 * NFL Prop Rules Fix Plan, Phase 1 (items 1, 4 and 5).
 *
 * Board rules for the NFL Prop cards on Best Bets. These apply to cards built now. Saved originals,
 * tiers, IDs, prices and grades are never changed (see shared/board-lock.ts and server/pick-evidence.ts).
 *
 * - Rank by price-aware expected value from the calibrated hit chance, not by raw edge.
 * - Edge over 10 points: PASS ("model too far from the market, likely missing info").
 * - A market and side reaches the board with 30+ graded at 55%+ and positive units on priced picks, or,
 *   while it has fewer than 30 priced picks, 100+ graded at 55%+ with positive units estimated at -110.
 *   Otherwise the defaults below decide: Receptions (both sides) and Rec Yds Under are
 *   eligible; everything else is Tracking (still logged, not on the board) until it clears the bar.
 * - Anytime TD longer than +300 never shows as a single bet (it can still be a Parlay Check leg).
 * - At most one prop per game, and no prop in a game that already has a team card.
 * - Records count each player, market and side once per game, at the first logged line. Every line
 *   move is still logged; later lines just don't add extra results.
 * - Rec Yds Over is held in Tracking until its recounted record is reviewed.
 */
import { americanOf, unitsFor } from "./best-bets-v2";

export const PROP_MODEL_VERSION = "v1-l5";
export const PROP_MIN_EDGE = 5;
export const PROP_MAX_EDGE = 10;
export const PROP_MIN_GRADED = 30;
export const PROP_MIN_PCT = 55;
export const TD_MAX_SINGLE_PRICE = 300;

export const PROP_EDGE_PASS = "model too far from the market, likely missing info";
export const PROP_TD_PASS = "Anytime TD longer than +300 is a parlay leg only, not a single bet";
export const PROP_TRACKING_PASS = "this market and side is in Tracking until it has 30+ graded picks at 55%+ and positive units (or 100+ at 55%+ before prices are logged)";

/** Held in Tracking whatever the record says. Its old 175-128 record counted line moves as separate results.
 *  Lifting a hold is a reviewed code change, not automatic. */
export const PROP_HELD_TRACKING: readonly string[] = ["Rec Yds O/U|Over","Anytime TD|Over","Anytime TD|Under"];
export const TD_HELD_PASS = "Anytime TD is in Tracking, not a recommended single";
export const PROP_HELD_PASS = "receiving-yard Overs are in Tracking while their record is recounted";

/** Market and side keys that may reach the board before they have priced records. */
export const PROP_DEFAULT_ELIGIBLE = ["Receptions O/U|Over", "Receptions O/U|Under", "Rec Yds O/U|Under"] as const;

export type PropSide = "Over" | "Under";
export const propSideKey = (market: unknown, side: unknown) => `${String(market ?? "")}|${String(side ?? "")}`;
export const propSideLabel = (key: string) => {
  const [m, s] = key.split("|");
  return `${m.replace(/\s*O\/U$/, "")} ${s}`;
};

export interface PropSideRec { key: string; market: string; side: string; label: string; w: number; l: number; p: number; pct: number | null; units: number | null; priced: number;
  /** Win-loss over every logged line (line moves included), for audit. */
  allLines?: { w: number; l: number } }

const WEEK_MS = 7 * 86400_000;
/** NFL week bucket that rolls over Tuesday 14:00 UTC, so a game keeps its bucket when it is flexed within the week. */
const nflWeekBucket = (gameTime: unknown) => {
  const t = Date.parse(String(gameTime ?? ""));
  return Number.isFinite(t) ? Math.floor((t - Date.UTC(2020, 0, 7, 14)) / WEEK_MS) : null;
};
/** One result per player, market and side per game. Null when a row can't be identified (it then counts on its own). */
export function propResultKey(p: any): string | null {
  const wk = nflWeekBucket(p?.gameTime);
  const player = String(p?.playerName ?? "").trim().toLowerCase();
  if (wk == null || !player) return null;
  return [player, String(p.team ?? "").toUpperCase(), propSideKey(p.market, p.pickSide), wk].join("|");
}
/** Rows that count toward a record: the first logged line (earliest loggedAt) per propResultKey.
 *  Read-only: the input array and its rows are never changed. */
export function firstLineRows<T>(rows: T[]): T[] {
  const at = (p: any) => { const t = Date.parse(String(p?.loggedAt ?? "")); return Number.isFinite(t) ? t : Infinity; };
  const first = new Map<string, T>();
  for (const p of rows) {
    const k = propResultKey(p);
    if (k == null) continue;
    const cur = first.get(k);
    if (!cur || at(p) < at(cur)) first.set(k, p);
  }
  return rows.filter(p => { const k = propResultKey(p); return k == null || first.get(k) === p; });
}

/** Record for a list of logged prop picks. Units count only entries with a logged price. */
export function propRec(list: Array<{ result?: string; priceAmerican?: unknown }>) {
  const w = list.filter(p => p.result === "win").length, l = list.filter(p => p.result === "loss").length;
  const pushes = list.filter(p => p.result === "push").length;
  const priced = list.filter(p => (p.result === "win" || p.result === "loss" || p.result === "push") && americanOf(p.priceAmerican) != null);
  const units = priced.length ? Math.round(priced.reduce((s, p) => s + unitsFor(p.priceAmerican, p.result === "win" ? "won" : p.result === "loss" ? "lost" : "push"), 0) * 100) / 100 : null;
  return { w, l, p: pushes, pct: w + l ? Math.round((w / (w + l)) * 1000) / 10 : null, units, priced: priced.length };
}

/** Graded log grouped by market and side. */
export function byMarketSide(graded: Array<{ market?: string; pickSide?: string; result?: string; priceAmerican?: unknown }>): PropSideRec[] {
  const m = new Map<string, any[]>();
  for (const p of graded) { const k = propSideKey(p.market, p.pickSide); m.set(k, [...(m.get(k) ?? []), p]); }
  return Array.from(m.entries()).map(([key, list]) => {
    const [market, side] = key.split("|");
    const all = propRec(list);
    return { key, market, side, label: propSideLabel(key), ...propRec(firstLineRows(list)), allLines: { w: all.w, l: all.l } };
  }).sort((a, b) => a.key.localeCompare(b.key));
}

/** A market and side has earned the board: 30+ graded, 55%+, positive units on 30+ priced picks. */
export function propSideEarned(rec: Pick<PropSideRec, "w" | "l" | "pct" | "units" | "priced"> | null | undefined): boolean {
  return !!rec && rec.w + rec.l >= PROP_MIN_GRADED && (rec.pct ?? 0) >= PROP_MIN_PCT && rec.priced >= PROP_MIN_GRADED && (rec.units ?? 0) > 0;
}
export const PROP_SAMPLE_MIN_GRADED = 100;
export const PROP_EST_WIN_UNITS = 0.909; // win at an assumed -110
/** Units estimated at an assumed -110 on every graded pick: win +0.909u, loss -1u, push 0. */
export function propEstUnits(rec: Pick<PropSideRec, "w" | "l"> | null | undefined): number | null {
  if (!rec || rec.w + rec.l === 0) return null;
  return Math.round((rec.w * PROP_EST_WIN_UNITS - rec.l) * 100) / 100;
}
/**
 * Large-sample path, used only while a market and side has fewer than 30 priced picks:
 * 100+ graded at 55%+ with positive units estimated at -110. At 30 priced picks the real-units rule takes over.
 */
export function propSideEarnedBySample(rec: Pick<PropSideRec, "w" | "l" | "pct" | "priced"> | null | undefined): boolean {
  if (!rec || rec.priced >= PROP_MIN_GRADED) return false;
  return rec.w + rec.l >= PROP_SAMPLE_MIN_GRADED && (rec.pct ?? 0) >= PROP_MIN_PCT && (propEstUnits(rec) ?? 0) > 0;
}
/** Units to show for a market and side: real when 30+ picks are priced, else estimated at -110. */
export function propShownUnits(rec: Pick<PropSideRec, "w" | "l" | "units" | "priced">): { units: number | null; estimated: boolean } {
  if (rec.priced >= PROP_MIN_GRADED) return { units: rec.units, estimated: false };
  const est = propEstUnits(rec);
  return est == null ? { units: rec.units, estimated: false } : { units: est, estimated: true };
}
/** A default-eligible market and side stays eligible unless its record proves it below the bar. */
export function propSideFailed(rec: Pick<PropSideRec, "w" | "l" | "pct" | "units" | "priced" | "allLines"> | null | undefined): boolean {
  // The recount must not put a losing default side back on the board through a small first-line sample.
  if (rec && rec.w + rec.l < PROP_MIN_GRADED && rec.allLines) {
    const n = rec.allLines.w + rec.allLines.l;
    return n >= PROP_MIN_GRADED && (rec.allLines.w / n) * 100 < PROP_MIN_PCT;
  }
  if (!rec || rec.w + rec.l < PROP_MIN_GRADED) return false;
  if ((rec.pct ?? 0) < PROP_MIN_PCT) return true;
  return rec.priced >= PROP_MIN_GRADED && (rec.units ?? 0) <= 0;
}

export function propSideEligible(key: string, sides: Record<string, PropSideRec> | PropSideRec[] | null | undefined, legacyTD=false): boolean {
  if (PROP_HELD_TRACKING.includes(key)&&!(legacyTD&&key.startsWith("Anytime TD|"))) return false;
  const map: Record<string, PropSideRec> = Array.isArray(sides) ? Object.fromEntries(sides.map(s => [s.key, s])) : sides ?? {};
  const rec = map[key];
  if ((PROP_DEFAULT_ELIGIBLE as readonly string[]).includes(key)) return !propSideFailed(rec);
  return propSideEarned(rec) || propSideEarnedBySample(rec);
}

/** Expected return per unit at the price, using the calibrated hit chance (model %, already shrunk toward the book).
 *  With no logged price, a standard -110 is assumed. */
export function propEV(r: { modelPct?: unknown; priceAmerican?: unknown }): number | null {
  const q = Number(r.modelPct) / 100;
  if (!(q > 0 && q < 1)) return null;
  const p = americanOf(r.priceAmerican) ?? -110;
  const dec = p > 0 ? 1 + p / 100 : 1 + 100 / Math.abs(p);
  return Math.round((q * dec - 1) * 1000) / 1000;
}

export interface PropVerdict { ok: boolean; reason?: string; key: string }
/** Row-level rules (edge, TD price, market and side). Game-level rules are applied by selectBoardProps. */
export function propRowVerdict(r: any, sides?: Record<string, PropSideRec> | PropSideRec[] | null, legacyTD=false): PropVerdict {
  const key = propSideKey(r.market, r.pickSide);
  const e = Number(r.edge ?? 0);
  if (e > PROP_MAX_EDGE) return { ok: false, reason: PROP_EDGE_PASS, key };
  if (!(e >= PROP_MIN_EDGE)) return { ok: false, reason: `edge fell to ${e.toFixed(1)}%, under 5%`, key };
  const price = americanOf(r.priceAmerican);
  if (r.market === "Anytime TD" && price != null && price > TD_MAX_SINGLE_PRICE) return { ok: false, reason: PROP_TD_PASS, key };
  if (r.market==="Anytime TD"&&!legacyTD) return { ok:false,reason:TD_HELD_PASS,key };
  if (r.market!=="Anytime TD"&&PROP_HELD_TRACKING.includes(key)) return { ok: false, reason: PROP_HELD_PASS, key };
  if (!propSideEligible(key, sides,legacyTD)) return { ok: false, reason: PROP_TRACKING_PASS, key };
  return { ok: true, key };
}

// ─── Same-game checks ──────────────────────────────────────────────────────

const NFL_ABBR: Record<string, string> = {
  ARI: "Arizona Cardinals", ATL: "Atlanta Falcons", BAL: "Baltimore Ravens", BUF: "Buffalo Bills", CAR: "Carolina Panthers",
  CHI: "Chicago Bears", CIN: "Cincinnati Bengals", CLE: "Cleveland Browns", DAL: "Dallas Cowboys", DEN: "Denver Broncos",
  DET: "Detroit Lions", GB: "Green Bay Packers", HOU: "Houston Texans", IND: "Indianapolis Colts", JAX: "Jacksonville Jaguars",
  JAC: "Jacksonville Jaguars", KC: "Kansas City Chiefs", LA: "Los Angeles Rams", LAR: "Los Angeles Rams", LAC: "Los Angeles Chargers",
  LV: "Las Vegas Raiders", MIA: "Miami Dolphins", MIN: "Minnesota Vikings", NE: "New England Patriots", NO: "New Orleans Saints",
  NYG: "New York Giants", NYJ: "New York Jets", PHI: "Philadelphia Eagles", PIT: "Pittsburgh Steelers", SEA: "Seattle Seahawks",
  SF: "San Francisco 49ers", TB: "Tampa Bay Buccaneers", TEN: "Tennessee Titans", WAS: "Washington Commanders", WSH: "Washington Commanders",
};
const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();
export const nflTeamName = (s: unknown) => norm(NFL_ABBR[String(s ?? "").trim().toUpperCase()] ?? s);
/** Teams in a card's game, as lower-case full names. */
export function cardTeams(c: { matchup?: string; grade?: any; team?: string; opponent?: string }): string[] {
  if (c.team || c.opponent) return [nflTeamName(c.team), nflTeamName(c.opponent)].filter(Boolean);
  const m = String(c.matchup ?? "");
  const parts = m.includes(" @ ") ? m.split(" @ ") : m.split(" vs ");
  return parts.map(nflTeamName).filter(Boolean);
}
const near = (a?: string | null, b?: string | null) => {
  const x = Date.parse(String(a ?? "")), y = Date.parse(String(b ?? ""));
  return !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x - y) <= 12 * 3600_000;
};
export function sameGame(a: { matchup?: string; gameTime?: string | null; team?: string; opponent?: string }, b: { matchup?: string; gameTime?: string | null; team?: string; opponent?: string }): boolean {
  const ta = cardTeams(a), tb = cardTeams(b);
  return ta.some(t => tb.includes(t)) && near(a.gameTime, b.gameTime);
}

/**
 * Picks the board props from the feed: row rules, then rank by expected value, one prop per game,
 * and none in a game that already has a team card. Returns the chosen rows plus why others were held back.
 */
export function selectBoardProps(rows: any[], opts: { sides?: Record<string, PropSideRec> | PropSideRec[] | null; teamCards?: Array<{ matchup?: string; gameTime?: string | null }>; max?: number } = {}) {
  const max = opts.max ?? 2;
  const held: Array<{ row: any; reason: string }> = [];
  const ranked = rows
    .filter(r => Number(r.edge ?? 0) >= PROP_MIN_EDGE)
    .map(r => ({ r, v: propRowVerdict(r, opts.sides), ev: propEV(r) ?? -1 }))
    .filter(x => { if (!x.v.ok) held.push({ row: x.r, reason: x.v.reason! }); return x.v.ok; })
    .sort((a, b) => b.ev - a.ev || Number(b.r.modelPct ?? 0) - Number(a.r.modelPct ?? 0));
  const chosen: any[] = [];
  for (const { r } of ranked) {
    if ((opts.teamCards ?? []).some(c => sameGame(c, r))) { held.push({ row: r, reason: "same game as another card on the board" }); continue; }
    if (chosen.some(c => sameGame(c, r))) { held.push({ row: r, reason: "one prop per game" }); continue; }
    if (chosen.length >= max) { held.push({ row: r, reason: "ranked below the top props" }); continue; }
    chosen.push(r);
  }
  return { chosen, held, ev: new Map(ranked.map(x => [x.r, x.ev])) };
}

// ─── Logging (item 1) ──────────────────────────────────────────────────────

export const PROP_LOG_NEW_FIELDS = ["priceAmerican", "lastNGames", "seasonAvg", "onDraftKings", "modelVersion"] as const;

/**
 * The log entry for a published prop. A new entry gets every field. An existing pending entry is
 * never rewritten: only new fields it is missing are filled in, so its original values stay as logged.
 * Returns null when nothing should change.
 */
/** `ctx.extra` (for example the v2 shadow fields) is added to NEW entries only, never to existing ones. */
export function propLogEntry(r: any, prev: any, ctx: { key: string; espnId?: string | null; seasonAvg?: number | null; now?: string; extra?: Record<string, unknown> | null }): any | null {
  const fresh = {
    priceAmerican: americanOf(r.priceAmerican),
    lastNGames: Array.isArray(r.lastNGames) ? r.lastNGames.map((n: unknown) => Number(n)).filter((n: number) => Number.isFinite(n)) : null,
    seasonAvg: ctx.seasonAvg == null || !Number.isFinite(Number(ctx.seasonAvg)) ? null : Math.round(Number(ctx.seasonAvg) * 10) / 10,
    onDraftKings: typeof r.onDraftKings === "boolean" ? r.onDraftKings : null,
    modelVersion: PROP_MODEL_VERSION,
  };
  if (prev) {
    if (prev.result !== "pending") return null;
    const missing = PROP_LOG_NEW_FIELDS.filter(f => !Object.hasOwn(prev, f));
    const fillId = prev.espnId == null && ctx.espnId != null;
    if (!missing.length && !fillId) return null;
    const out = { ...prev };
    for (const f of missing) out[f] = fresh[f];
    if (fillId) out.espnId = ctx.espnId;
    return out;
  }
  return {
    key: ctx.key, playerName: r.playerName, team: r.team, opponent: r.opponent, market: r.market, line: r.line,
    pickSide: r.pickSide, modelPct: r.modelPct, bookPct: r.bookPct, edge: r.edge, confidence: r.confidence,
    tier: Number(r.edge) > 10 ? "Unverified" : r.confidence === "Strong" ? "Strong" : "Lean",
    gameTime: r.gameTime, espnId: ctx.espnId ?? null,
    loggedAt: ctx.now ?? new Date().toISOString(), result: "pending", actual: null,
    ...fresh,
    ...(ctx.extra ?? {}),
  };
}

/** Units for a graded prop when its price was logged; undefined when unpriced (so nothing is added). */
export function propUnits(p: { result?: string; priceAmerican?: unknown }): number | undefined {
  if (americanOf(p.priceAmerican) == null) return undefined;
  if (p.result !== "win" && p.result !== "loss" && p.result !== "push") return undefined;
  return Math.round(unitsFor(p.priceAmerican, p.result === "win" ? "won" : p.result === "loss" ? "lost" : "push") * 100) / 100;
}

/** Season per-game average for a market from a dated game log (current NFL season only), else null. */
export function seasonAverage(log: Array<{ date: string; stats: Record<string, number> }> | undefined, stat: (st: Record<string, number>) => number | null, nowMs = Date.now()): number | null {
  if (!log?.length) return null;
  const d = new Date(nowMs), yr = d.getUTCMonth() < 6 ? d.getUTCFullYear() - 1 : d.getUTCFullYear();
  const start = Date.UTC(yr, 8, 1);
  const vals = log.filter(g => Date.parse(g.date) >= start).map(g => stat(g.stats)).filter((v): v is number => v != null && Number.isFinite(v));
  return vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null;
}

/** Reasons that use the plan's pull wording on a held card (see statusText in shared/board-lock.ts). */
export const PROP_RULE_REASONS: ReadonlySet<string> = new Set([PROP_EDGE_PASS, PROP_TD_PASS, PROP_TRACKING_PASS, PROP_HELD_PASS,TD_HELD_PASS]);
