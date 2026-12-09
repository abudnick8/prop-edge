/**
 * Frozen rules for the two tracked leads (Clubhouse IQ Lead Tracking Plan, step T1).
 *
 * Status: "Tracking – not verified". Neither lead is a Best Bet, and nothing here changes a pick.
 * These are pure functions with no I/O. Capture, storage and display come in later steps.
 *
 * Every constant below is frozen. Changing one is a new rule version with its own record from zero.
 * Specs: sharp_research/edge_hunt/{mlb_backtester/L03_TRACKING_SPEC.md, nfl_backtester/R3_TRACKING_SPEC.md}
 */

// ── Shared price helpers ────────────────────────────────────────────────────

/** Valid American price: integer with |price| >= 100. Anything else is null, never a default. */
export function americanOrNull(n: unknown): number | null {
  const v = typeof n === "string" && n.trim() !== "" ? Number(n) : n;
  return typeof v === "number" && Number.isInteger(v) && Math.abs(v) >= 100 ? v : null;
}

/** Profit per 1 unit risked. */
export function payout(american: number): number {
  return american < 0 ? 100 / Math.abs(american) : american / 100;
}

/** Raw implied probability (vig included). */
export function impliedProb(american: number): number {
  return american < 0 ? Math.abs(american) / (Math.abs(american) + 100) : 100 / (american + 100);
}

/** True when price a pays less than price b (a is worse for the bettor). */
export function worsePrice(a: number, b: number): boolean {
  return payout(a) < payout(b);
}

/**
 * Median price for one side. With an even count, the less favourable of the two middle
 * prices is used, so the result is always a price a book actually offered.
 */
export function medianPrice(prices: number[]): number | null {
  const p = prices.filter(x => americanOrNull(x) !== null).sort((a, b) => payout(a) - payout(b));
  if (!p.length) return null;
  return p[Math.floor((p.length - 1) / 2)];
}

// ── Consensus line across the five retail books ────────────────────────────

/** The five US retail books the tracked line is built from (Odds API keys). */
export const RETAIL_BOOKS = Object.freeze(["draftkings", "fanduel", "betmgm", "williamhill_us", "betrivers"] as const);
export const MIN_BOOKS_POSTING = 3;
export const MIN_BOOKS_ON_LINE = 2;

export interface BookQuote { book: string; line: number | null; price: number | null }
export type Consensus =
  | { ok: true; line: number; price: number; booksPosting: number; booksOnLine: number; tiedLines: number[] }
  | { ok: false; reason: "not enough books"; booksPosting: number };

/**
 * Most common line among the retail books. A book counts only if it posts both a line and a valid
 * price. Ties go to `pickTie` (for MLB Unders: the higher total). Price is the median price among
 * books posting the chosen line.
 */
export function consensus(quotes: BookQuote[], pickTie: (tied: number[]) => number): Consensus {
  const valid = quotes.filter(q => (RETAIL_BOOKS as readonly string[]).includes(q.book)
    && typeof q.line === "number" && Number.isFinite(q.line) && americanOrNull(q.price) !== null);
  const seen = new Set<string>();
  const uniq = valid.filter(q => (seen.has(q.book) ? false : (seen.add(q.book), true)));
  if (uniq.length < MIN_BOOKS_POSTING) return { ok: false, reason: "not enough books", booksPosting: uniq.length };
  const counts = new Map<number, number>();
  for (const q of uniq) counts.set(q.line!, (counts.get(q.line!) ?? 0) + 1);
  const top = Math.max(...Array.from(counts.values()));
  const tied = Array.from(counts.entries()).filter(([, c]) => c === top).map(([l]) => l).sort((a, b) => a - b);
  if (top < MIN_BOOKS_ON_LINE) return { ok: false, reason: "not enough books", booksPosting: uniq.length };
  const line = tied.length === 1 ? tied[0] : pickTie(tied);
  const price = medianPrice(uniq.filter(q => q.line === line).map(q => q.price!))!;
  return { ok: true, line, price, booksPosting: uniq.length, booksOnLine: top, tiedLines: tied };
}

