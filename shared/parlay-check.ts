/**
 * All-sports Parlay Check math (Clubhouse IQ All-Sports Parlay Check plan).
 *
 * Information only. Nothing here creates picks or touches Best Bets.
 *
 * - Prices in any format (American, decimal, prediction-market contract price) become one break-even chance,
 *   after Kalshi or Polymarket fees when the venue charges them.
 * - Each leg gets a chance from closing lines and real results (see the model functions below).
 * - Legs from the same game are never treated as independent.
 * - Verdict: expected return per $1. BET above the band, PASS below minus the band, CLOSE in between.
 *   The band is 5%, plus 1 point per leg after 4, plus 2 points when any leg has thin data.
 */

export type Sport = "nfl" | "nba" | "mlb" | "nhl";
export const SPORTS: Sport[] = ["nfl", "nba", "mlb", "nhl"];
export const SPORT_LABEL: Record<Sport, string> = { nfl: "NFL", nba: "NBA", mlb: "MLB", nhl: "NHL" };

export type LegKind = "ml" | "spread" | "total" | "prop";
export const LEG_LABEL: Record<LegKind, string> = { ml: "Moneyline", spread: "Spread", total: "Total", prop: "Player prop" };
export function spreadLabel(s: Sport): string { return s === "mlb" ? "Run line" : s === "nhl" ? "Puck line" : "Spread"; }

export type LegStatus = "validated" | "market" | "off";
export type StatusMap = Record<Sport, Record<Exclude<LegKind, "prop">, LegStatus>>;

export const MIN_LEGS = 1;
export const MAX_LEGS = 10;
export const BASE_BAND = 0.05;
export const BAND_PER_LEG_AFTER_4 = 0.01;
export const THIN_BAND = 0.02;
/** Fewer supporting games than this marks a single leg as thin data. */
export const THIN_GAMES = 200;
/** Fewer matching games than this marks a same-game estimate as thin data. */
export const THIN_JOINT_GAMES = 150;

// ─── Prices ────────────────────────────────────────────────────────────────

export type PriceFormat = "american" | "decimal" | "contract";
export type PriceParse =
  | { ok: true; format: PriceFormat; prob: number; decimal: number; american: number; contract: number }
  | { ok: false; error: string; ambiguous?: boolean };

export function probFromAmerican(a: number): number {
  return a < 0 ? -a / (-a + 100) : 100 / (a + 100);
}
export function decimalFromAmerican(a: number): number {
  return a > 0 ? 1 + a / 100 : 1 + 100 / Math.abs(a);
}
/** American price for a chance p (rounded to whole numbers, as books quote). */
export function americanFromProb(p: number): number {
  if (!(p > 0 && p < 1)) throw new Error("chance must be between 0 and 1");
  return p >= 0.5 ? -Math.round((100 * p) / (1 - p)) : Math.round((100 * (1 - p)) / p);
}
export function americanFromDecimal(d: number): number {
  if (!(d > 1)) throw new Error("decimal price must be above 1");
  return d >= 2 ? Math.round(100 * (d - 1)) : -Math.round(100 / (d - 1));
}

function done(format: PriceFormat, prob: number): PriceParse {
  if (!(prob > 0 && prob < 1)) return { ok: false, error: "That price is outside the range a bet can have." };
  return { ok: true, format, prob, decimal: 1 / prob, american: americanFromProb(prob), contract: prob };
}

/**
 * Reads a price typed by the user. Auto mode understands -150, +130, 2.30, 0.45, .45, 45c and 45¢.
 * A bare whole number from 2 to 99 is ambiguous (45 could be 45 cents or a decimal typo), so it asks.
 */
export function parsePrice(text: string, format: "auto" | PriceFormat = "auto"): PriceParse {
  const t = String(text ?? "").trim().toLowerCase().replace(/\s+/g, "").replace(/¢$/, "c");
  if (!t) return { ok: false, error: "Type a price." };
  const cents = /^(\d{1,2}(?:\.\d+)?)c$/.exec(t);
  if (cents) {
    if (format !== "auto" && format !== "contract") return { ok: false, error: "A price in cents is a contract price." };
    return done("contract", Number(cents[1]) / 100);
  }
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(t)) return { ok: false, error: "That does not look like a price." };
  const n = Number(t);
  const signed = /^[+-]/.test(t);
  const hasPoint = t.includes(".");
  if (format === "american") {
    if (Math.abs(n) < 100) return { ok: false, error: "American prices are -100 or lower, or +100 or higher." };
    return done("american", probFromAmerican(n));
  }
  if (format === "decimal") {
    if (!(n > 1)) return { ok: false, error: "Decimal prices are above 1.00 (2.30 means $2.30 back per $1)." };
    return done("decimal", 1 / n);
  }
  if (format === "contract") {
    if (n > 0 && n < 1) return done("contract", n);
    if (n >= 1 && n < 100) return done("contract", n / 100);
    return { ok: false, error: "Contract prices are between 0.01 and 0.99 (or 1c to 99c)." };
  }
  // auto
  if (signed || (!hasPoint && Math.abs(n) >= 100)) {
    if (Math.abs(n) < 100) return { ok: false, error: "American prices are -100 or lower, or +100 or higher." };
    return done("american", probFromAmerican(n));
  }
  if (n > 0 && n < 1) return done("contract", n);
  if (hasPoint && n > 1 && n < 100) return done("decimal", 1 / n);
  if (!hasPoint && n >= 2 && n < 100) {
    return { ok: false, ambiguous: true, error: `Is ${t} a contract price (${t} cents), a decimal price, or American odds? Pick the format.` };
  }
  return { ok: false, error: "That does not look like a price." };
}

