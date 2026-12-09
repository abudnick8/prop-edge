/**
 * Frozen NHL opening-line move model (Clubhouse IQ NHL Opening-Line Tracking Plan, step N1).
 *
 * Status: "Tracking – not verified". Not a Best Bet, never linked to Best Bets, never changes a pick.
 * Pure functions only, no I/O.
 *
 * Rule: a ridge model (penalty 10, standardised inputs) fit once on the 2011–2023 discovery seasons
 * predicts how far the home team's no-vig win chance moves from the open to the close. A bet is
 * taken only when the predicted move is at least the discovery 90th percentile of |prediction|,
 * on the side the model expects the line to move toward.
 *
 * Every number below was exported from the research code (opening_line_backtester/rules.py f5 and
 * features.py) and replays all 1,883 research bets side for side. Changing any constant is a new
 * rule version with its own record from zero.
 */
import { americanOrNull, impliedProb, payout, type Grade } from "./lead-rules";

export const NHL_F5 = Object.freeze({
  id: "nhl_ml_f5_open",
  version: 1,
  features: Object.freeze(["mr", "elo", "homefav", "absopen", "h_blow_win", "a_blow_win", "h_blow_loss", "a_blow_loss",
    "h_upset", "a_upset", "h_hot", "a_hot", "h_cold", "a_cold", "dow0", "dow1", "dow2", "dow3", "dow4", "dow5", "dow6",
    "early", "playoff", "hb2b", "ab2b"] as const),
  mean: Object.freeze([-0.06290331244717011, 2.5323219372576355, 0.7049780380673499, 0.08140519152105379, 0.17636097431119394,
    0.17496339677891654, 0.16538000798615732, 0.17722614135498468, 0.021030214295221616, 0.020497803806734993,
    0.03700252894982031, 0.036337015839212033, 0.03647011846133369, 0.03640356715027286, 0.09729801677093039,
    0.1803540529748436, 0.09037668042060429, 0.18867296685744708, 0.10721416211899375, 0.22906961267136963,
    0.10701450818581126, 0.07021163316917343, 0.03041394915479835, 0.09936110741381605, 0.2097031811526687]),
  sd: Object.freeze([3.1962160727297024, 3.7433319175238577, 0.4560678090365932, 0.05775677187013739, 0.38113967097426604,
    0.379948435933003, 0.3715355266964797, 0.3818726766033648, 0.1434897718577913, 0.14170031802465335,
    0.1887742392504488, 0.1871335557224407, 0.18746303020255684, 0.18729837723374984, 0.2963730054645887,
    0.38449487285328116, 0.2867301998744718, 0.3912616343145148, 0.30939563058976766, 0.42024811569805215,
    0.30914197943673755, 0.2555118483085629, 0.17172915742500064, 0.29915620287604405, 0.4071102886205345]),
  coef: Object.freeze([0.7825111028759781, 0.05873347636662934, 0.3331094155207024, 0.2561974689896409, 0.11718567529864647,
    -0.05679802777348908, -0.1006180943686751, 0.06158438016239476, -0.11311355896010623, 0.05268907609829685,
    0.07950551249252728, -0.02276176328168616, -0.0841690377615026, 0.0911561055614763, -0.00684294891201829,
    -0.021476034511522718, -0.021496029087295226, -0.029726035259987488, 0.01604110234131438, 0.052930368763510184,
    0.002823212944544882, -0.041675690124917016, 0.11036222484180878, -0.5523462651070631, 0.7022955984872367]),
  intercept: -0.011308535715198385,
  /** Discovery 90th percentile of |predicted move|, in no-vig percentage points. */
  threshold: 1.586031187569161,
  // Feature settings (features.py, NHL)
  lagDays: 2, windowDays: 400, halfLifeDays: 45, priorSeasonWeight: 0.5, ratingLambda: 2, minGames: 5, minRows: 20,
  elo: Object.freeze({ K: 6, HFA: 50, reg: 0.3, mean: 1505 }),
  blowout: 3, upsetMaxProb: 0.35, formWindowDays: 30, earlyDays: 14, pClip: Object.freeze([0.02, 0.98] as const),
});