/**
 * Pull one side's quotes from an Odds API bookmakers array (as stored in odds_api_snapshots).
 * totals: side "Over" | "Under". spreads: side = team name; line returned is that team's handicap.
 */
export function quotesFromOddsApi(bookmakers: any[], market: "totals" | "spreads", outcomeName: string): BookQuote[] {
  const out: BookQuote[] = [];
  for (const b of Array.isArray(bookmakers) ? bookmakers : []) {
    const m = (Array.isArray(b?.markets) ? b.markets : []).find((x: any) => x?.key === market);
    const o = (Array.isArray(m?.outcomes) ? m.outcomes : []).find((x: any) => x?.name === outcomeName);
    if (!o) continue;
    out.push({ book: String(b.key), line: typeof o.point === "number" && Number.isFinite(o.point) ? o.point : null, price: americanOrNull(o.price) });
  }
  return out;
}

// ── Grading ────────────────────────────────────────────────────────────────

export type Outcome = "WIN" | "LOSS" | "PUSH" | "VOID";
export interface Grade { outcome: Outcome; units: number }

function graded(margin: number, price: number): Grade {
  if (margin > 0) return { outcome: "WIN", units: Math.round(payout(price) * 10000) / 10000 };
  if (margin < 0) return { outcome: "LOSS", units: -1 };
  return { outcome: "PUSH", units: 0 };
}

/** ROI over decided bets only (pushes and voids are excluded from the denominator). */
export function summarize(grades: Grade[]) {
  const w = grades.filter(g => g.outcome === "WIN").length;
  const l = grades.filter(g => g.outcome === "LOSS").length;
  const p = grades.filter(g => g.outcome === "PUSH").length;
  const v = grades.filter(g => g.outcome === "VOID").length;
  const units = Math.round(grades.reduce((s, g) => s + g.units, 0) * 10000) / 10000;
  return { w, l, p, v, decided: w + l, units, roi: w + l ? units / (w + l) : null, winPct: w + l ? w / (w + l) : null };
}

// ════════════════════════════════════════════════════════════════════════════
// Lead 1: MLB low-scoring series Under
// ════════════════════════════════════════════════════════════════════════════

export const MLB_L03 = Object.freeze({
  id: "mlb_l03_series_lowscore_under",
  version: 1,
  maxPrevRunsEach: 2,
  maxDayGap: 2,
  minSeriesGame: 2,
  priceCap: -120, // pass if the chosen Under price is worse than this
  minInningsForAction: 8.5,
});

/** Status codes treated as a completed game. abstractGameCode "F" alone is not trusted (postponed games carry it). */
export const MLB_FINAL_CODES = Object.freeze(["F", "FR", "FT", "FO", "O"]);

/** One schedule entry, flattened from statsapi.mlb.com /api/v1/schedule?hydrate=linescore. */
export interface MlbGame {
  gamePk: number;
  date: string; // the schedule bucket date (dates[].date) the entry appeared under
  officialDate?: string;
  gameDate: string; // ISO first pitch
  gameType: string;
  seriesGameNumber?: number;
  gameNumber?: number;
  doubleHeader?: string;
  statusCode: string;
  awayId: number; homeId: number; venueId: number;
  awayScore?: number | null; homeScore?: number | null;
  resumedFrom?: string | null;
  innings?: number | null; // linescore.currentInning
}