export function fmtAmerican(a: number | null | undefined): string {
  return a == null ? "-" : a > 0 ? `+${a}` : String(a);
}
export function fmtPrice(prob: number, format: PriceFormat): string {
  if (!(prob > 0 && prob < 1)) return "-";
  if (format === "american") return fmtAmerican(americanFromProb(prob));
  if (format === "decimal") return (1 / prob).toFixed(2);
  return prob.toFixed(prob < 0.1 ? 3 : 2);
}

// ─── Fees ──────────────────────────────────────────────────────────────────

export type Venue = "sportsbook" | "kalshi" | "polymarket" | "polymarket_us";
export const VENUE_LABEL: Record<Venue, string> = {
  sportsbook: "Sportsbook", kalshi: "Kalshi", polymarket: "Polymarket", polymarket_us: "Polymarket US",
};
/** Kalshi general taker rate (fee schedule effective July 7, 2026). */
export const KALSHI_TAKER = 0.07;
/** Kalshi combos charge makers 50% of the taker fee; most single markets charge makers nothing. */
export const KALSHI_COMBO_MAKER = 0.035;
/** Polymarket sports and combos taker rate; makers pay nothing. */
export const POLYMARKET_SPORTS = 0.05;
/** Polymarket US default (lowest-volume tier); editable in the card because tiers change. */
export const POLYMARKET_US_DEFAULT = 0.11;

const ceilCents = (x: number) => Math.ceil(x * 100 - 1e-9) / 100;
const roundCents = (x: number) => Math.round(x * 100) / 100;

/** Kalshi fee in dollars for one order: round up(rate x C x P x (1 - P)) to the next cent. */
export function kalshiFee(price: number, contracts: number, opts: { maker?: boolean; combo?: boolean } = {}): number {
  const rate = opts.maker ? (opts.combo ? KALSHI_COMBO_MAKER : 0) : KALSHI_TAKER;
  if (rate === 0) return 0;
  return ceilCents(rate * contracts * price * (1 - price));
}
/** Polymarket fee in dollars: C x rate x p x (1 - p). Makers pay nothing. */
export function polymarketFee(price: number, shares: number, opts: { maker?: boolean; rate?: number } = {}): number {
  if (opts.maker) return 0;
  return roundCents(shares * (opts.rate ?? POLYMARKET_SPORTS) * price * (1 - price));
}

export interface PriceSetup {
  venue: Venue;
  contracts?: number;
  maker?: boolean;
  combo?: boolean;
  polymarketUsRate?: number;
}

export interface BreakEven {
  /** Implied chance of the price before fees. */
  priceProb: number;
  /** Fee per contract in dollars (0 for sportsbooks). */
  feePerContract: number;
  /** Fee for the whole order in dollars. */
  feeTotal: number;
  /** Chance needed to break even after fees. */
  breakEven: number;
  /** Total return per $1 staked after fees. */
  decimal: number;
}

export function breakEvenFor(priceProb: number, s: PriceSetup): BreakEven {
  const C = Math.max(1, Math.floor(s.contracts ?? 100));
  let feeTotal = 0;
  if (s.venue === "kalshi") feeTotal = kalshiFee(priceProb, C, { maker: s.maker, combo: s.combo });
  else if (s.venue === "polymarket") feeTotal = polymarketFee(priceProb, C, { maker: s.maker });
  else if (s.venue === "polymarket_us") feeTotal = polymarketFee(priceProb, C, { maker: s.maker, rate: s.polymarketUsRate ?? POLYMARKET_US_DEFAULT });
  const feePerContract = feeTotal / C;
  const q = Math.min(0.9999, priceProb + feePerContract);
  return { priceProb, feePerContract, feeTotal, breakEven: q, decimal: 1 / q };
}

// ─── Verdict ───────────────────────────────────────────────────────────────

export type Verdict = "BET" | "CLOSE" | "PASS";

export function bandFor(legs: number, anyThin: boolean): number {
  return BASE_BAND + BAND_PER_LEG_AFTER_4 * Math.max(0, legs - 4) + (anyThin ? THIN_BAND : 0);
}

export interface VerdictResult {
  verdict: Verdict; expectedReturn: number; band: number; expectedPer100: number;
  /** Chance minus break-even, in cents per $1 contract. */
  centsVsFair: number; blockedBet: string | null; sentence: string;
}

/**
 * chance: estimated chance the ticket wins. breakEven: chance needed after fees.
 * blockers: reasons BET is not allowed (unvalidated leg types, props, unmeasured correlation).
 */
