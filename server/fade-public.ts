/**
 * All-Sports Public Fade Tracker + Bet Now Guardrail (Line Movement).
 *
 * Grades fading the public (betting against the side with >= X% of tickets)
 * across NFL, NBA, NHL, and MLB using Action Network v2 scoreboard splits.
 * Historical games (6,411 games across all 4 sports) ship in server/data/fade-public.json.
 * The legacy archive is read-only. New grades use final scores plus a frozen
 * pre-start observation and are stored separately in Postgres.
 */
import type { Express } from "express";
import axios from "axios";
import { db } from "./db";
import baseData from "./data/fade-public.json";
import { settleFrozen } from "./pregame-close";
import { fadeCaptureStatus } from "../shared/fade-capture";
import { pregameGate, isPregameVerified, PREGAME_MIN_BETS, TRACKING_LABEL, VERIFIED_LABEL } from "../shared/strategy-evidence";

type SportKey = "nfl" | "nba" | "nhl" | "mlb";
type SportFilter = "all" | SportKey;

// [awayLine, homeLine, awayOdds, homeOdds, awayTix, homeTix, openLine, awayMoney?, homeMoney?]
type MktTuple = [number, number, number, number, number, number, number | null, number | null | undefined, number | null | undefined] | [number, number, number, number, number, number, number | null];
interface FadeGame {
  lg?: SportKey; // league (defaults to "nfl" for legacy rows)
  s: number; // season
  w?: number; // NFL week
  d?: string; // YYYYMMDD date
  ap: number; // away points
  hp: number; // home points
  id?: number; // AN game id for deduping
  closeSource?: string;
  sp?: MktTuple;
  tot?: MktTuple;
  ml?: MktTuple;
}

const SPORTS: SportKey[] = ["nfl", "nba", "nhl", "mlb"];
const SPORT_LABELS: Record<SportFilter, string> = {
  all: "All Sports",
  nfl: "NFL",
  nba: "NBA",
  nhl: "NHL",
  mlb: "MLB",
};
const LIVE_KEY = "fade_public_live_v2.json";
const THRESHOLDS = [55, 60, 65, 70, 75, 80] as const;
const MARKETS = [
  { key: "spread" as const, short: "sp" as const, label: "Spread" },
  { key: "total" as const, short: "tot" as const, label: "Total" },
  { key: "moneyline" as const, short: "ml" as const, label: "Moneyline" },
];

let liveStore: { buckets: Record<string, FadeGame[]>; updatedAt: string | null } = {
  buckets: {},
  updatedAt: null,
};
let liveLoaded = false;
let prospective: FadeGame[] = [];

async function loadLive() {
  if (liveLoaded || !process.env.DATABASE_URL) return;
  try {
    const row = await db.queryOne(`SELECT content FROM ml_data_store WHERE filename = $1`, [LIVE_KEY]);
    if (row?.content) liveStore = JSON.parse(row.content);
    liveLoaded = true;
  } catch { /* DB optional */ }
}


function gameSport(g: FadeGame): SportKey {
  return (g.lg as SportKey) || "nfl";
}

function gameDate(g: FadeGame): string {
  if (g.d) return g.d;
  // Fallback for legacy NFL rows without d
  const base = new Date(Date.UTC(g.s, 8, 7 + ((g.w ?? 1) - 1) * 7));
  return base.toISOString().slice(0, 10).replace(/-/g, "");
}