/** Team codes follow the research files. Utah keeps the Arizona franchise code, as in the backtest. */
const ESPN_CODES: Readonly<Record<string, string>> = Object.freeze({ LA: "LAK", NJ: "NJD", SJ: "SJS", TB: "TBL", UTA: "ARI" });
const NHL_API_CODES: Readonly<Record<string, string>> = Object.freeze({ UTA: "ARI" });
export const teamFromEspn = (c: string) => ESPN_CODES[c] ?? c;
export const teamFromNhlApi = (c: string) => NHL_API_CODES[c] ?? c;

/** No-vig home win probability from two American prices, or null. */
export function noVigHome(home: unknown, away: unknown): number | null {
  const h = americanOrNull(home), a = americanOrNull(away);
  if (h === null || a === null) return null;
  const ph = impliedProb(h), pa = impliedProb(a);
  return ph / (ph + pa);
}

// ── History and Elo ─────────────────────────────────────────────────────────

/** One completed game. `date` is the US Eastern game day; `season` is the starting year (2026 = 2026–27). */
export interface NhlHistGame {
  date: string; season: number; post: boolean; home: string; away: string; hs: number; as: number;
  /** Closing no-vig home win probability, or null when no close was recorded. */
  pc: number | null;
}
export interface EloSeed { asOf: string; ratings: Record<string, [number, number]> }

const dayNum = (ymd: string) => Math.round(Date.parse(ymd + "T00:00:00Z") / 86_400_000);
export function addDays(ymd: string, n: number): string {
  return new Date((dayNum(ymd) + n) * 86_400_000).toISOString().slice(0, 10);
}

function movMult(m: number, dw: number): number {
  return (0.6686 * Math.log(Math.max(Math.abs(m), 1)) + 0.8048) * 2.05 / (dw * 0.001 + 2.05);
}

/**
 * Elo win probability for the home team on day D, using the seed state and every game after the seed
 * date and on or before D minus the lag. A team whose last game was in an earlier season is regressed
 * 30% toward 1505, exactly as the backtest did.
 */
export function eloHomeProb(seed: EloSeed, hist: NhlHistGame[], D: string, season: number, home: string, away: string): number {
  const P = NHL_F5.elo;
  const R = new Map<string, number>(), last = new Map<string, number>();
  for (const [t, [r, s]] of Object.entries(seed.ratings)) { R.set(t, r); last.set(t, s); }
  const touch = (t: string, s: number) => {
    if (!R.has(t)) R.set(t, 1500);
    const ls = last.get(t);
    if (ls !== undefined && ls !== s) R.set(t, R.get(t)! * (1 - P.reg) + P.mean * P.reg);
    last.set(t, s);
  };
  const cut = addDays(D, -NHL_F5.lagDays);
  for (const g of hist) {
    if (g.date <= seed.asOf || g.date > cut) continue;
    touch(g.home, g.season); touch(g.away, g.season);
    const dif = R.get(g.home)! + P.HFA - R.get(g.away)!;
    const pe = 1 / (1 + 10 ** (-dif / 400));
    const m = g.hs - g.as;
    const res = m > 0 ? 1 : m < 0 ? 0 : 0.5;
    const mult = m !== 0 ? movMult(m, m > 0 ? dif : -dif) : 1;
    const d = P.K * mult * (res - pe);
    R.set(g.home, R.get(g.home)! + d); R.set(g.away, R.get(g.away)! - d);
  }
  const cur = (t: string) => {
    const r = R.get(t) ?? 1500, ls = last.get(t);
    return ls === undefined || ls === season ? r : r * (1 - P.reg) + P.mean * P.reg;
  };
  const diff = cur(home) + P.HFA - cur(away);
  return 1 / (1 + 10 ** (-diff / 400));
}

/** Solve A x = b (small dense system) by Gaussian elimination with partial pivoting. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      if (f !== 0) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/**
 * Market-rating home win probability: weighted ridge on prior closing moneylines (logit of the no-vig
 * home probability) over the 400 days before D minus the lag. Weight halves every 45 days and is halved
 * again for earlier seasons. Null when there are under 20 games or either team has under 5 games this
 * season in the window (the model then uses 0 for this input, as the backtest did).
 */