export function verdictFor(chance: number, be: number, legs: number, anyThin: boolean, blockers: string[] = []): VerdictResult {
  const ev = chance / be - 1;
  const band = bandFor(legs, anyThin);
  const pct = (x: number) => `${(Math.round(x * 1000) / 10).toFixed(1)}%`;
  const cents = Math.round((chance - be) * 1000) / 10;
  let verdict: Verdict, sentence: string, blockedBet: string | null = null;
  if (ev > band) {
    if (blockers.length) {
      verdict = "CLOSE"; blockedBet = blockers[0];
      sentence = `The price looks ${pct(ev)} better than fair, but ${blockers[0]}, so this check stops at CLOSE.`;
    } else {
      verdict = "BET";
      sentence = `Expected return is ${pct(ev)} per $1, above the ${pct(band)} cushion, so this price should make money over time.`;
    }
  } else if (ev < -band) {
    verdict = "PASS";
    sentence = `Expected return is ${pct(ev)} per $1, so this price loses money over time even if the ticket hits sometimes.`;
  } else {
    verdict = "CLOSE";
    sentence = `Expected return is ${pct(ev)} per $1, inside the ${pct(band)} cushion, so there is little or no edge.`;
  }
  return { verdict, expectedReturn: ev, band, expectedPer100: Math.round(ev * 10000) / 100, centsVsFair: cents, blockedBet, sentence };
}

// ─── History rows and games ───────────────────────────────────────────────

/** [date, season, post, home, away, hs, as, mlHome, mlAway, spreadHome, spreadHomeOdds, spreadAwayOdds, total, overOdds, underOdds] */
export type HistRow = [string, number, number, string, string, number, number,
  number | null, number | null, number | null, number | null, number | null, number | null, number | null, number | null];

export interface Market {
  mlHome?: number | null; mlAway?: number | null;
  spreadHome?: number | null; spreadHomeOdds?: number | null; spreadAwayOdds?: number | null;
  total?: number | null; overOdds?: number | null; underOdds?: number | null;
}

export interface Game extends Market {
  date: string; season: number; post: boolean; home: string; away: string; hs: number; as: number;
  /** No-vig home win chance from the moneylines, or null. */
  pHome: number | null;
}

export function isAmerican(o: unknown): o is number {
  return typeof o === "number" && Number.isFinite(o) && Math.abs(o) >= 100;
}
/** No-vig chance of side A from two American prices, or null. */
export function noVig(a: number | null | undefined, b: number | null | undefined): number | null {
  if (!isAmerican(a) || !isAmerican(b)) return null;
  const pa = probFromAmerican(a), pb = probFromAmerican(b);
  const s = pa + pb;
  if (!(s > 0.98 && s < 1.2)) return null;
  return pa / s;
}

export function gameFromRow(r: HistRow): Game {
  const [date, season, post, home, away, hs, as, mlHome, mlAway, spreadHome, spreadHomeOdds, spreadAwayOdds, total, overOdds, underOdds] = r;
  return {
    date, season, post: !!post, home, away, hs, as, mlHome, mlAway, spreadHome, spreadHomeOdds, spreadAwayOdds,
    total, overOdds, underOdds, pHome: noVig(mlHome, mlAway),
  };
}

// ─── Legs ──────────────────────────────────────────────────────────────────

export type Side = "home" | "away" | "over" | "under" | "yes" | "no";

export interface Leg {
  sport: Sport;
  /** Same value for legs in the same game (event id or date+teams). */
  gameKey: string;
  kind: LegKind;
  side: Side;
  /** Spread for the chosen team (e.g. -6.5), or total line. */
  line?: number | null;
  market: Market;
  /** Player prop: chance from the market (no-vig or Kalshi midpoint). */
  propChance?: number | null;
  propLabel?: string;
  /** Optional price for just this leg (any format). */
  priceText?: string;
  priceFormat?: "auto" | PriceFormat;
  label?: string;
}

export type Outcome = "win" | "push" | "loss";

/** Grades a game-line leg against a final score. */
export function gradeLeg(kind: Exclude<LegKind, "prop">, side: Side, line: number | null | undefined, hs: number, as: number): Outcome {
  if (kind === "ml") {
    const m = side === "home" ? hs - as : as - hs;
    return m > 0 ? "win" : m < 0 ? "loss" : "push";
  }
  if (kind === "spread") {
    const m = (side === "home" ? hs - as : as - hs) + Number(line);
    return m > 0 ? "win" : m < 0 ? "loss" : "push";
  }
  const d = hs + as - Number(line);
  const v = side === "over" ? d : -d;
  return v > 0 ? "win" : v < 0 ? "loss" : "push";
}

// ─── Models ────────────────────────────────────────────────────────────────

/** One team's view of a game: closing spread for the team, no-vig win chance, home flag, margin, total. */
interface TeamView { s: number | null; p: number | null; home: number; margin: number; T: number | null; total: number; date: string }

function teamViews(games: Game[]): TeamView[] {
  const out: TeamView[] = [];
  for (const g of games) {
    const tot = g.hs + g.as;
    out.push({ s: g.spreadHome ?? null, p: g.pHome, home: 1, margin: g.hs - g.as, T: g.total ?? null, total: tot, date: g.date });
    out.push({ s: g.spreadHome == null ? null : -g.spreadHome, p: g.pHome == null ? null : 1 - g.pHome, home: 0, margin: g.as - g.hs, T: g.total ?? null, total: tot, date: g.date });
  }
  return out;
}

