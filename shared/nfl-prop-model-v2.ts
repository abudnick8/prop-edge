/**
 * NFL prop model v2 (Prop Rules Fix Plan, Phase 2). SHADOW ONLY: v1 still drives the board and End Zone.
 *
 * What changes from v1 (L5 mean vs the line, normal curve, shrink halfway to the book):
 * - The center is the season per-game rate, with the last 5 games blended in at a smaller weight (30%).
 *   A short current season borrows from the prior season at a reduced weight.
 * - The chance of clearing the line comes from the player's own game-by-game results (a smoothed
 *   empirical distribution), not a bell curve around the mean, so one 150-yard game no longer drags
 *   the projection up and lopsided yardage keeps its shape. Counts (receptions) are handled as counts.
 * - Results are scaled for the opponent's allowance to that position, game script (implied team total
 *   and spread) and, for passing, wind and cold when the data has them.
 * - Only games dated before kickoff are used (no lookahead).
 */

export const MODEL_V2_VERSION = "v2-shadow";
export const V2_L5_WEIGHT = 0.3;
export const V2_MIN_GAMES = 3;
export const V2_SHRINK = 0.5;
export const V2_EDGE_CAP = 15;
/** A game counts as "before kickoff" only if it started at least this long before. */
export const V2_LOOKAHEAD_GUARD_MS = 3 * 3600_000;

export type V2Market = "Pass Yds O/U" | "Rush Yds O/U" | "Rec Yds O/U" | "Receptions O/U" | "Anytime TD";
export interface V2Game { date: string; stats: Record<string, number> }
export interface V2Context {
  /** Spread for the player's team (negative = favored). */
  teamSpread?: number | null;
  total?: number | null;
  /** Opponent allowance to this position vs league average (1 = average). */
  oppFactor?: number | null;
  weather?: { roof?: string | null; windMph?: number | null; tempF?: number | null } | null;
}
export interface V2Input extends V2Context { market: string; line: number; overBookPct: number; kickoff: string; log: V2Game[] }
export interface V2Result {
  modelVersion: typeof MODEL_V2_VERSION;
  pickSide: "Over" | "Under";
  modelPct: number; bookPct: number; edge: number;
  rawOverPct: number; median: number; projection: number;
  games: number; seasonGames: number; factor: number;
  factors: { opp: number; script: number; weather: number };
}

export const V2_STAT: Record<V2Market, (st: Record<string, number>) => number | null> = {
  "Pass Yds O/U": st => st.passingYards ?? null,
  "Rush Yds O/U": st => st.rushingYards ?? null,
  "Rec Yds O/U": st => st.receivingYards ?? null,
  "Receptions O/U": st => st.receptions ?? null,
  "Anytime TD": st => (st.rushingTouchdowns ?? 0) + (st.receivingTouchdowns ?? 0),
};

// ─── Distribution math ─────────────────────────────────────────────────────

/** Standard normal CDF (Abramowitz-Stegun 26.2.17, error under 7.5e-8). */
export function phi(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const poly = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const p = 1 - Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI) * poly;
  return z >= 0 ? p : 1 - p;
}

export function weightedMedian(values: number[], weights?: number[]): number {
  if (!values.length) return NaN;
  const w = weights ?? values.map(() => 1);
  const idx = values.map((v, i) => [v, w[i]] as const).sort((a, b) => a[0] - b[0]);
  const total = idx.reduce((s, x) => s + x[1], 0);
  let acc = 0;
  for (let i = 0; i < idx.length; i++) {
    acc += idx[i][1];
    if (acc > total / 2 + 1e-12) return idx[i][0];
    if (Math.abs(acc - total / 2) <= 1e-12) return (idx[i][0] + idx[i + 1][0]) / 2;
  }
  return idx[idx.length - 1][0];
}
export function weightedMean(values: number[], weights?: number[]): number {
  const w = weights ?? values.map(() => 1);
  const t = w.reduce((s, x) => s + x, 0);
  return t ? values.reduce((s, v, i) => s + v * w[i], 0) / t : NaN;
}

/** Bandwidth for the smoothed empirical distribution (Silverman's rule with a per-market floor). */
export function bandwidth(values: number[], weights: number[], floor: number): number {
  const m = weightedMean(values, weights);
  const t = weights.reduce((s, x) => s + x, 0);
  const sd = Math.sqrt(values.reduce((s, v, i) => s + weights[i] * (v - m) ** 2, 0) / (t || 1));
  const sorted = [...values].sort((a, b) => a - b), q = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))];
  const iqr = (q(0.75) - q(0.25)) / 1.34;
  const spread = iqr > 0 ? Math.min(sd, iqr) : sd;
  return Math.max(floor, 0.9 * spread * Math.pow(Math.max(values.length, 1), -0.2));
}