/** Flatten an MLB Stats API schedule response. */
export function mlbGamesFromSchedule(resp: any): MlbGame[] {
  const out: MlbGame[] = [];
  for (const d of Array.isArray(resp?.dates) ? resp.dates : []) {
    for (const g of Array.isArray(d?.games) ? d.games : []) {
      out.push({
        gamePk: g.gamePk, date: d.date, officialDate: g.officialDate, gameDate: g.gameDate, gameType: g.gameType,
        seriesGameNumber: g.seriesGameNumber, gameNumber: g.gameNumber, doubleHeader: g.doubleHeader,
        statusCode: g.status?.statusCode ?? "", awayId: g.teams?.away?.team?.id, homeId: g.teams?.home?.team?.id,
        venueId: g.venue?.id, awayScore: g.teams?.away?.score ?? null, homeScore: g.teams?.home?.score ?? null,
        resumedFrom: g.resumedFrom ?? null, innings: g.linescore?.currentInning ?? null,
      });
    }
  }
  return out;
}

const isInt = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n);
export function mlbIsFinal(g: MlbGame): boolean {
  return MLB_FINAL_CODES.includes(g.statusCode) && isInt(g.awayScore) && isInt(g.homeScore);
}

function dayNum(ymd: string): number { return Math.round(Date.parse(ymd + "T00:00:00Z") / 86_400_000); }
function chrono(a: MlbGame, b: MlbGame): number {
  return a.date.localeCompare(b.date) || (a.gameNumber ?? 1) - (b.gameNumber ?? 1)
    || Date.parse(a.gameDate) - Date.parse(b.gameDate) || a.gamePk - b.gamePk;
}

/**
 * Completed games, one per gamePk. A suspended game appears under more than one date; the latest
 * completed appearance is kept, because that is when it actually finished.
 */
function completedByPk(games: MlbGame[]): MlbGame[] {
  const best = new Map<number, MlbGame>();
  for (const g of games) {
    if (!mlbIsFinal(g)) continue;
    const cur = best.get(g.gamePk);
    if (!cur || chrono(cur, g) < 0) best.set(g.gamePk, g);
  }
  return Array.from(best.values());
}

export type MlbDecision =
  | { status: "QUALIFIES"; prev: { gamePk: number; date: string; awayScore: number; homeScore: number; dayGap: number } }
  | { status: "NO_BET"; reason: string; prev?: { gamePk: number; date: string; awayScore: number; homeScore: number; dayGap: number } }
  | { status: "WAIT"; reason: string };

/**
 * Does the target game qualify? `games` must cover the target's date and the two days before it.
 * This decides the trigger only; the price cap is applied by mlbDecide.
 */
export function mlbEvaluate(target: MlbGame, games: MlbGame[]): MlbDecision {
  if (target.gameType !== "R") return { status: "NO_BET", reason: "not regular season" };
  if (target.resumedFrom) return { status: "NO_BET", reason: "resumed suspended game" };
  if (!isInt(target.seriesGameNumber) || target.seriesGameNumber < MLB_L03.minSeriesGame) return { status: "NO_BET", reason: "series game 1" };
  const same = (g: MlbGame) => g.gamePk !== target.gamePk && g.gameType === "R"
    && g.awayId === target.awayId && g.homeId === target.homeId && g.venueId === target.venueId;
  const gap = (g: MlbGame) => dayNum(target.date) - dayNum(g.date);
  const earlier = (g: MlbGame) => chrono(g, target) < 0 && gap(g) >= 0 && gap(g) <= MLB_L03.maxDayGap;
  // A same-matchup game earlier today that has not finished (doubleheader game 1, or a resumption) blocks the decision.
  const pending = games.filter(g => same(g) && earlier(g) && gap(g) === 0 && !mlbIsFinal(g)
    && !["DR", "DI", "DD", "DP", "CR"].includes(g.statusCode)
    && !games.some(h => h.gamePk === g.gamePk && mlbIsFinal(h)));
  if (pending.length) return { status: "WAIT", reason: "earlier game today not final" };
  const prevs = completedByPk(games).filter(g => same(g) && earlier(g)).sort(chrono);
  const p = prevs[prevs.length - 1];
  if (!p) return { status: "NO_BET", reason: "no completed series game in the last 2 days" };
  const prev = { gamePk: p.gamePk, date: p.date, awayScore: p.awayScore!, homeScore: p.homeScore!, dayGap: gap(p) };
  if (p.awayScore! <= MLB_L03.maxPrevRunsEach && p.homeScore! <= MLB_L03.maxPrevRunsEach) return { status: "QUALIFIES", prev };
  return { status: "NO_BET", reason: `previous game ${p.awayScore}-${p.homeScore}`, prev };
}