export interface LegEstimate {
  /** Chance to win. */
  win: number;
  /** Chance of a push (leg removed from the parlay). */
  push: number;
  /** Chance to win given no push. This is what parlay math uses. */
  chance: number;
  /** Games behind the estimate. */
  games: number;
  thin: boolean;
  method: string;
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/** Logistic fit of y on features (with intercept). Newton's method, deterministic. */
export function fitLogistic(xs: number[][], ys: number[]): number[] {
  const k = xs[0]?.length ?? 0;
  let w = new Array(k + 1).fill(0);
  for (let it = 0; it < 60; it++) {
    const g = new Array(k + 1).fill(0);
    const H = Array.from({ length: k + 1 }, () => new Array(k + 1).fill(0));
    for (let i = 0; i < xs.length; i++) {
      const x = [1, ...xs[i]];
      const p = sigmoid(x.reduce((a, v, j) => a + v * w[j], 0));
      const r = ys[i] - p, q = p * (1 - p);
      for (let a = 0; a <= k; a++) { g[a] += r * x[a]; for (let b = 0; b <= k; b++) H[a][b] += q * x[a] * x[b]; }
    }
    for (let a = 0; a <= k; a++) H[a][a] += 1e-6;
    const d = solve(H, g);
    if (!d) break;
    w = w.map((v, j) => v + d[j]);
    if (d.reduce((a, v) => a + Math.abs(v), 0) < 1e-10) break;
  }
  return w;
}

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
      for (let j = c; j <= n; j++) M[r][j] -= f * M[c][j];
    }
  }
  return M.map((r, i) => r[n] / M[i][i]);
}

/** Sport-specific settings for the leg models. */
export const MODEL_SETTINGS: Record<Sport, {
  spread: "neighbors" | "residual" | "logistic"; total: "neighbors" | "residual";
  spreadWindow: number; totalWindow: number; jointSpread: number; jointTotal: number; jointProb: number;
  maxScore: number;
}> = {
  nfl: { spread: "neighbors", total: "residual", spreadWindow: 1.5, totalWindow: 0, jointSpread: 2, jointTotal: 3.5, jointProb: 0.06, maxScore: 70 },
  nba: { spread: "residual", total: "residual", spreadWindow: 0, totalWindow: 0, jointSpread: 2.5, jointTotal: 7, jointProb: 0.06, maxScore: 175 },
  mlb: { spread: "logistic", total: "neighbors", spreadWindow: 0, totalWindow: 0.5, jointSpread: 0, jointTotal: 0.5, jointProb: 0.05, maxScore: 30 },
  nhl: { spread: "logistic", total: "neighbors", spreadWindow: 0, totalWindow: 0.5, jointSpread: 0, jointTotal: 0.5, jointProb: 0.05, maxScore: 12 },
};

export class SportModel {
  readonly views: TeamView[];
  private spreadRes: number[];
  private totalRes: number[];
  private logit = new Map<string, number[]>();
  constructor(readonly sport: Sport, readonly games: Game[]) {
    this.views = teamViews(games);
    this.spreadRes = this.views.filter(v => v.s != null).map(v => v.margin + (v.s as number)).sort((a, b) => a - b);
    this.totalRes = games.filter(g => g.total != null).map(g => g.hs + g.as - (g.total as number)).sort((a, b) => a - b);
  }

  /** Moneyline: the no-vig closing chance. NFL ties are rare and count as pushes. */
  ml(side: "home" | "away", m: Market): LegEstimate | null {
    const p = noVig(m.mlHome, m.mlAway);
    if (p == null) return null;
    const win = side === "home" ? p : 1 - p;
    return { win, push: 0, chance: win, games: this.games.length, thin: false, method: "No-vig closing moneyline" };
  }

  /** Spread for the chosen team at `line`, given the game's main market. */
  spread(side: "home" | "away", line: number, m: Market): LegEstimate | null {
    const st = MODEL_SETTINGS[this.sport];
    const sTeam = m.spreadHome == null ? null : side === "home" ? m.spreadHome : -m.spreadHome;
    if (st.spread === "logistic") {
      const pH = noVig(m.mlHome, m.mlAway);
      if (pH == null) return null;
      const p = side === "home" ? pH : 1 - pH;
      return this.spreadLogistic(p, side === "home" ? 1 : 0, line);
    }
    if (sTeam == null) return null;
    if (st.spread === "residual") return this.fromResiduals(this.spreadRes, sTeam - line, "Final margin vs closing spread, all past games");
    // neighbors: real margins in games with a similar closing spread (keeps key numbers like 3 and 7)
    let w = 0, wW = 0, wP = 0, n = 0, rare = 0;
    for (const v of this.views) {
      if (v.s == null) continue;
      const d = Math.abs(v.s - sTeam);
      if (d > st.spreadWindow) continue;
      const k = 1 - d / (st.spreadWindow + 0.5);
      const r = v.margin + line;
      w += k; n++;
      if (r > 0) wW += k; else if (r === 0) wP += k;
    }
    if (n === 0 || w === 0) return null;
    const win = wW / w, push = wP / w;
    rare = Math.round(n * Math.min(win, 1 - win - push));
    return { win, push, chance: push < 1 ? win / (1 - push) : 0.5, games: n, thin: n < THIN_GAMES || rare < 20, method: "Real margins in games with a similar closing spread" };
  }

  private fromResiduals(res: number[], threshold: number, method: string): LegEstimate | null {
    // win if residual > threshold, push if equal
    const n = res.length;
    if (!n) return null;
    const above = n - upperBound(res, threshold);
    const eq = upperBound(res, threshold) - lowerBound(res, threshold);
    const win = above / n, push = eq / n;
    const rare = Math.min(above, n - above - eq);
    return { win, push, chance: push < 1 ? win / (1 - push) : 0.5, games: n, thin: n < THIN_GAMES || rare < 20, method };
  }