/**
 * P(X > line) from a smoothed empirical distribution: each past game is a small normal bump of width h.
 * The shape follows the player's real results, so skew is kept. For counts, P(X >= ceil(line)) is
 * read at ceil(line) - 0.5 (continuity correction); a whole-number line on a count is a push, so the
 * half above it is used.
 */
export function empiricalExceed(values: number[], weights: number[], line: number, h: number, discrete = false): number {
  if (!values.length) return NaN;
  const cut = discrete ? (Number.isInteger(line) ? line + 0.5 : Math.ceil(line) - 0.5) : line;
  const t = weights.reduce((s, x) => s + x, 0);
  return values.reduce((s, v, i) => s + weights[i] * (1 - phi((cut - v) / h)), 0) / t;
}

const BW_FLOOR: Record<string, number> = { "Pass Yds O/U": 22, "Rush Yds O/U": 9, "Rec Yds O/U": 8, "Receptions O/U": 0.8 };

// ─── Inputs ────────────────────────────────────────────────────────────────

/** NFL season a date belongs to (January and February belong to the prior year's season). */
export function nflSeasonOf(iso: string | number): number {
  const d = new Date(iso);
  return d.getUTCMonth() < 6 ? d.getUTCFullYear() - 1 : d.getUTCFullYear();
}
/** Games dated before kickoff only (no lookahead), newest first. */
export function beforeKickoff(log: V2Game[], kickoff: string): V2Game[] {
  const k = Date.parse(kickoff);
  if (!Number.isFinite(k)) return [];
  return log.filter(g => { const t = Date.parse(g.date); return Number.isFinite(t) && t <= k - V2_LOOKAHEAD_GUARD_MS; })
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}

/**
 * Per-game weights: the current season shares 70% and the last 5 games another 30%. When the current
 * season has under 6 games, the prior season is added with a reduced share.
 */
export function v2Weights(games: V2Game[], kickoff: string): number[] {
  const season = nflSeasonOf(kickoff);
  const cur = games.map(g => nflSeasonOf(g.date) === season);
  const nS = cur.filter(Boolean).length;
  const l5 = new Set(games.slice(0, 5).map((_, i) => i));
  const prior = games.map((g, i) => !cur[i] && nflSeasonOf(g.date) === season - 1);
  const nP = prior.filter(Boolean).length;
  const priorShare = nS >= 6 || !nP ? 0 : 0.35 * (6 - nS) / 6;
  return games.map((_, i) => {
    let w = 0;
    if (cur[i]) w += (1 - V2_L5_WEIGHT) * (1 - priorShare) / Math.max(nS, 1);
    if (prior[i]) w += (1 - V2_L5_WEIGHT) * priorShare / nP + (nS ? 0 : (1 - V2_L5_WEIGHT) * (1 - priorShare) / nP);
    if (l5.has(i)) w += V2_L5_WEIGHT / Math.min(5, games.length);
    return w;
  });
}

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
/** Scale factors applied to the player's results. Each is damped and clamped. */
export function v2Factors(market: string, ctx: V2Context): { opp: number; script: number; weather: number } {
  const opp = ctx.oppFactor != null && Number.isFinite(ctx.oppFactor) && ctx.oppFactor > 0 ? clamp(Math.sqrt(ctx.oppFactor), 0.88, 1.12) : 1;
  let script = 1;
  const total = Number(ctx.total), spread = Number(ctx.teamSpread ?? 0);
  if (Number.isFinite(total) && total >= 30 && Number.isFinite(spread)) {
    const implied = total / 2 - spread / 2;
    const level = Math.pow(implied / 22, 0.25);
    // Trailing teams throw more; leading teams run more.
    const tilt = market === "Rush Yds O/U" ? 1 - 0.006 * spread : market === "Anytime TD" ? 1 : 1 + 0.004 * spread;
    script = clamp(level * tilt, 0.9, 1.1);
  }
  let weather = 1;
  const w = ctx.weather;
  const open = w && !/dome|closed/i.test(String(w.roof ?? ""));
  if (open && (market === "Pass Yds O/U" || market === "Rec Yds O/U" || market === "Receptions O/U")) {
    const wind = Number(w!.windMph), temp = Number(w!.tempF);
    let p = 1;
    if (Number.isFinite(wind)) p *= wind >= 20 ? 0.9 : wind >= 15 ? 0.95 : 1;
    if (Number.isFinite(temp)) p *= temp <= 20 ? 0.97 : 1;
    weather = market === "Pass Yds O/U" ? p : 1 - (1 - p) / 2;
  }
  return { opp, script, weather };
}