export type MlbBetDecision =
  | { decision: "BET"; total: number; price: number; consensus: Consensus }
  | { decision: "PASS"; reason: string; consensus?: Consensus };

/** For a qualifying game: build the Under line from the retail books and apply the price cap. */
export function mlbDecide(underQuotes: BookQuote[]): MlbBetDecision {
  const c = consensus(underQuotes, tied => Math.max(...tied)); // higher total is better for an Under
  if (!c.ok) return { decision: "PASS", reason: "not enough books", consensus: c };
  if (worsePrice(c.price, MLB_L03.priceCap)) return { decision: "PASS", reason: `Under price ${c.price} is worse than ${MLB_L03.priceCap}`, consensus: c };
  return { decision: "BET", total: c.line, price: c.price, consensus: c };
}

/**
 * Grade an Under from the official final (extra innings included). A game called before 8.5 innings
 * is void, as at the books: a game that reached the 9th (even if the home team did not bat) shows
 * currentInning 9 or more, so anything below 9 is void.
 */
export function mlbGradeUnder(final: MlbGame, total: number, price: number): Grade | null {
  if (!mlbIsFinal(final)) return null;
  if (isInt(final.innings) && final.innings < 9) return { outcome: "VOID", units: 0 };
  return graded(total - (final.awayScore! + final.homeScore!), price);
}

/** Closing-line value for an Under: runs, and the spec's combined probability-point measure. */
export function mlbClv(bet: { total: number; price: number }, close: { total: number; price: number }) {
  const runs = bet.total - close.total;
  const pp = runs * 9.0 + (impliedProb(close.price) - impliedProb(bet.price)) * 100;
  return { runs, pp: Math.round(pp * 100) / 100 };
}

// ════════════════════════════════════════════════════════════════════════════
// Lead 2: NFL early-season preseason win totals vs the spread
// ════════════════════════════════════════════════════════════════════════════

export const NFL_R3 = Object.freeze({
  id: "nfl_r3_wintotal_spread",
  version: 1,
  B: 0.1281740745,
  hfa: 2.0,
  threshold: 2.0,
  maxWeek: 6,
  pClip: [0.03, 0.97] as const,
});

/** Franchise codes mapped before joining win totals. */
export const NFL_TEAM_ALIASES: Readonly<Record<string, string>> = Object.freeze({ STL: "LA", LAR: "LA", SD: "LAC", OAK: "LV" });
export const nflTeam = (code: string) => NFL_TEAM_ALIASES[code] ?? code;

export function nflGames(season: number): number { return season >= 2021 ? 17 : 16; }

/** Team rating in points from its preseason win total. */
export function nflRating(winTotal: number, season: number): number {
  const [lo, hi] = NFL_R3.pClip;
  const p = Math.min(Math.max(winTotal / nflGames(season), lo), hi);
  return Math.log(p / (1 - p)) / NFL_R3.B;
}

export interface NflInput {
  season: number; week: number; gameType: string;
  awayWinTotal: number | null; homeWinTotal: number | null;
  /** Points the home team is favoured by (positive = home favoured), i.e. minus the home handicap. */
  spreadHome: number;
}
export type NflDecision =
  | { decision: "BET"; side: "home" | "away"; implied: number; gap: number; handicap: number }
  | { decision: "NO_BET"; reason: string; implied?: number; gap?: number };