  private pRows: TeamView[] | null = null;
  private spreadLogistic(p: number, home: number, line: number): LegEstimate | null {
    const key = `${line}`;
    let w = this.logit.get(key);
    const rows = this.pRows ?? (this.pRows = this.views.filter(v => v.p != null && v.p > 0.01 && v.p < 0.99));
    if (!rows.length) return null;
    const lg = (q: number) => Math.log(q / (1 - q));
    if (!w) {
      const xs = rows.map(v => (this.sport === "mlb" ? [lg(v.p as number), v.home] : [lg(v.p as number)]));
      const ys = rows.map(v => (v.margin + line > 0 ? 1 : 0));
      w = fitLogistic(xs, ys);
      this.logit.set(key, w);
    }
    const pc = Math.min(0.99, Math.max(0.01, p));
    const x = this.sport === "mlb" ? [1, lg(pc), home] : [1, lg(pc)];
    const win = sigmoid(x.reduce((a, v, j) => a + v * w![j], 0));
    let near = 0, nearWins = 0;
    for (const v of rows) { if (Math.abs((v.p as number) - p) <= 0.05) { near++; if (v.margin + line > 0) nearWins++; } }
    const rare = Math.min(nearWins, near - nearWins);
    return {
      win, push: 0, chance: win, games: near, thin: near < THIN_GAMES || rare < 20,
      method: `Logistic fit of ${line > 0 ? "+" : ""}${line} results on the no-vig moneyline${this.sport === "mlb" ? " with a home/away flag" : ""}`,
    };
  }

  total(side: "over" | "under", line: number, m: Market): LegEstimate | null {
    const st = MODEL_SETTINGS[this.sport];
    if (m.total == null) return null;
    if (st.total === "residual") {
      const over = this.fromResiduals(this.totalRes, line - m.total, "Final total vs closing total, all past games");
      if (!over) return null;
      if (side === "over") return over;
      const win = 1 - over.win - over.push;
      return { ...over, win, chance: over.push < 1 ? win / (1 - over.push) : 0.5 };
    }
    let w = 0, wW = 0, wP = 0, n = 0;
    for (const g of this.games) {
      if (g.total == null) continue;
      const d = Math.abs(g.total - m.total);
      if (d > st.totalWindow) continue;
      const k = 1 - d / (st.totalWindow + 0.5);
      const r = (g.hs + g.as - line) * (side === "over" ? 1 : -1);
      w += k; n++;
      if (r > 0) wW += k; else if (r === 0) wP += k;
    }
    if (!n || !w) return null;
    const win = wW / w, push = wP / w;
    const rare = Math.round(n * Math.min(win, 1 - win - push));
    return { win, push, chance: push < 1 ? win / (1 - push) : 0.5, games: n, thin: n < THIN_GAMES || rare < 20, method: "Real totals in games with the same closing total" };
  }

  leg(leg: Leg): LegEstimate | null {
    if (leg.kind === "prop") {
      const c = leg.propChance;
      if (c == null || !(c > 0 && c < 1)) return null;
      return { win: c, push: 0, chance: c, games: 0, thin: true, method: "Market price only (no-vig or Kalshi midpoint)" };
    }
    if (leg.kind === "ml") return this.ml(leg.side as "home" | "away", leg.market);
    if (leg.line == null || !Number.isFinite(leg.line)) return null;
    if (leg.kind === "spread") return this.spread(leg.side as "home" | "away", leg.line, leg.market);
    return this.total(leg.side as "over" | "under", leg.line, leg.market);
  }

  /**
   * Same-game dependence. Counts how often all legs won together in past games that looked like this one
   * (similar closing spread or win chance, similar total), and compares that with the product of each leg's
   * rate in the same games. Returns the ratio (1 = independent) and the number of matching games.
   */
  jointRatio(legs: Leg[]): { ratio: number; games: number; jointRate: number; productRate: number } | null {
    const st = MODEL_SETTINGS[this.sport];
    const m = legs[0].market;
    const pH = noVig(m.mlHome, m.mlAway);
    let wSum = 0, wAll = 0;
    const wLeg = legs.map(() => 0);
    let n = 0;
    const consider = (hs: number, as: number, s: number | null, T: number | null, p: number | null) => {
      if (st.jointSpread > 0) { if (s == null || m.spreadHome == null || Math.abs(s - m.spreadHome) > st.jointSpread) return; }
      else { if (p == null || pH == null || Math.abs(p - pH) > st.jointProb) return; }
      if (m.total != null) { if (T == null || Math.abs(T - m.total) > st.jointTotal) return; }
      const outs = legs.map(l => gradeLeg(l.kind as Exclude<LegKind, "prop">, l.side, l.line, hs, as));
      if (outs.every(o => o === "push")) return;
      const k = 1;
      n++; wSum += k;
      if (outs.every(o => o !== "loss")) wAll += k;
      outs.forEach((o, i) => { if (o !== "loss") wLeg[i] += k; });
    };
    for (const g of this.games) {
      consider(g.hs, g.as, g.spreadHome ?? null, g.total ?? null, g.pHome);
    }
    if (!n) return null;
    const jointRate = wAll / wSum;
    const productRate = wLeg.reduce((a, v) => a * (v / wSum), 1);
    if (!(productRate > 0)) return { ratio: 1, games: n, jointRate, productRate };
    return { ratio: jointRate / productRate, games: n, jointRate, productRate };
  }
}