function allGames(): FadeGame[] {
  const baseGames: FadeGame[] = ((baseData as any).games ?? []) as FadeGame[];
  const seen = new Set<string>();
  const merged: FadeGame[] = [];

  // Prefer live buckets for recent dates/weeks
  for (const list of [...Object.values(liveStore.buckets), prospective]) {
    for (const g of list) {
      const k = g.id ? `${gameSport(g)}_${g.id}` : `${gameSport(g)}_${gameDate(g)}_${g.ap}_${g.hp}`;
      if (!seen.has(k)) {
        seen.add(k);
        merged.push(g);
      }
    }
  }
  for (const g of baseGames) {
    const k = g.id ? `${gameSport(g)}_${g.id}` : `${gameSport(g)}_${gameDate(g)}_${g.ap}_${g.hp}`;
    if (!seen.has(k)) {
      seen.add(k);
      merged.push(g);
    }
  }
  merged.sort((a, b) => gameDate(a).localeCompare(gameDate(b)) || (a.w ?? 0) - (b.w ?? 0));
  return merged;
}

function mlProfit(odds: number): number {
  if (!Number.isFinite(odds) || odds === 0) return 0.9091;
  return odds > 0 ? odds / 100 : 100 / Math.abs(odds);
}

function gradeFade(
  g: FadeGame,
  short: "sp" | "tot" | "ml",
  threshold: number,
): { result: 1 | -1 | 0; units: number } | null {
  const m = g[short];
  if (!m) return null;
  const [aL, hL, aO, hO, aT, hT] = m;
  if (aT == null || hT == null) return null;
  const fadeSide: "a" | "h" | null = aT >= threshold ? "h" : hT >= threshold ? "a" : null;
  if (!fadeSide) return null;

  if (short === "sp") {
    const line = fadeSide === "a" ? aL : hL;
    const odds = fadeSide === "a" ? aO : hO;
    const diff = fadeSide === "a" ? g.ap - g.hp : g.hp - g.ap;
    const margin = diff + line;
    if (margin > 0) return { result: 1, units: mlProfit(odds) };
    if (margin < 0) return { result: -1, units: -1 };
    return { result: 0, units: 0 };
  }
  if (short === "tot") {
    const total = g.ap + g.hp;
    const line = aL;
    const odds = fadeSide === "a" ? aO : hO;
    const won = fadeSide === "a" ? total > line : total < line;
    const push = total === line;
    if (push) return { result: 0, units: 0 };
    return won ? { result: 1, units: mlProfit(odds) } : { result: -1, units: -1 };
  }
  if (g.ap === g.hp) return { result: 0, units: 0 };
  const won = fadeSide === "a" ? g.ap > g.hp : g.hp > g.ap;
  const odds = fadeSide === "a" ? aO : hO;
  return won ? { result: 1, units: mlProfit(odds) } : { result: -1, units: -1 };
}

interface BucketStat {
  w: number;
  l: number;
  p: number;
  n: number;
  winPct: number | null;
  units: number;
  roi: number | null;
}

function summarize(games: FadeGame[], short: "sp" | "tot" | "ml", threshold: number): BucketStat {
  let w = 0, l = 0, p = 0, units = 0;
  for (const g of games) {
    const r = gradeFade(g, short, threshold);
    if (!r) continue;
    if (r.result === 1) w++;
    else if (r.result === -1) l++;
    else p++;
    units += r.units;
  }
  const n = w + l;
  return {
    w,
    l,
    p,
    n,
    winPct: n > 0 ? Math.round((w / n) * 1000) / 10 : null,
    units: Math.round(units * 100) / 100,
    roi: n > 0 ? Math.round((units / n) * 1000) / 10 : null,
  };
}

function shiftDateStr(ymd: string, deltaDays: number): string {
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(4, 6)) - 1;
  const d = Number(ymd.slice(6, 8));
  const dt = new Date(Date.UTC(y, m, d + deltaDays));
  return dt.toISOString().slice(0, 10).replace(/-/g, "");
}

function monthBucket(ymd: string): string {
  const y = ymd.slice(0, 4);
  const m = Number(ymd.slice(4, 6));
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${names[Math.max(0, Math.min(11, m - 1))]} '${y.slice(2)}`;
}