/** Same calibration and side selection as v1 (shrink toward the book, 15-85%, edge cap 15). */
export function v2Side(rawOverPct: number, overBookPct: number) {
  let over = clamp(overBookPct + V2_SHRINK * (clamp(rawOverPct, 1, 99) - overBookPct), 15, 85);
  over = clamp(over, overBookPct - V2_EDGE_CAP, overBookPct + V2_EDGE_CAP);
  const pickSide: "Over" | "Under" = over - overBookPct >= 0 ? "Over" : "Under";
  const modelPct = pickSide === "Over" ? over : 100 - over;
  const bookPct = pickSide === "Over" ? overBookPct : 100 - overBookPct;
  const r = (x: number) => Math.round(x * 10) / 10;
  return { pickSide, modelPct: r(modelPct), bookPct: r(bookPct), edge: r(modelPct - bookPct) };
}

/** v2 projection for one prop, or null when there are too few games before kickoff. */
export function projectV2(input: V2Input): V2Result | null {
  const stat = V2_STAT[input.market as V2Market];
  const line = Number(input.line), book = Number(input.overBookPct);
  if (!stat || !Number.isFinite(line) || !(book > 0 && book < 100)) return null;
  const games = beforeKickoff(input.log ?? [], input.kickoff).filter(g => stat(g.stats) != null && Number.isFinite(stat(g.stats)!));
  if (games.length < V2_MIN_GAMES) return null;
  const w = v2Weights(games, input.kickoff);
  const f = v2Factors(input.market, input);
  const factor = f.opp * f.script * f.weather;
  const vals = games.map(g => stat(g.stats)! * factor);
  const season = nflSeasonOf(input.kickoff);
  const seasonGames = games.filter(g => nflSeasonOf(g.date) === season).length;
  let raw: number;
  if (input.market === "Anytime TD") {
    // Poisson on the weighted per-game TD rate (blended toward the book by the shrink below).
    const lambda = Math.max(0, weightedMean(vals, w));
    raw = (1 - Math.exp(-lambda)) * 100;
  } else {
    const discrete = input.market === "Receptions O/U";
    const h = bandwidth(vals, w, (BW_FLOOR[input.market] ?? 5) * (discrete ? 1 : Math.max(0.6, factor)));
    raw = empiricalExceed(vals, w, line, h, discrete) * 100;
  }
  const side = v2Side(raw, book);
  const r = (x: number) => Math.round(x * 10) / 10;
  return {
    modelVersion: MODEL_V2_VERSION, ...side, rawOverPct: r(raw),
    median: r(weightedMedian(vals, w)), projection: r(weightedMean(vals, w)),
    games: games.length, seasonGames, factor: Math.round(factor * 1000) / 1000, factors: f,
  };
}

/** The extra fields saved on a new prop log entry (shadow only). */
export function v2LogFields(v2: V2Result | null) {
  return v2 ? { v2ModelVersion: MODEL_V2_VERSION, v2PickSide: v2.pickSide, v2ModelPct: v2.modelPct, v2Edge: v2.edge, v2Median: v2.median }
    : { v2ModelVersion: MODEL_V2_VERSION, v2PickSide: null, v2ModelPct: null, v2Edge: null, v2Median: null };
}

// ─── Replay aggregates and gates ───────────────────────────────────────────

export const BREAK_EVEN_110 = 52.4;
export const V2_PLAY_EDGE = 5;
export const EDGE_BUCKETS: Array<[number, number, string]> = [[0, 2.5, "0-2.5"], [2.5, 5, "2.5-5"], [5, 7.5, "5-7.5"], [7.5, 10, "7.5-10"], [10, Infinity, "10+"]];
export const LADDER_MIN = 20;

export interface ReplayItem {
  market: string; line: number; actual: number;
  v1Side: "Over" | "Under"; v1Edge: number; v1Result: "win" | "loss" | "push"; v1Price?: number | null;
  v2Side: "Over" | "Under" | null; v2Edge: number | null;
}
export interface RRec { w: number; l: number; p: number; n: number; pct: number | null; units: number }