function lowerBound(a: number[], x: number): number { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } return lo; }
function upperBound(a: number[], x: number): number { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m; } return lo; }

// ─── Same-game checks ──────────────────────────────────────────────────────

/** True if some final score lets every game-line leg win. Used to block impossible same-game combinations. */
export function legsCanAllWin(legs: Leg[], maxScore: number): boolean {
  const lines = legs.filter(l => l.kind !== "prop");
  if (lines.length < 2) return true;
  for (let hs = 0; hs <= maxScore; hs++) {
    for (let as = 0; as <= maxScore; as++) {
      if (lines.every(l => gradeLeg(l.kind as Exclude<LegKind, "prop">, l.side, l.line, hs, as) === "win")) return true;
    }
  }
  return false;
}

export function legKey(l: Leg): string {
  return [l.sport, l.gameKey, l.kind, l.side, l.line ?? "", l.kind === "prop" ? l.propLabel ?? "" : ""].join("|");
}

// ─── Whole ticket ──────────────────────────────────────────────────────────

export interface LegResult {
  index: number; label: string; kind: LegKind; sport: Sport; status: LegStatus;
  estimate: LegEstimate | null; thin: boolean; error: string | null;
  fair: { prob: number; american: number | null; decimal: number | null } | null;
  single: (VerdictResult & { breakEven: number }) | null;
}

export interface TicketInput {
  legs: Leg[];
  /** Whole-ticket price text. When empty, per-leg sportsbook prices are multiplied (not allowed for same-game legs). */
  priceText?: string;
  priceFormat?: "auto" | PriceFormat;
  setup: PriceSetup;
}

export interface TicketResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  legs: LegResult[];
  sameGame: { gameKey: string; legs: number[]; ratio: number | null; games: number; thin: boolean; measured: boolean }[];
  chance: number | null;
  independentChance: number | null;
  fair: { american: number | null; decimal: number | null; contract: number | null } | null;
  price: null | { source: "whole" | "legs"; prob: number; american: number; decimal: number; contract: number; breakEven: BreakEven };
  verdict: VerdictResult | null;
  blockers: string[];
  band: number | null;
}

function fairOf(p: number) {
  return p > 0 && p < 1 ? { american: americanFromProb(p), decimal: Math.round((1 / p) * 1000) / 1000, contract: Math.round(p * 1000) / 1000 } : { american: null, decimal: null, contract: null };
}

export function legLabel(l: Leg): string {
  if (l.label) return l.label;
  const ln = (x: number | null | undefined) => (x == null ? "" : x > 0 ? `+${x}` : String(x));
  if (l.kind === "prop") return l.propLabel ?? "Player prop";
  if (l.kind === "ml") return `${l.side === "home" ? "Home" : "Away"} moneyline`;
  if (l.kind === "spread") return `${l.side === "home" ? "Home" : "Away"} ${ln(l.line)}`;
  return `${l.side === "over" ? "Over" : "Under"} ${l.line}`;
}

/**
 * Prices a ticket. models: one SportModel per sport. status: per sport and leg type, from the validation report.
 */