export function nflEvaluate(x: NflInput): NflDecision {
  if (x.gameType !== "REG") return { decision: "NO_BET", reason: "not regular season" };
  if (!(x.week >= 1 && x.week <= NFL_R3.maxWeek)) return { decision: "NO_BET", reason: "outside weeks 1-6" };
  if (typeof x.awayWinTotal !== "number" || typeof x.homeWinTotal !== "number") return { decision: "NO_BET", reason: "missing win total" };
  const implied = nflRating(x.homeWinTotal, x.season) - nflRating(x.awayWinTotal, x.season) + NFL_R3.hfa;
  const gap = implied - x.spreadHome;
  const r = (n: number) => Math.round(n * 10000) / 10000;
  // Inclusive threshold; a tiny tolerance keeps |gap| == 2.0 from failing on float noise.
  if (Math.abs(gap) + 1e-9 < NFL_R3.threshold) return { decision: "NO_BET", reason: `gap ${gap.toFixed(2)} under 2`, implied: r(implied), gap: r(gap) };
  const side = gap > 0 ? "home" : "away";
  return { decision: "BET", side, implied: r(implied), gap: r(gap), handicap: side === "home" ? -x.spreadHome : x.spreadHome };
}

export type NflBetDecision =
  | { decision: "BET"; side: "home" | "away"; spreadHome: number; price: number; gap: number; consensus: Consensus }
  | { decision: "PASS" | "NO_BET"; reason: string; consensus?: Consensus };

/**
 * Evaluate from the retail books' home handicaps. The line is the most common home spread.
 * If the books tie between lines, every tied line must give a bet on the same side, and the line
 * better for that side is used; otherwise PASS ("books split on the line").
 */
export function nflDecide(base: Omit<NflInput, "spreadHome">, homeQuotes: BookQuote[], awayQuotes: BookQuote[]): NflBetDecision {
  // Books quote handicaps; spreadHome = -home handicap.
  const asHome = homeQuotes.map(q => ({ ...q, line: q.line == null ? null : -q.line }));
  let split = false;
  const pickTie = (tied: number[]) => {
    const evals = tied.map(l => nflEvaluate({ ...base, spreadHome: l }));
    const sides = new Set(evals.map(e => (e.decision === "BET" ? e.side : "none")));
    if (sides.size !== 1 || sides.has("none")) { split = true; return tied[0]; }
    // Home bet: fewer points to give (smaller spreadHome). Away bet: more points (larger spreadHome).
    return sides.has("home") ? Math.min(...tied) : Math.max(...tied);
  };
  const c = consensus(asHome, pickTie);
  if (!c.ok) return { decision: "PASS", reason: "not enough books", consensus: c };
  if (split) return { decision: "PASS", reason: "books split on the line", consensus: c };
  const e = nflEvaluate({ ...base, spreadHome: c.line });
  if (e.decision !== "BET") return { decision: "NO_BET", reason: e.reason, consensus: c };
  let price = c.price;
  if (e.side === "away") {
    // Away price: median among books whose away handicap matches the chosen line.
    const p = medianPrice(awayQuotes.filter(q => q.line === c.line && americanOrNull(q.price) !== null).map(q => q.price!));
    if (p === null) return { decision: "PASS", reason: "no away price on the chosen line", consensus: c };
    price = p;
  }
  return { decision: "BET", side: e.side, spreadHome: c.line, price, gap: e.gap, consensus: c };
}

/** Grade a spread bet from the final score. result = home points minus away points. */
export function nflGradeSpread(side: "home" | "away", spreadHome: number, result: number, price: number): Grade {
  return graded(side === "home" ? result - spreadHome : spreadHome - result, price);
}

/** Early-read CLV in points: positive when the early line was better for the bet side than the close. */
export function nflClv(side: "home" | "away", earlySpreadHome: number, closeSpreadHome: number): number {
  return side === "home" ? closeSpreadHome - earlySpreadHome : earlySpreadHome - closeSpreadHome;
}

// ════════════════════════════════════════════════════════════════════════════
// Stop and review rules (frozen)
// ════════════════════════════════════════════════════════════════════════════

