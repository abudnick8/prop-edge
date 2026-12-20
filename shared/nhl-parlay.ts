import { breakEvenFor, parsePrice } from "./parlay-check";
/**
 * NHL favorite +2.5 parlay math (Clubhouse IQ NHL Favorite +2.5 Parlay Check Plan).
 *
 * Information only. Nothing here creates picks or touches Best Bets.
 *
 * A favorite +2.5 leg wins unless the favorite loses by 3 or more goals.
 * The favorite is the team with the more negative closing moneyline. Equal prices (pick'em) have no favorite.
 */

/** [date, season start year, playoff 0/1, home, away, home goals, away goals, close ML home, close ML away] */
export type ParlayHistRow = [string, number, number, string, string, number, number, number, number];

export interface FavGame {
  date: string; season: number; post: boolean; home: string; away: string; hs: number; as: number;
  fav: string; dog: string; favMl: number; dogMl: number;
  /** No-vig chance the favorite wins the game, from the two closing moneylines. */
  winProb: number;
  /** Favorite goals minus underdog goals. */
  margin: number;
  /** True when favorite +2.5 won (the favorite did not lose by 3 or more). */
  covered: boolean;
}

export interface LegModel { a: number; b: number; games: number }

export const MARGINS = [
  { key: "fair", label: "Fair price (no sportsbook margin)", margin: 0 },
  { key: "normal", label: "Normal price (about 3% margin per leg)", margin: 0.03 },
  { key: "expensive", label: "Expensive price (about 6% margin per leg)", margin: 0.06 },
] as const;
export type MarginKey = typeof MARGINS[number]["key"];

/** Verdict window in cents around break-even. */
export const CLOSE_CENTS = 10;

export function impliedFromAmerican(o: number): number {
  return o < 0 ? -o / (-o + 100) : 100 / (o + 100);
}

/** American price that exactly breaks even for a win chance p. */
export function americanFromProb(p: number): number {
  if (!(p > 0 && p < 1)) throw new Error("chance must be between 0 and 1");
  return p >= 0.5 ? -Math.round((100 * p) / (1 - p)) : Math.round((100 * (1 - p)) / p);
}

/** Profit on a $100 winning bet at an American price. */
export function payoutPer100(o: number): number {
  return o < 0 ? (100 * 100) / -o : o;
}

export function americanFromDecimal(dec: number): number {
  return dec >= 2 ? Math.round(100 * (dec - 1)) : -Math.round(100 / (dec - 1));
}

export function isAmerican(o: unknown): o is number {
  return typeof o === "number" && Number.isFinite(o) && Number.isInteger(o) && Math.abs(o) >= 100;
}