function weekBucket(ymd: string): string {
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(4, 6)) - 1;
  const d = Number(ymd.slice(6, 8));
  const dt = new Date(Date.UTC(y, m, d));
  const day = dt.getUTCDay();
  const monday = new Date(Date.UTC(y, m, d - ((day + 6) % 7)));
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${names[monday.getUTCMonth()]} ${monday.getUTCDate()}`;
}

function buildSeries(games: FadeGame[], short: "sp" | "tot" | "ml", threshold: number, byMonth: boolean) {
  const groups = new Map<string, { label: string; sortKey: string; w: number; l: number; units: number }>();
  for (const g of games) {
    const r = gradeFade(g, short, threshold);
    if (!r) continue;
    const d = gameDate(g);
    const sortKey = byMonth ? d.slice(0, 6) : (() => {
      const dt = new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(4, 6)) - 1, Number(d.slice(6, 8))));
      const mon = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7)));
      return mon.toISOString().slice(0, 10).replace(/-/g, "");
    })();
    const label = byMonth ? monthBucket(d) : weekBucket(d);
    let grp = groups.get(sortKey);
    if (!grp) {
      grp = { label, sortKey, w: 0, l: 0, units: 0 };
      groups.set(sortKey, grp);
    }
    if (r.result === 1) grp.w++;
    else if (r.result === -1) grp.l++;
    grp.units += r.units;
  }
  const sorted = Array.from(groups.values()).sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  let cum = 0;
  return sorted.map(pt => {
    cum += pt.units;
    return {
      label: pt.label,
      cumUnits: Math.round(cum * 100) / 100,
      w: pt.w,
      l: pt.l,
    };
  });
}

function getLatestSeasonBySport(games: FadeGame[]): Record<SportKey, number> {
  const res: Record<SportKey, number> = { nfl: 2026, nba: 2026, nhl: 2026, mlb: 2026 };
  for (const sp of SPORTS) {
    let maxS = 0;
    for (const g of games) {
      if (gameSport(g) === sp && g.s > maxS) maxS = g.s;
    }
    if (maxS > 0) res[sp] = maxS;
  }
  return res;
}

function sliceWindows(games: FadeGame[], latestBySport: Record<SportKey, number>) {
  const seasonGames = games.filter(g => g.s === latestBySport[gameSport(g)]);
  const maxDate = games.length ? gameDate(games[games.length - 1]) : "20261204";
  const cutoff30 = shiftDateStr(maxDate, -30);
  const last30Games = games.filter(g => gameDate(g) >= cutoff30);
  return { seasonGames, last30Games, maxDate, cutoff30 };
}

function gradeSpSide(g: FadeGame, side: "a" | "h"): { result: 1 | -1 | 0; units: number } | null {
  const m = g.sp;
  if (!m) return null;
  const line = side === "a" ? m[0] : m[1];
  const odds = side === "a" ? m[2] : m[3];
  const diff = side === "a" ? g.ap - g.hp : g.hp - g.ap;
  const margin = diff + line;
  if (margin > 0) return { result: 1, units: mlProfit(odds) };
  if (margin < 0) return { result: -1, units: -1 };
  return { result: 0, units: 0 };
}

function gradeTotSide(g: FadeGame, side: "o" | "u"): { result: 1 | -1 | 0; units: number } | null {
  const m = g.tot;
  if (!m) return null;
  const total = g.ap + g.hp;
  const odds = side === "o" ? m[2] : m[3];
  if (total === m[0]) return { result: 0, units: 0 };
  const won = side === "o" ? total > m[0] : total < m[0];
  return won ? { result: 1, units: mlProfit(odds) } : { result: -1, units: -1 };
}

function gradeMlSide(g: FadeGame, side: "a" | "h"): { result: 1 | -1 | 0; units: number } | null {
  const m = g.ml;
  if (!m || g.ap === g.hp) return null;
  const odds = side === "a" ? m[2] : m[3];
  const won = side === "a" ? g.ap > g.hp : g.hp > g.ap;
  return won ? { result: 1, units: mlProfit(odds) } : { result: -1, units: -1 };
}

interface VerifiedStrategyDef {
  id: string;
  sport: SportFilter;
  market: "spread" | "total" | "moneyline";
  title: string;
  rule: string;
  evalGame: (g: FadeGame) => { result: 1 | -1 | 0; units: number } | null;
}

const CANDIDATE_STRATEGIES: VerifiedStrategyDef[] = [
  {
    id: "nhl-puck-follow75",
    sport: "nhl",
    market: "spread",
    title: "NHL Puck Line: Follow ≥75% Public",
    rule: "Bet the side drawing ≥75% of NHL puck-line tickets (avoids laying mispriced -1.5 favorites).",
    evalGame: (g) => {
      if (gameSport(g) !== "nhl" || !g.sp) return null;
      if (g.sp[4] >= 75) return gradeSpSide(g, "a");
      if (g.sp[5] >= 75) return gradeSpSide(g, "h");
      return null;
    },
  },
  {
    id: "nfl-ml-sharp15",
    sport: "nfl",
    market: "moneyline",
    title: "NFL Moneyline: Sharp Handle Gap ≥+15%",
    rule: "Bet NFL ML (-220 to +220) where $ Handle % exceeds Ticket % by ≥15 points.",
    evalGame: (g) => {
      if (gameSport(g) !== "nfl" || !g.ml || g.ml.length < 9) return null;
      const [,, aO, hO, aT, hT,, aM, hM] = g.ml;
      if (aM == null || hM == null) return null;
      if (aM - aT >= 15 && aO >= -220 && aO <= 220) return gradeMlSide(g, "a");
      if (hM - hT >= 15 && hO >= -220 && hO <= 220) return gradeMlSide(g, "h");
      return null;
    },
  },
  {
    id: "all-tot-contrarian-sharp20",
    sport: "all",
    market: "total",
    title: "All Sports Total: Contrarian Sharp (≥+20% $ Gap)",
    rule: "Bet Over or Under with ≤45% of tickets where $ Handle % exceeds Ticket % by ≥20 points.",
    evalGame: (g) => {
      if (!g.tot || g.tot.length < 9) return null;
      const [,,,, oT, uT,, oM, uM] = g.tot;
      if (oM == null || uM == null) return null;
      if (oT <= 45 && oM - oT >= 20) return gradeTotSide(g, "o");
      if (uT <= 45 && uM - uT >= 20) return gradeTotSide(g, "u");
      return null;
    },
  },
  {
    id: "nfl-ml-fav80",
    sport: "nfl",
    market: "moneyline",
    title: "NFL Moneyline: Follow ≥80% Public Moderate Fav",
    rule: "Bet NFL ML favorites (-105 to -220) backed by ≥80% of tickets.",
    evalGame: (g) => {
      if (gameSport(g) !== "nfl" || !g.ml) return null;
      const [,, aO, hO, aT, hT] = g.ml;
      if (aT >= 80 && aO >= -220 && aO <= -105) return gradeMlSide(g, "a");
      if (hT >= 80 && hO >= -220 && hO <= -105) return gradeMlSide(g, "h");
      return null;
    },
  },
  {
    id: "nba-sp-fade-dog70",
    sport: "nba",
    market: "spread",
    title: "NBA Spread: Fade ≥70% Public Underdog (Take Fav)",
    rule: "When ≥70% of NBA spread tickets back the underdog, bet the favorite ATS.",
    evalGame: (g) => {
      if (gameSport(g) !== "nba" || !g.sp) return null;
      const [aL, hL,,, aT, hT] = g.sp;
      if (aT >= 70 && hL < 0) return gradeSpSide(g, "h");
      if (hT >= 70 && aL < 0) return gradeSpSide(g, "a");
      return null;
    },
  },
  {
    id: "nba-ml-sharp15",
    sport: "nba",
    market: "moneyline",
    title: "NBA Moneyline: Sharp Handle Gap ≥+15%",
    rule: "Bet NBA ML (-220 to +220) where $ Handle % exceeds Ticket % by ≥15 points.",
    evalGame: (g) => {
      if (gameSport(g) !== "nba" || !g.ml || g.ml.length < 9) return null;
      const [,, aO, hO, aT, hT,, aM, hM] = g.ml;
      if (aM == null || hM == null) return null;
      if (aM - aT >= 15 && aO >= -220 && aO <= 220) return gradeMlSide(g, "a");
      if (hM - hT >= 15 && hO >= -220 && hO <= 220) return gradeMlSide(g, "h");
      return null;
    },
  },
  {
    id: "nfl-tot-fade-under80",
    sport: "nfl",
    market: "total",
    title: "NFL Total: Fade ≥80% Public Under (Bet Over)",
    rule: "When ≥80% of NFL total tickets are on the Under, bet the Over.",
    evalGame: (g) => {
      if (gameSport(g) !== "nfl" || !g.tot) return null;
      if (g.tot[5] >= 80) return gradeTotSide(g, "o");
      return null;
    },
  },
];

function buildVerifiedStrategies(games: FadeGame[]) {
  const passing: any[] = [];
  const portfolioPlays: Array<{ d: string; result: 1 | -1; units: number }> = [];

  for (const strat of CANDIDATE_STRATEGIES) {
    const plays: Array<{ d: string; result: 1 | -1; units: number }> = [];
    // Pregame evidence: only games graded from lines frozen 5–10 minutes before start.
    const pregamePlays: Array<{ d: string; result: 1 | -1; units: number }> = [];
    for (const g of games) {
      const r = strat.evalGame(g);
      if (r && r.result !== 0) {
        plays.push({ d: gameDate(g), result: r.result, units: r.units });
        if (g.closeSource) pregamePlays.push({ d: gameDate(g), result: r.result, units: r.units });
      }
    }
    const n = plays.length;
    if (n < 60) continue;
    const w = plays.filter(p => p.result === 1).length;
    const l = n - w;
    const units = plays.reduce((acc, p) => acc + p.units, 0);
    const mid = Math.floor(n / 2);
    const h1Units = plays.slice(0, mid).reduce((acc, p) => acc + p.units, 0);
    const h2Units = plays.slice(mid).reduce((acc, p) => acc + p.units, 0);

    // Archive selection (in-sample split-half check): positive overall AND positive in both
    // chronological halves. Archive closes are unverified, so this alone does not mark a
    // strategy Verified; see `pregame` below.
    if (units <= 0 || h1Units <= 0 || h2Units <= 0) continue;

    // Rolling 30-day record (relative to today, so it keeps updating as games grade)
    const cutoff30 = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10).replace(/-/g, "");
    const recent = plays.filter(p => p.d >= cutoff30);
    const r30w = recent.filter(p => p.result === 1).length;
    const r30u = recent.reduce((acc, p) => acc + p.units, 0);
    const last30 = {
      w: r30w,
      l: recent.length - r30w,
      n: recent.length,
      winPct: recent.length ? Math.round((r30w / recent.length) * 1000) / 10 : null,
      units: Math.round(r30u * 100) / 100,
    };

    // Build monthly cumulative units series
    const groups = new Map<string, { label: string; sortKey: string; w: number; l: number; units: number }>();
    for (const p of plays) {
      const sk = p.d.slice(0, 6);
      let grp = groups.get(sk);
      if (!grp) {
        grp = { label: monthBucket(p.d), sortKey: sk, w: 0, l: 0, units: 0 };
        groups.set(sk, grp);
      }
      if (p.result === 1) grp.w++;
      else grp.l++;
      grp.units += p.units;
      portfolioPlays.push(p);
    }
    let cum = 0;
    const series = Array.from(groups.values())
      .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
      .map(pt => {
        cum += pt.units;
        return { label: pt.label, cumUnits: Math.round(cum * 100) / 100, w: pt.w, l: pt.l };
      });

    pregamePlays.sort((a, b) => a.d.localeCompare(b.d));
    const pregame = pregameGate(pregamePlays);

    passing.push({
      id: strat.id,
      sport: strat.sport,
      sportLabel: SPORT_LABELS[strat.sport],
      market: strat.market,
      title: strat.title,
      rule: strat.rule,
      w,
      l,
      n,
      winPct: Math.round((w / n) * 1000) / 10,
      units: Math.round(units * 100) / 100,
      roi: Math.round((units / n) * 1000) / 10,
      h1Units: Math.round(h1Units * 100) / 100,
      h2Units: Math.round(h2Units * 100) / 100,
      last30,
      series,
      evidenceBasis: "legacy-archive-unverified-close",
      pregame,
      status: pregame.passed ? "verified" : "tracking",
      statusLabel: pregame.passed ? VERIFIED_LABEL : TRACKING_LABEL,
    });
  }

  // Combined portfolio across all passing strategies
  portfolioPlays.sort((a, b) => a.d.localeCompare(b.d));
  const pn = portfolioPlays.length;
  const pw = portfolioPlays.filter(p => p.result === 1).length;
  const pl = pn - pw;
  const punits = portfolioPlays.reduce((acc, p) => acc + p.units, 0);
  const pmid = Math.floor(pn / 2);
  const ph1 = portfolioPlays.slice(0, pmid).reduce((acc, p) => acc + p.units, 0);
  const ph2 = portfolioPlays.slice(pmid).reduce((acc, p) => acc + p.units, 0);

  const pGroups = new Map<string, { label: string; sortKey: string; w: number; l: number; units: number }>();
  for (const p of portfolioPlays) {
    const sk = p.d.slice(0, 6);
    let grp = pGroups.get(sk);
    if (!grp) {
      grp = { label: monthBucket(p.d), sortKey: sk, w: 0, l: 0, units: 0 };
      pGroups.set(sk, grp);
    }
    if (p.result === 1) grp.w++;
    else grp.l++;
    grp.units += p.units;
  }
  let pcum = 0;
  const pSeries = Array.from(pGroups.values())
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
    .map(pt => {
      pcum += pt.units;
      return { label: pt.label, cumUnits: Math.round(pcum * 100) / 100, w: pt.w, l: pt.l };
    });

  return {
    rule: "Archive selection (in-sample): n ≥ 60 bets, positive net units, and positive units in both the early half (H1) and recent half (H2), graded on archive closing lines that may include post-start numbers.",
    pregameRule: `Verified only after the same test passes on games graded from lines frozen 5–10 minutes before start: n ≥ ${PREGAME_MIN_BETS} bets, positive units, positive H1 and H2.`,
    pregameVerifiedCount: passing.filter(isPregameVerified).length,
    portfolio: {
      w: pw,
      l: pl,
      n: pn,
      winPct: pn > 0 ? Math.round((pw / pn) * 1000) / 10 : null,
      units: Math.round(punits * 100) / 100,
      roi: pn > 0 ? Math.round((punits / pn) * 1000) / 10 : null,
      h1Units: Math.round(ph1 * 100) / 100,
      h2Units: Math.round(ph2 * 100) / 100,
      series: pSeries,
    },
    strategies: passing.sort((a, b) => b.units - a.units),
  };
}

export function buildFadePublicPayload(sportParam: string = "all") {
  const sport: SportFilter = (["all", ...SPORTS] as string[]).includes(sportParam.toLowerCase())
    ? (sportParam.toLowerCase() as SportFilter)
    : "all";

  const all = allGames();
  const latestBySport = getLatestSeasonBySport(all);

  // Per-sport counts
  const sportCounts: Record<SportFilter, number> = { all: all.length, nfl: 0, nba: 0, nhl: 0, mlb: 0 };
  for (const g of all) {
    const sp = gameSport(g);
    sportCounts[sp] = (sportCounts[sp] ?? 0) + 1;
  }

  const filtered = sport === "all" ? all : all.filter(g => gameSport(g) === sport);
  const { seasonGames, last30Games, maxDate } = sliceWindows(filtered, latestBySport);
  const seasons = Array.from(new Set(filtered.map(g => g.s))).sort((a, b) => a - b);

  const markets: Record<string, any> = {};
  const passingTiers: Array<{
    market: string;
    threshold: number;
    allWinPct: number | null;
    allUnits: number;
    last30Units: number;
    n: number;
  }> = [];

  for (const mkt of MARKETS) {
    const tiers = THRESHOLDS.map(th => {
      const season = summarize(seasonGames, mkt.short, th);
      const last30 = summarize(last30Games, mkt.short, th);
      const allStat = summarize(filtered, mkt.short, th);
      const passes =
        allStat.n >= 50 &&
        (allStat.winPct ?? 0) >= 54.0 &&
        allStat.units > 0 &&
        last30.units > 0;
      if (passes) {
        passingTiers.push({
          market: mkt.key,
          threshold: th,
          allWinPct: allStat.winPct,
          allUnits: allStat.units,
          last30Units: last30.units,
          n: allStat.n,
        });
      }
      return { threshold: th, season, last30, last4: last30, all: allStat, guardrailPass: passes };
    });

    markets[mkt.key] = {
      key: mkt.key,
      label: mkt.label,
      tiers,
      chartThreshold: 70,
      seriesSeason: buildSeries(seasonGames, mkt.short, 70, false),
      seriesAll: buildSeries(filtered, mkt.short, 70, true),
    };
  }

  // Sport breakdown comparison (All Sports Total + each sport across all 3 markets & windows at key thresholds)
  const sportBreakdown = (["all", ...SPORTS] as SportFilter[]).map(sp => {
    const sub = sp === "all" ? all : all.filter(g => gameSport(g) === sp);
    const w = sliceWindows(sub, latestBySport);
    const byMkt: Record<string, Record<string, Record<number, BucketStat>>> = {};
    for (const mkt of MARKETS) {
      byMkt[mkt.key] = { season: {}, last30: {}, all: {} };
      for (const th of THRESHOLDS) {
        byMkt[mkt.key].season[th] = summarize(w.seasonGames, mkt.short, th);
        byMkt[mkt.key].last30[th] = summarize(w.last30Games, mkt.short, th);
        byMkt[mkt.key].all[th] = summarize(sub, mkt.short, th);
      }
    }
    return {
      sport: sp,
      label: SPORT_LABELS[sp],
      games: sub.length,
      seasonGames: w.seasonGames.length,
      last30Games: w.last30Games.length,
      latestDate: w.maxDate,
      markets: byMkt,
    };
  });

  // Compute NFL-specific latest week metadata for backward compatibility
  const nflGames = all.filter(g => gameSport(g) === "nfl");
  const nflLatestSeason = latestBySport.nfl;
  const nflLatestWeek = nflGames.filter(g => g.s === nflLatestSeason).reduce((mx, g) => Math.max(mx, g.w ?? 0), 0);

  return {
    sport,
    sportLabel: SPORT_LABELS[sport],
    sports: ["all", ...SPORTS],
    sportCounts,
    capture: fadeCaptureStatus(all.map(gameDate), process.env.AN_PREGAME_CAPTURE_AUTHORIZED === "true"),
    closeEvidence: { frozen: filtered.filter(g => !!g.closeSource).length,
      legacyUnverified: filtered.filter(g => !g.closeSource).length },
    latestSeason: sport === "all" ? Math.max(...Object.values(latestBySport)) : latestBySport[sport],
    latestWeek: nflLatestWeek,
    latestDate: maxDate,
    totalGames: filtered.length,
    seasonGames: seasonGames.length,
    last30Games: last30Games.length,
    seasons,
    markets,
    sportBreakdown,
    verifiedStrategies: buildVerifiedStrategies(all),
    guardrail: {
      rule: "≥54.0% win rate, ≥50 games, positive all-tracked units, and positive last-30-days units",
      passingTiers,
      active: passingTiers.length > 0,
      heavyPublicBacktest: {
        threshold: 75,
        spread: { w: 41, l: 35, winPct: 53.9, note: "2023–2026 NFL 75%+ public with line movement" },
        total: { w: 30, l: 28, winPct: 51.7, note: "2023–2026 NFL 75%+ public with line movement" },
      },
    },
    updatedAt: liveStore.updatedAt ?? (baseData as any).generatedAt ?? null,
    source: "Action Network v2 Scoreboard Splits (NFL 2023–2026, NBA/NHL 2025–2026, MLB 2026)",
  };
}

// Never parse odds or splits from a completed game. Settlement contributes scores only.

async function fetchScores(sport: SportKey, date: string): Promise<FadeGame[]> {
  const {data} = await axios.get(`https://api.actionnetwork.com/web/v2/scoreboard/${sport}`, {
    params: {date, bookIds:"15"}, timeout:10_000,
  });
  const month = Number(date.slice(4,6)), year = Number(date.slice(0,4));
  const season = sport === "mlb" || month >= (sport === "nfl" ? 7 : 9) ? year : year-1;
  return settleFrozen(db.query, sport, data?.games ?? [], season, date);
}