export function evaluateTicket(input: TicketInput, models: Partial<Record<Sport, SportModel>>, status: StatusMap): TicketResult {
  const errors: string[] = [], warnings: string[] = [], blockers: string[] = [];
  const legs = input.legs ?? [];
  const res: TicketResult = { ok: false, errors, warnings, legs: [], sameGame: [], chance: null, independentChance: null, fair: null, price: null, verdict: null, blockers, band: null };
  if (legs.length < MIN_LEGS) { errors.push("Add at least one leg."); return res; }
  if (legs.length > MAX_LEGS) { errors.push(`Use at most ${MAX_LEGS} legs. Past that the chance is so small the check means little.`); return res; }

  const keys = new Set<string>();
  for (const l of legs) {
    const k = legKey(l);
    if (keys.has(k)) errors.push(`The same leg is listed twice (${legLabel(l)}).`);
    keys.add(k);
  }

  const setup = input.setup;
  legs.forEach((l, i) => {
    const model = models[l.sport];
    const st: LegStatus = l.kind === "prop" ? "market" : status[l.sport]?.[l.kind] ?? "off";
    let est: LegEstimate | null = null, err: string | null = null;
    if (st === "off") err = `${SPORT_LABEL[l.sport]} ${LEG_LABEL[l.kind].toLowerCase()} legs are turned off until they pass validation.`;
    else if (!model && l.kind !== "prop") err = `No ${SPORT_LABEL[l.sport]} history loaded.`;
    else if (l.kind !== "prop" && (l.sport === "mlb" || l.sport === "nhl") && l.kind === "spread" && l.line != null && !Number.isInteger(l.line * 2)) err = "Use a line in half points.";
    else if (l.kind !== "prop" && (l.sport === "mlb" || l.sport === "nhl") && l.kind === "spread" && l.line != null && Number.isInteger(l.line)) err = `${spreadLabel(l.sport)}s should be on a half point (for example -1.5).`;
    else {
      est = l.kind === "prop" ? (models[l.sport] ?? new SportModel(l.sport, [])).leg(l) : model!.leg(l);
      if (!est) err = l.kind === "prop" ? "Enter the prop's market chance (both sides at a book, or the Kalshi price)." : "This game is missing the closing line the model needs.";
    }
    let single: LegResult["single"] = null;
    if (est && l.priceText && l.priceText.trim()) {
      const pp = parsePrice(l.priceText, l.priceFormat ?? "auto");
      if (pp.ok) {
        const be = breakEvenFor(pp.prob, { ...setup, combo: false });
        const b: string[] = [];
        if (st !== "validated") b.push(st === "market" ? "this leg type is a market check only" : "this leg type is not calibrated");
        if (est.thin && l.kind !== "prop") b.push("this leg has thin data");
        single = { ...verdictFor(est.chance, be.breakEven, 1, est.thin, b), breakEven: be.breakEven };
      } else err = err ?? `Leg price: ${pp.error}`;
    }
    res.legs.push({
      index: i, label: legLabel(l), kind: l.kind, sport: l.sport, status: st, estimate: est, thin: !!est?.thin, error: err,
      fair: est ? { prob: est.chance, american: est.chance > 0 && est.chance < 1 ? americanFromProb(est.chance) : null, decimal: est.chance > 0 ? Math.round((1 / est.chance) * 1000) / 1000 : null } : null,
      single,
    });
    if (err) errors.push(`Leg ${i + 1}: ${err}`);
  });
  if (errors.length) return res;

  // Same-game groups
  const groups = new Map<string, number[]>();
  legs.forEach((l, i) => { const k = `${l.sport}|${l.gameKey}`; groups.set(k, [...(groups.get(k) ?? []), i]); });
  let chance = 1, indep = 1;
  for (const [k, idx] of Array.from(groups.entries())) {
    const ests = idx.map(i => res.legs[i].estimate!);
    const prod = ests.reduce((a, e) => a * e.chance, 1);
    indep *= prod;
    if (idx.length === 1) { chance *= prod; continue; }
    const gl = idx.map(i => legs[i]);
    const sport = gl[0].sport;
    const lines = gl.filter(l => l.kind !== "prop");
    if (!legsCanAllWin(lines, MODEL_SETTINGS[sport].maxScore)) {
      errors.push(`These legs from the same game cannot all win together (${idx.map(i => `leg ${i + 1}`).join(", ")}).`);
      continue;
    }
    const hasProp = gl.some(l => l.kind === "prop");
    if (hasProp) {
      blockers.push("a same-game prop's correlation is not measured");
      warnings.push(`Legs ${idx.map(i => i + 1).join(", ")} are from the same game and include a player prop. The link between a prop and the other legs is not measured, so the prop is multiplied in as if independent.`);
      const lineIdx = idx.filter(i => legs[i].kind !== "prop");
      const propProd = idx.filter(i => legs[i].kind === "prop").reduce((a, i) => a * res.legs[i].estimate!.chance, 1);
      if (lineIdx.length >= 2 && models[sport]) {
        // Keep the measured link between the game-line legs; only the prop is treated as independent.
        const lineEsts = lineIdx.map(i => res.legs[i].estimate!);
        const lineProd = lineEsts.reduce((a, e) => a * e.chance, 1);
        const jr = models[sport]!.jointRatio(lines);
        const thin = !jr || jr.games < THIN_JOINT_GAMES;
        const ratio = jr?.ratio ?? 1;
        const lineJoint = Math.min(lineProd * ratio, ...lineEsts.map(e => e.chance));
        res.sameGame.push({ gameKey: k, legs: idx, ratio: jr ? Math.round(ratio * 1000) / 1000 : null, games: jr?.games ?? 0, thin: true, measured: false });
        if (thin) warnings.push(`Only ${jr?.games ?? 0} past games looked like this one, so the same-game estimate is thin data.`);
        chance *= lineJoint * propProd;
      } else {
        res.sameGame.push({ gameKey: k, legs: idx, ratio: null, games: 0, thin: true, measured: false });
        chance *= prod;
      }
      continue;
    }
    const jr = models[sport]!.jointRatio(lines);
    const thin = !jr || jr.games < THIN_JOINT_GAMES;
    const ratio = jr?.ratio ?? 1;
    const joint = Math.min(prod * ratio, ...ests.map(e => e.chance));
    res.sameGame.push({ gameKey: k, legs: idx, ratio: jr ? Math.round(ratio * 1000) / 1000 : null, games: jr?.games ?? 0, thin, measured: true });
    if (thin) warnings.push(`Only ${jr?.games ?? 0} past games looked like this one, so the same-game estimate is thin data.`);
    chance *= joint;
  }
  if (errors.length) return res;

  res.chance = chance;
  res.independentChance = indep;
  res.fair = fairOf(chance);
  const anyThin = res.legs.some(l => l.thin && l.kind !== "prop") || res.sameGame.some(g => g.thin && g.measured);
  if (res.legs.some(l => l.status === "market")) blockers.push(res.legs.some(l => l.kind === "prop") ? "player props are a market check only" : "a leg type has not passed validation");
  if (res.legs.some(l => l.thin && l.kind !== "prop")) blockers.push("a leg has thin data");
  res.band = bandFor(legs.length, anyThin);

  const hasSameGame = res.sameGame.length > 0;
  let price: TicketResult["price"] = null;
  if (input.priceText && input.priceText.trim()) {
    const pp = parsePrice(input.priceText, input.priceFormat ?? "auto");
    if (!pp.ok) { errors.push(pp.error); return res; }
    const be = breakEvenFor(pp.prob, { ...setup, combo: legs.length > 1 });
    price = { source: "whole", prob: pp.prob, american: pp.american, decimal: pp.decimal, contract: pp.contract, breakEven: be };
  } else if (legs.length > 1 && legs.every(l => l.priceText && l.priceText.trim())) {
    if (hasSameGame) {
      warnings.push("Same-game legs must be priced as one ticket. Enter the book's same-game price or the Kalshi combo price.");
    } else if (setup.venue !== "sportsbook") {
      warnings.push(`${VENUE_LABEL[setup.venue]} contracts bought one at a time are separate bets, not a parlay. Each leg is checked on its own below.`);
    } else {
      let dec = 1;
      for (const l of legs) { const pp = parsePrice(l.priceText!, l.priceFormat ?? "auto"); if (pp.ok) dec *= pp.decimal; }
      const p = 1 / dec;
      price = { source: "legs", prob: p, american: americanFromDecimal(dec), decimal: dec, contract: p, breakEven: breakEvenFor(p, setup) };
    }
  } else if (legs.length === 1 && legs[0].priceText && legs[0].priceText.trim()) {
    const pp = parsePrice(legs[0].priceText, legs[0].priceFormat ?? "auto");
    if (pp.ok) price = { source: "legs", prob: pp.prob, american: pp.american, decimal: pp.decimal, contract: pp.contract, breakEven: breakEvenFor(pp.prob, { ...setup, combo: false }) };
  }
  res.price = price;
  if (price) res.verdict = verdictFor(chance, price.breakEven.breakEven, legs.length, anyThin, Array.from(new Set(blockers)));
  res.blockers = Array.from(new Set(blockers));
  res.ok = true;
  return res;
}