export const STOP_RULES = Object.freeze({
  [MLB_L03.id]: { roiFloor: -0.05, roiCheckAt: 200, clvWindow: 150 },
  [NFL_R3.id]: { roiFloor: -0.05, roiCheckAt: 150, clvWindow: 100 },
  // NHL opening-line move model (id from shared/nhl-rule.ts): reviews at 100 and 175 decided bets and each
  // season end; pause at -5% or worse.
  nhl_ml_f5_open: { roiFloor: -0.05, roiCheckAt: 100, clvWindow: 100, extraChecksAt: [175], floorInclusive: true },
});
type StopRule = { roiFloor: number; roiCheckAt: number; clvWindow: number; extraChecksAt?: number[]; floorInclusive?: boolean };

export interface TrackedBet { season: number; grade: Grade | null; clv: number | null; clvPp?: number | null }

/**
 * Pause-and-review status. The return rule is checked once when decided bets reach the threshold and
 * again at each later season end (not continuously). The CLV rule looks at the most recent bets in
 * the window that have a CLV (MLB: runs and probability points must both be at or below zero).
 * `completedSeasons` lists seasons that are over.
 */
export function stopStatus(lead: string, bets: TrackedBet[], completedSeasons: number[]) {
  const rule = (STOP_RULES as Record<string, StopRule>)[lead];
  if (!rule) throw new Error("unknown lead");
  const reasons: string[] = [];
  const decidedIdx: number[] = [];
  bets.forEach((b, i) => { if (b.grade && (b.grade.outcome === "WIN" || b.grade.outcome === "LOSS")) decidedIdx.push(i); });
  const roiThrough = (lastIdx: number) => {
    const s = summarize(bets.slice(0, lastIdx + 1).map(b => b.grade).filter((g): g is Grade => !!g));
    return s.roi ?? 0;
  };
  const checks: Array<{ at: string; decided: number; roi: number }> = [];
  if (decidedIdx.length >= rule.roiCheckAt) {
    const first = decidedIdx[rule.roiCheckAt - 1];
    checks.push({ at: `${rule.roiCheckAt} decided bets`, decided: rule.roiCheckAt, roi: roiThrough(first) });
    for (const at of rule.extraChecksAt ?? []) {
      if (decidedIdx.length >= at) checks.push({ at: `${at} decided bets`, decided: at, roi: roiThrough(decidedIdx[at - 1]) });
    }
    const firstSeason = bets[first].season;
    for (const season of Array.from(new Set(completedSeasons)).sort((a, b) => a - b)) {
      if (season < firstSeason) continue;
      let last = -1;
      bets.forEach((b, i) => { if (b.season <= season) last = i; });
      if (last <= first) continue; // nothing new since the threshold check
      checks.push({ at: `end of ${season}`, decided: decidedIdx.filter(i => i <= last).length, roi: roiThrough(last) });
    }
  }
  checks.sort((a, b) => a.decided - b.decided);
  const latestCheck = checks[checks.length - 1];
  if (latestCheck && (rule.floorInclusive ? latestCheck.roi <= rule.roiFloor : latestCheck.roi < rule.roiFloor)) reasons.push(`return ${(latestCheck.roi * 100).toFixed(1)}% at ${latestCheck.at}`);
  const withClv = bets.filter(b => typeof b.clv === "number");
  let clvMean: number | null = null;
  if (withClv.length >= rule.clvWindow) {
    const w = withClv.slice(-rule.clvWindow);
    clvMean = w.reduce((s, b) => s + b.clv!, 0) / w.length;
    const ppMean = lead === MLB_L03.id ? w.reduce((s, b) => s + (b.clvPp ?? 0), 0) / w.length : null;
    if (clvMean <= 0 && (ppMean === null || ppMean <= 0)) reasons.push(`average closing-line value ${clvMean.toFixed(3)} over the last ${rule.clvWindow} bets`);
  }
  return { pause: reasons.length > 0, reasons, checks, clvMean, decided: decidedIdx.length,
    betsToNextCheck: decidedIdx.length < rule.roiCheckAt ? rule.roiCheckAt - decidedIdx.length : null };
}