export function marketRatingHomeProb(hist: NhlHistGame[], D: string, season: number, home: string, away: string): number | null {
  const d0 = dayNum(D), hi = d0 - NHL_F5.lagDays, lo = hi - NHL_F5.windowDays;
  const rows = hist.filter(g => g.pc != null && Number.isFinite(g.pc) && dayNum(g.date) >= lo && dayNum(g.date) <= hi);
  if (rows.length < NHL_F5.minRows) return null;
  const teams = Array.from(new Set(rows.flatMap(g => [g.home, g.away]))).sort();
  const ti = new Map(teams.map((t, i) => [t, i])), T = teams.length;
  if (!ti.has(home) || !ti.has(away)) return null;
  const A = Array.from({ length: T + 1 }, () => new Array(T + 1).fill(0)), b = new Array(T + 1).fill(0);
  const cnt = new Array(T).fill(0);
  const [cl, ch] = NHL_F5.pClip;
  for (const g of rows) {
    const i = ti.get(g.home)!, j = ti.get(g.away)!;
    const w = 0.5 ** ((d0 - dayNum(g.date)) / NHL_F5.halfLifeDays) * (g.season === season ? 1 : NHL_F5.priorSeasonWeight);
    const p = Math.min(Math.max(g.pc!, cl), ch), y = Math.log(p / (1 - p));
    const x: Array<[number, number]> = [[i, 1], [j, -1], [T, 1]];
    for (const [a, va] of x) { b[a] += w * va * y; for (const [c, vc] of x) A[a][c] += w * va * vc; }
    if (g.season === season) { cnt[i]++; cnt[j]++; }
  }
  for (let k = 0; k < T; k++) A[k][k] += NHL_F5.ratingLambda;
  const i = ti.get(home)!, j = ti.get(away)!;
  if (cnt[i] < NHL_F5.minGames || cnt[j] < NHL_F5.minGames) return null;
  const beta = solve(A, b);
  if (!beta) return null;
  return 1 / (1 + Math.exp(-(beta[i] - beta[j] + beta[T])));
}

/** Last-game flags for one team: games on or before D minus the lag; zero when the last is over 30 days old. */
export function formFlags(hist: NhlHistGame[], D: string, team: string) {
  const cut = addDays(D, -NHL_F5.lagDays);
  const mine = hist.filter(g => (g.home === team || g.away === team) && g.date <= cut).sort((a, b) => a.date.localeCompare(b.date));
  const last = mine[mine.length - 1];
  const zero = { blow_win: 0, blow_loss: 0, upset: 0, hot: 0, cold: 0, recent: false };
  if (!last || dayNum(D) - dayNum(last.date) > NHL_F5.formWindowDays) return zero;
  const margin = (g: NhlHistGame) => (g.home === team ? g.hs - g.as : g.as - g.hs);
  const prob = (g: NhlHistGame) => (g.pc == null ? null : g.home === team ? g.pc : 1 - g.pc);
  const m = margin(last), p = prob(last);
  const prev = mine.slice(-5);
  return {
    blow_win: m >= NHL_F5.blowout ? 1 : 0,
    blow_loss: m <= -NHL_F5.blowout ? 1 : 0,
    upset: m > 0 && p != null && p <= NHL_F5.upsetMaxProb ? 1 : 0,
    hot: prev.length === 5 && prev.every(g => margin(g) > 0) ? 1 : 0,
    cold: prev.length === 5 && prev.every(g => margin(g) < 0) ? 1 : 0,
    recent: true,
  };
}

// ── Features, prediction and decision ───────────────────────────────────────

export interface NhlTarget {
  date: string; season: number; post: boolean; home: string; away: string;
  /** First game day of this season (regular season or playoffs) known at decision time. */
  seasonStart: string;
  /** Team plays a scheduled game the day before. */
  homeB2b: boolean; awayB2b: boolean;
}

export interface NhlFeatures {
  x: number[]; named: Record<string, number>;
  po: number; mrProb: number | null; eloProb: number;
}