export async function refreshFadePublicLive() {
  await loadLive();
  if (!process.env.DATABASE_URL) return;
  prospective = (await db.query("SELECT evidence FROM fade_frozen_grades")).rows.map(r => r.evidence);
  if (!liveLoaded || process.env.AN_PREGAME_CAPTURE_AUTHORIZED !== "true") return;
  const known = new Set(allGames().filter(g => g.id).map(g => gameSport(g) + ":" + g.id));
  async function appendNew(fetched: FadeGame[]) {
    for (const g of fetched) {
      const id = gameSport(g) + ":" + g.id;
      if (known.has(id)) continue;
      const saved = await db.query("INSERT INTO fade_frozen_grades(sport,event_id,evidence) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING RETURNING evidence",[gameSport(g),g.id,JSON.stringify(g)]);
      known.add(id);
      if (saved.rows.length) prospective.push(saved.rows[0].evidence);
    }
  }

  // Only request scores for days with pending snapshots. Do not fetch markets to backfill a miss.
  const pending = await db.query(`SELECT sport,event_id,
    to_char(start_at AT TIME ZONE 'America/New_York','YYYYMMDD') AS day
    FROM fade_pregame_closes WHERE start_at < now() AND start_at > now() - interval '7 days'`);
  const days = new Map<string,{sport:SportKey,day:string}>();
  for (const r of pending.rows) if (!known.has(r.sport+":"+r.event_id))
    days.set(r.sport+":"+r.day,{sport:r.sport,day:r.day});
  for (const {sport,day} of Array.from(days.values())) {
    try { await appendNew(await fetchScores(sport,day)); }
    catch { console.warn("[fade-public] score settlement unavailable",sport,day); }
  }

}

let refreshTimer: ReturnType<typeof setInterval> | null = null;

export function registerFadePublicRoutes(app: Express) {
  app.get("/api/line-movement/fade-public", async (req, res) => {
    try {
      await loadLive();
      const sport = typeof req.query.sport === "string" ? req.query.sport : "all";
      res.json(buildFadePublicPayload(sport));
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed to build fade-public stats" });
    }
  });

  if (!refreshTimer) {
    setTimeout(() => { refreshFadePublicLive().catch(() => {}); }, 25000);
    refreshTimer = setInterval(() => { refreshFadePublicLive().catch(() => {}); }, 6 * 60 * 60 * 1000);
  }
}