// ─── Backtest (history chart) ─────────────────────────────────────────────

export type BacktestKind = "ml" | "spread";
export interface BacktestPoint { date: string; night: number; profit: number; expectedHits: number; hits: number }
export interface BacktestSummary {
  sport: Sport; kind: BacktestKind; legs: number; nights: number; hits: number; hitPct: number;
  expectedHitPct: number; profit: number; roiPct: number; avgAmerican: number | null;
}

/**
 * $100 a night on the night's `legs` biggest favorites (moneyline or main spread line), one game per leg,
 * priced at the real closing prices multiplied together. Pushes drop the leg, as sportsbooks do.
 */
export function backtest(model: SportModel, kind: BacktestKind, legs: number, from: string, to = "9999-12-31"): { points: BacktestPoint[]; summary: BacktestSummary } {
  const byDay = new Map<string, Game[]>();
  for (const g of model.games) {
    if (g.date < from || g.date > to || g.pHome == null) continue;
    if (kind === "spread" && (g.spreadHome == null || !isAmerican(g.spreadHomeOdds) || !isAmerican(g.spreadAwayOdds))) continue;
    byDay.set(g.date, [...(byDay.get(g.date) ?? []), g]);
  }
  const days = Array.from(byDay.keys()).sort();
  const points: BacktestPoint[] = [];
  let run = 0, nights = 0, hits = 0, exp = 0, decSum = 0;
  for (const d of days) {
    const games = byDay.get(d)!.slice().sort((a, b) => Math.max(b.pHome!, 1 - b.pHome!) - Math.max(a.pHome!, 1 - a.pHome!) || a.home.localeCompare(b.home)).slice(0, legs);
    if (games.length < legs) continue;
    let dec = 1, won = true, p = 1;
    for (const g of games) {
      const homeFav = g.pHome! >= 0.5;
      const side = homeFav ? "home" : "away";
      if (kind === "ml") {
        const price = homeFav ? g.mlHome! : g.mlAway!;
        const o = gradeLeg("ml", side, null, g.hs, g.as);
        p *= homeFav ? g.pHome! : 1 - g.pHome!;
        if (o === "loss") won = false; else if (o === "win") dec *= decimalFromAmerican(price);
      } else {
        const line = homeFav ? g.spreadHome! : -g.spreadHome!;
        const price = homeFav ? g.spreadHomeOdds! : g.spreadAwayOdds!;
        const est = model.spread(side, line, g);
        p *= est?.chance ?? 0.5;
        const o = gradeLeg("spread", side, line, g.hs, g.as);
        if (o === "loss") won = false; else if (o === "win") dec *= decimalFromAmerican(price);
      }
    }
    nights++; exp += p; decSum += dec;
    if (won) { hits++; run += 100 * (dec - 1); } else run -= 100;
    points.push({ date: d, night: nights, profit: Math.round(run), expectedHits: Math.round(exp * 10) / 10, hits });
  }
  return {
    points,
    summary: {
      sport: model.sport, kind, legs, nights, hits, hitPct: nights ? Math.round((1000 * hits) / nights) / 10 : 0,
      expectedHitPct: nights ? Math.round((1000 * exp) / nights) / 10 : 0, profit: Math.round(run),
      roiPct: nights ? Math.round((1000 * run) / (100 * nights)) / 10 : 0,
      avgAmerican: nights && decSum / nights > 1 ? americanFromDecimal(decSum / nights) : null,
    },
  };
}