export function favGame(r: ParlayHistRow): FavGame | null {
  const [date, season, post, home, away, hs, as, mlh, mla] = r;
  if (!isAmerican(mlh) || !isAmerican(mla) || mlh === mla) return null;
  const homeFav = impliedFromAmerican(mlh) > impliedFromAmerican(mla);
  const ph = impliedFromAmerican(mlh), pa = impliedFromAmerican(mla);
  const winProb = (homeFav ? ph : pa) / (ph + pa);
  const margin = homeFav ? hs - as : as - hs;
  return {
    date, season, post: !!post, home, away, hs, as,
    fav: homeFav ? home : away, dog: homeFav ? away : home,
    favMl: homeFav ? mlh : mla, dogMl: homeFav ? mla : mlh,
    winProb, margin, covered: margin > -3,
  };
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/**
 * Chance a favorite +2.5 wins, as a function of the favorite's no-vig win chance.
 * Logistic fit on past games (Newton's method, deterministic).
 */
export function fitLegModel(games: FavGame[]): LegModel {
  let a = 0, b = 0;
  for (let it = 0; it < 50; it++) {
    let g0 = 0, g1 = 0, h00 = 0, h01 = 0, h11 = 0;
    for (const g of games) {
      const x = g.winProb, p = sigmoid(a + b * x), y = g.covered ? 1 : 0, w = p * (1 - p);
      g0 += y - p; g1 += (y - p) * x; h00 += w; h01 += w * x; h11 += w * x * x;
    }
    const det = h00 * h11 - h01 * h01;
    if (!(Math.abs(det) > 1e-12)) break;
    const da = (h11 * g0 - h01 * g1) / det, db = (h00 * g1 - h01 * g0) / det;
    a += da; b += db;
    if (Math.abs(da) + Math.abs(db) < 1e-10) break;
  }
  return { a, b, games: games.length };
}

export function legChance(m: LegModel, winProb: number): number {
  return sigmoid(m.a + m.b * winProb);
}

/** No-vig favorite win chance from two moneylines, or null for pick'em or missing prices. */
export function favWinProb(ml1: number, ml2: number): number | null {
  if (!isAmerican(ml1) || !isAmerican(ml2) || ml1 === ml2) return null;
  const p1 = impliedFromAmerican(ml1), p2 = impliedFromAmerican(ml2);
  return Math.max(p1, p2) / (p1 + p2);
}

export function parlayChance(chances: number[]): number {
  return chances.reduce((x, c) => x * c, 1);
}

/** Puts American prices on one line so +110 sits 10 cents above -100. Higher is better for the bettor. */
export function priceScale(o: number): number {
  return o < 0 ? o : o - 200;
}

export type Verdict = "BET" | "CLOSE" | "PASS";

export function verdictFor(offered: number, chance: number): {
  verdict: Verdict; breakEven: number; centsVsBreakEven: number; expectedPer100: number; sentence: string;
} {
  const breakEven = americanFromProb(chance);
  const cents = priceScale(offered) - priceScale(breakEven);
  const pay = payoutPer100(offered);
  const expectedPer100 = Math.round((chance * pay - (1 - chance) * 100) * 100) / 100;
  const fmt = (o: number) => (o > 0 ? `+${o}` : String(o));
  const pct = Math.round(chance * 1000) / 10;
  let verdict: Verdict, sentence: string;
  if (cents > CLOSE_CENTS) {
    verdict = "BET";
    sentence = `${fmt(offered)} pays more than the ${fmt(breakEven)} break-even for a ${pct}% chance, so it should make money over time.`;
  } else if (cents < -CLOSE_CENTS) {
    verdict = "PASS";
    sentence = `${fmt(offered)} pays less than the ${fmt(breakEven)} break-even for a ${pct}% chance, so it loses money over time even though it wins most nights.`;
  } else {
    verdict = "CLOSE";
    sentence = `${fmt(offered)} is within ${CLOSE_CENTS} cents of the ${fmt(breakEven)} break-even, so there is little or no edge.`;
  }
  return { verdict, breakEven, centsVsBreakEven: cents, expectedPer100, sentence };
}

export const PRICE_BANDS = [
  { label: "-101 to -150", lo: -150, hi: -101 },
  { label: "-151 to -250", lo: -250, hi: -151 },
  { label: "-251 or shorter", lo: -100000, hi: -251 },
] as const;

export function bandOf(favMl: number): string | null {
  // A favorite can carry a plus price only in odd two-way markets; treat it as the smallest band.
  if (favMl > -101) return PRICE_BANDS[0].label;
  const b = PRICE_BANDS.find(x => favMl >= x.lo && favMl <= x.hi);
  return b ? b.label : null;
}

export function bandTable(games: FavGame[]) {
  return PRICE_BANDS.map(b => {
    const g = games.filter(x => bandOf(x.favMl) === b.label);
    const lost3 = g.filter(x => !x.covered).length;
    const n = g.length;
    return {
      band: b.label, games: n, lostBy3Plus: lost3,
      lostBy3PlusPct: n ? Math.round((1000 * lost3) / n) / 10 : null,
      plus25WinPct: n ? Math.round((1000 * (n - lost3)) / n) / 10 : null,
    };
  });
}

export interface SimPoint { date: string; night: number; fair: number; normal: number; expensive: number }
export interface SimSummary {
  legs: number; nights: number; wins: number; hitPct: number;
  byPricing: Record<MarginKey, { avgPrice: number; profit: number; roiPct: number }>;
}

/** Book price for one leg at a given margin, as a decimal payout. */
export function legDecimal(chance: number, margin: number): number {
  return 1 / Math.min(chance * (1 + margin), 0.995);
}

/**
 * $100 a night on the night's top `legs` favorites (by win chance) at +2.5, from `from` onward.
 * Prices are estimates from the leg model plus a sportsbook margin; results are real.
 */
export function simulate(games: FavGame[], m: LegModel, legs: number, from: string): { points: SimPoint[]; summary: SimSummary } {
  const byDay = new Map<string, FavGame[]>();
  for (const g of games) if (g.date >= from) { const a = byDay.get(g.date) ?? []; a.push(g); byDay.set(g.date, a); }
  const days = Array.from(byDay.keys()).sort();
  const run: Record<MarginKey, number> = { fair: 0, normal: 0, expensive: 0 };
  const decSum: Record<MarginKey, number> = { fair: 0, normal: 0, expensive: 0 };
  const points: SimPoint[] = [];
  let nights = 0, wins = 0;
  for (const d of days) {
    const pick = byDay.get(d)!.slice().sort((x, y) => y.winProb - x.winProb || x.fav.localeCompare(y.fav)).slice(0, legs);
    if (pick.length < legs) continue;
    nights++;
    const hit = pick.every(g => g.covered);
    if (hit) wins++;
    for (const mg of MARGINS) {
      const dec = pick.reduce((x, g) => x * legDecimal(legChance(m, g.winProb), mg.margin), 1);
      decSum[mg.key] += dec;
      run[mg.key] += hit ? 100 * (dec - 1) : -100;
    }
    points.push({ date: d, night: nights, fair: Math.round(run.fair), normal: Math.round(run.normal), expensive: Math.round(run.expensive) });
  }
  const byPricing = {} as SimSummary["byPricing"];
  for (const mg of MARGINS) {
    byPricing[mg.key] = {
      avgPrice: nights ? americanFromDecimal(decSum[mg.key] / nights) : 0,
      profit: Math.round(run[mg.key]),
      roiPct: nights ? Math.round((1000 * run[mg.key]) / (100 * nights)) / 10 : 0,
    };
  }
  return { points, summary: { legs, nights, wins, hitPct: nights ? Math.round((1000 * wins) / nights) / 10 : 0, byPricing } };
}

/** Most favorites the tonight builder lets you combine. */
export const MAX_BUILDER_LEGS = 8;

/**
 * Checks a Kalshi-style contract price (45, 45c, 45¢ or 0.45 means you pay 45 cents to win $1)
 * for a parlay with the given chance. Adds the Kalshi taker fee for an order of `contracts`,
 * then uses the same BET / CLOSE / PASS rule as sportsbook prices.
 */
export function kalshiCheck(text: string, chance: number, contracts = 100):
  { ok: false; error: string } |
  { ok: true; cents: number; feeCents: number; costCents: number; fairCents: number; asAmerican: number;
    verdict: Verdict; centsVsBreakEven: number; expectedPer100: number; sentence: string } {
  const p = parsePrice(text, "contract");
  if (!p.ok) return { ok: false, error: "Enter a price in cents like 45, 45c or 0.45." };
  const be = breakEvenFor(p.prob, { venue: "kalshi", contracts });
  const asAmerican = americanFromProb(be.breakEven);
  const v = verdictFor(asAmerican, chance);
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const cents = r1(p.prob * 100), feeCents = r1(be.feePerContract * 100), costCents = r1(be.breakEven * 100), fairCents = r1(chance * 100);
  const expectedPer100 = Math.round((chance / be.breakEven - 1) * 10000) / 100;
  const tail = v.verdict === "BET" ? "so it should make money over time."
    : v.verdict === "PASS" ? "so it loses money over time even though it wins most nights."
    : "so there is little or no edge.";
  const cmp = costCents < fairCents ? "under" : costCents > fairCents ? "over" : "equal to";
  const sentence = `You pay ${cents}¢ plus about ${feeCents}¢ Kalshi fee, ${costCents}¢ total. A ${fairCents}% chance is worth ${fairCents}¢, so your cost is ${cmp} fair, ${tail}`;
  return { ok: true, cents, feeCents, costCents, fairCents, asAmerican, verdict: v.verdict, centsVsBreakEven: v.centsVsBreakEven, expectedPer100, sentence };
}