const payout = (price: number | null | undefined) => price == null || !Number.isFinite(price) || Math.abs(price) < 100 ? 100 / 110 : price > 0 ? price / 100 : 100 / Math.abs(price);
export function gradeSide(side: "Over" | "Under", line: number, actual: number): "win" | "loss" | "push" {
  if (actual === line) return "push";
  return (side === "Over" ? actual > line : actual < line) ? "win" : "loss";
}
export function rrec(rows: Array<{ result: "win" | "loss" | "push"; price?: number | null }>): RRec {
  const w = rows.filter(r => r.result === "win").length, l = rows.filter(r => r.result === "loss").length, p = rows.length - w - l;
  const units = rows.reduce((s, r) => s + (r.result === "win" ? payout(r.price) : r.result === "loss" ? -1 : 0), 0);
  return { w, l, p, n: rows.length, pct: w + l ? Math.round((w / (w + l)) * 1000) / 10 : null, units: Math.round(units * 100) / 100 };
}
const bucketOf = (e: number) => EDGE_BUCKETS.find(([lo, hi]) => e >= lo && e < hi)?.[2] ?? "0-2.5";

/** Larger edges must hit more: win % rises across every bucket with LADDER_MIN+ decisions (at least 2 such buckets). */
export function edgeLadder(buckets: Array<{ bucket: string; rec: RRec }>) {
  const used = buckets.filter(b => b.rec.w + b.rec.l >= LADDER_MIN);
  const pass = used.length >= 2 && used.every((b, i) => i === 0 || (b.rec.pct ?? 0) > (used[i - 1].rec.pct ?? 0));
  return { pass, used: used.map(b => b.bucket), minDecisions: LADDER_MIN };
}

/**
 * Aggregates for the replay: v1 as logged vs v2 rebuilt at the same line. v2 "plays" are its picks
 * with edge 5+ (what it would publish). Units are at -110, or at the saved price when v2 takes the
 * same side as the logged pick and a price was saved.
 */
export function replaySummary(items: ReplayItem[]) {
  const v1Row = (x: ReplayItem) => ({ result: x.v1Result, price: x.v1Price });
  const v2Row = (x: ReplayItem) => ({ result: gradeSide(x.v2Side!, x.line, x.actual), price: x.v2Side === x.v1Side ? x.v1Price : null });
  const rebuilt = items.filter(x => x.v2Side != null && x.v2Edge != null);
  const plays = rebuilt.filter(x => x.v2Edge! >= V2_PLAY_EDGE);
  const keys = Array.from(new Set(items.flatMap(x => [`${x.market}|${x.v1Side}`, ...(x.v2Side ? [`${x.market}|${x.v2Side}`] : [])]))).sort();
  const byMarketSide = keys.map(key => {
    const [market, side] = key.split("|");
    return {
      key, market, side, label: `${market.replace(/\s*O\/U$/, "")} ${side}`,
      v1: rrec(items.filter(x => x.market === market && x.v1Side === side).map(v1Row)),
      v2: rrec(rebuilt.filter(x => x.market === market && x.v2Side === side).map(v2Row)),
      v2Plays: rrec(plays.filter(x => x.market === market && x.v2Side === side).map(v2Row)),
    };
  });
  const byEdge = EDGE_BUCKETS.map(([, , bucket]) => ({
    bucket,
    v1: rrec(items.filter(x => bucketOf(x.v1Edge) === bucket).map(v1Row)),
    v2: rrec(rebuilt.filter(x => bucketOf(x.v2Edge!) === bucket).map(v2Row)),
  }));
  const v2p = rrec(plays.map(v2Row));
  const overs = rrec(plays.filter(x => x.v2Side === "Over").map(v2Row));
  const unders = rrec(plays.filter(x => x.v2Side === "Under").map(v2Row));
  const ladder = edgeLadder(byEdge.map(b => ({ bucket: b.bucket, rec: b.v2 })));
  const beats = (r: RRec) => (r.pct ?? 0) > BREAK_EVEN_110;
  const gates = {
    overall: { pct: v2p.pct, pass: beats(v2p) },
    overs: { pct: overs.pct, pass: beats(overs) },
    unders: { pct: unders.pct, pass: beats(unders) },
    edgeLadder: ladder,
  };
  return {
    breakEven: BREAK_EVEN_110, playEdge: V2_PLAY_EDGE,
    counts: { graded: items.length, rebuilt: rebuilt.length, v2Plays: plays.length },
    v1: rrec(items.map(v1Row)), v2All: rrec(rebuilt.map(v2Row)), v2Plays: v2p,
    v2PlaysBySide: { Over: overs, Under: unders },
    v1BySide: { Over: rrec(items.filter(x => x.v1Side === "Over").map(v1Row)), Under: rrec(items.filter(x => x.v1Side === "Under").map(v1Row)) },
    byMarketSide, byEdge, gates,
    allGatesPass: gates.overall.pass && gates.overs.pass && gates.unders.pass && gates.edgeLadder.pass,
  };
}