/** The 25 model inputs for one game, given the no-vig home probability at capture (`po`). */
export function nhlFeatures(seed: EloSeed, hist: NhlHistGame[], t: NhlTarget, po: number): NhlFeatures {
  const mrProb = marketRatingHomeProb(hist, t.date, t.season, t.home, t.away);
  const eloProb = eloHomeProb(seed, hist, t.date, t.season, t.home, t.away);
  const fh = formFlags(hist, t.date, t.home), fa = formFlags(hist, t.date, t.away);
  const dow = (new Date(t.date + "T12:00:00Z").getUTCDay() + 6) % 7; // Monday = 0, as pandas
  const named: Record<string, number> = {
    mr: mrProb == null ? 0 : 100 * (mrProb - po), elo: 100 * (eloProb - po),
    homefav: po > 0.5 ? 1 : 0, absopen: Math.abs(po - 0.5),
    h_blow_win: fh.blow_win, a_blow_win: fa.blow_win, h_blow_loss: fh.blow_loss, a_blow_loss: fa.blow_loss,
    h_upset: fh.upset, a_upset: fa.upset, h_hot: fh.hot, a_hot: fa.hot, h_cold: fh.cold, a_cold: fa.cold,
    early: dayNum(t.date) - dayNum(t.seasonStart) < NHL_F5.earlyDays ? 1 : 0, playoff: t.post ? 1 : 0,
    // As in the backtest, a team with no game in the last 30 days (before the lag) gets every flag at 0.
    hb2b: fh.recent && t.homeB2b ? 1 : 0, ab2b: fa.recent && t.awayB2b ? 1 : 0,
  };
  for (let d = 0; d < 7; d++) named[`dow${d}`] = dow === d ? 1 : 0;
  return { x: NHL_F5.features.map(f => named[f]), named, po, mrProb, eloProb };
}

/** Predicted open-to-close move in home no-vig percentage points. */
export function nhlPredict(x: readonly number[]): number {
  let s = NHL_F5.intercept;
  for (let k = 0; k < NHL_F5.coef.length; k++) s += ((x[k] - NHL_F5.mean[k]) / NHL_F5.sd[k]) * NHL_F5.coef[k];
  return s;
}

export type NhlDecision =
  | { decision: "BET"; side: "home" | "away"; price: number; pred: number; po: number; features: NhlFeatures }
  | { decision: "NO_BET"; reason: string; pred: number; po: number; features: NhlFeatures }
  | { decision: "PASS"; reason: string };

/** Decide one game from the DraftKings home and away moneylines at capture. */
export function nhlDecide(seed: EloSeed, hist: NhlHistGame[], t: NhlTarget, homePrice: unknown, awayPrice: unknown): NhlDecision {
  const po = noVigHome(homePrice, awayPrice);
  if (po === null) return { decision: "PASS", reason: "no DraftKings moneyline" };
  const features = nhlFeatures(seed, hist, t, po);
  const pred = nhlPredict(features.x);
  const r = (n: number) => Math.round(n * 1000) / 1000;
  if (Math.abs(pred) < NHL_F5.threshold)
    return { decision: "NO_BET", reason: `predicted move ${r(Math.abs(pred)).toFixed(2)} points, under ${NHL_F5.threshold.toFixed(2)}`, pred, po, features };
  const side = pred > 0 ? "home" : "away";
  return { decision: "BET", side, price: (side === "home" ? americanOrNull(homePrice) : americanOrNull(awayPrice))!, pred, po, features };
}

// ── Grading ────────────────────────────────────────────────────────────────

/** Moneyline grade from the final score (overtime and shootout included in the NHL final). */
export function nhlGradeMoneyline(side: "home" | "away", hs: number, as: number, price: number): Grade {
  if (!Number.isInteger(hs) || !Number.isInteger(as) || hs === as) throw new Error("not a final NHL score");
  const won = side === "home" ? hs > as : as > hs;
  return won ? { outcome: "WIN", units: Math.round(payout(price) * 10000) / 10000 } : { outcome: "LOSS", units: -1 };
}

/** Closing-line value in no-vig points for the bet side: positive when the close moved toward the bet. */
export function nhlClv(side: "home" | "away", savedHomeProb: number, closeHomeProb: number): number {
  const v = (closeHomeProb - savedHomeProb) * 100 * (side === "home" ? 1 : -1);
  return Math.round(v * 1000) / 1000;
}
