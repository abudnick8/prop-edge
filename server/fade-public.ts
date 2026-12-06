/**
 * NFL Public Fade Tracker + Bet Now Guardrail (Line Movement).
 *
 * Grades fading the public (betting against the side with >= X% of tickets at kickoff)
 * using Action Network v2 NFL scoreboard splits from 2023-present.
 * Historical games (2023-2026 wk 13) ship in server/data/fade-public.json (121 KB).
 * Completed weeks after that are fetched automatically from Action Network and saved
 * to Postgres (ml_data_store) so they survive Railway redeploys.
 */
import type { Express } from "express";
import axios from "axios";
import { db } from "./db";
import baseData from "./data/fade-public.json";

// [awayLine, homeLine, awayOdds, homeOdds, awayTix, homeTix, openLine]
type MktTuple = [number, number, number, number, number, number, number | null];
interface FadeGame {
  s: number; // season
  w: number; // week
  ap: number; // away points
  hp: number; // home points
  id?: number; // optional AN game id for deduping live weeks
  sp?: MktTuple;
  tot?: MktTuple;
  ml?: MktTuple;
}

const LIVE_KEY = "fade_public_live.json";
const THRESHOLDS = [55, 60, 65, 70, 75, 80] as const;
const MARKETS = [
  { key: "spread", short: "sp" as const, label: "Spread" },
  { key: "total", short: "tot" as const, label: "Total" },
  { key: "moneyline", short: "ml" as const, label: "Moneyline" },
];

let liveStore: { weeks: Record<string, FadeGame[]>; updatedAt: string | null } = {
  weeks: {},
  updatedAt: null,
};
let liveLoaded = false;

async function loadLive() {
  if (liveLoaded) return;
  liveLoaded = true;
  try {
    const row = await db.queryOne(`SELECT content FROM ml_data_store WHERE filename = $1`, [LIVE_KEY]);
    if (row?.content) liveStore = JSON.parse(row.content);
  } catch { /* DB optional */ }
}

async function saveLive() {
  try {
    await db.query(
      `INSERT INTO ml_data_store (filename, content, updated_at) VALUES ($1, $2, NOW())
       ON CONFLICT (filename) DO UPDATE SET content = EXCLUDED.content, updated_at = NOW()`,
      [LIVE_KEY, JSON.stringify(liveStore)],
    );
  } catch (e: any) {
    console.warn("[fade-public] DB save failed:", e.message);
  }
}

function allGames(): FadeGame[] {
  const baseGames: FadeGame[] = (baseData as any).games ?? [];
  const liveKeys = new Set(Object.keys(liveStore.weeks));
  // If a live week key replaces or extends base games, prefer live for that season_week
  const keptBase = baseGames.filter(g => !liveKeys.has(`${g.s}_${g.w}`));
  const merged = [...keptBase];
  for (const list of Object.values(liveStore.weeks)) {
    merged.push(...list);
  }
  merged.sort((a, b) => a.s - b.s || a.w - b.w);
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
    const diff = (fadeSide === "a" ? g.ap - g.hp : g.hp - g.ap) + line;
    if (Math.abs(diff) < 1e-6) return { result: 0, units: 0 };
    return diff > 0 ? { result: 1, units: 0.9091 } : { result: -1, units: -1 };
  }
  if (short === "tot") {
    const tot = g.ap + g.hp;
    if (Math.abs(tot - aL) < 1e-6) return { result: 0, units: 0 };
    // a = over, h = under
    const won = fadeSide === "a" ? tot > aL : tot < aL;
    return won ? { result: 1, units: 0.9091 } : { result: -1, units: -1 };
  }
  // moneyline
  if (g.ap === g.hp) return { result: 0, units: 0 };
  const won = fadeSide === "a" ? g.ap > g.hp : g.hp > g.ap;
  const odds = fadeSide === "a" ? aO : hO;
  return won ? { result: 1, units: mlProfit(odds) } : { result: -1, units: -1 };
}

function calcBucket(games: FadeGame[], short: "sp" | "tot" | "ml", threshold: number) {
  let w = 0, l = 0, p = 0, units = 0;
  for (const g of games) {
    const res = gradeFade(g, short, threshold);
    if (!res) continue;
    if (res.result > 0) w++;
    else if (res.result < 0) l++;
    else p++;
    units += res.units;
  }
  const n = w + l;
  const winPct = n > 0 ? Math.round((1000 * w) / n) / 10 : null;
  const rUnits = Math.round(units * 100) / 100;
  const roi = n > 0 ? Math.round((1000 * units) / n) / 10 : null;
  return { w, l, p, n, winPct, units: rUnits, roi };
}

function buildRunningSeries(games: FadeGame[], short: "sp" | "tot" | "ml", threshold: number) {
  const byWeek = new Map<string, { label: string; season: number; week: number; units: number; w: number; l: number }>();
  for (const g of games) {
    const res = gradeFade(g, short, threshold);
    if (!res) continue;
    const key = `${g.s}-W${String(g.w).padStart(2, "0")}`;
    const cur = byWeek.get(key) ?? { label: `${g.s} W${g.w}`, season: g.s, week: g.w, units: 0, w: 0, l: 0 };
    cur.units += res.units;
    if (res.result > 0) cur.w++;
    else if (res.result < 0) cur.l++;
    byWeek.set(key, cur);
  }
  let cum = 0;
  return Array.from(byWeek.values())
    .sort((a, b) => a.season - b.season || a.week - b.week)
    .map(pt => {
      cum = Math.round((cum + pt.units) * 100) / 100;
      return { label: pt.label, season: pt.season, week: pt.week, cumUnits: cum, w: pt.w, l: pt.l };
    });
}

function computeSummary() {
  const games = allGames();
  const latestSeason = games.length ? Math.max(...games.map(g => g.s)) : 2026;
  const seasonGames = games.filter(g => g.s === latestSeason);
  const seasonWeeks = Array.from(new Set(seasonGames.map(g => g.w))).sort((a, b) => a - b);
  const latestWeek = seasonWeeks.length ? seasonWeeks[seasonWeeks.length - 1] : 0;
  const last4Weeks = new Set(seasonWeeks.slice(-4));
  const last4Games = seasonGames.filter(g => last4Weeks.has(g.w));

  const passingTiers: Array<{ market: string; threshold: number; allWinPct: number | null; allUnits: number; last4Units: number; n: number }> = [];
  const markets: Record<string, any> = {};

  for (const m of MARKETS) {
    const tiers = THRESHOLDS.map(th => {
      const season = calcBucket(seasonGames, m.short, th);
      const last4 = calcBucket(last4Games, m.short, th);
      const all = calcBucket(games, m.short, th);
      const guardrailPass = all.n >= 40 && all.units > 0 && last4.n > 0 && last4.units > 0;
      if (guardrailPass) {
        passingTiers.push({
          market: m.key,
          threshold: th,
          allWinPct: all.winPct,
          allUnits: all.units,
          last4Units: last4.units,
          n: all.n,
        });
      }
      return { threshold: th, season, last4, all, guardrailPass };
    });

    const chartTh = m.key === "spread" ? 70 : 80;
    markets[m.key] = {
      key: m.key,
      label: m.label,
      tiers,
      chartThreshold: chartTh,
      seriesSeason: buildRunningSeries(seasonGames, m.short, chartTh),
      seriesAll: buildRunningSeries(games, m.short, chartTh),
    };
  }

  return {
    latestSeason,
    latestWeek,
    last4Range: seasonWeeks.slice(-4),
    totalGames: games.length,
    seasonGames: seasonGames.length,
    seasons: Array.from(new Set(games.map(g => g.s))).sort((a, b) => a - b),
    markets,
    guardrail: {
      rule: "A fade tier only boosts Bet Now plays when profitable in both the last 4 weeks and 2023–present with at least 40 graded bets.",
      passingTiers,
      active: passingTiers.length > 0,
      heavyPublicBacktest: {
        threshold: 75,
        spread: { record: "41-35-0", winPct: 53.9 },
        total: { record: "30-28-0", winPct: 51.7 },
        action: "warning_only",
        note: "Plays on a 75%+ public side with line movement went 41-35 (53.9%) on spreads and 30-28 (51.7%) on totals, so heavy-public plays get a warning badge without being downgraded.",
      },
    },
    source: "Action Network NFL kickoff ticket splits (2023–present)",
    updatedAt: liveStore.updatedAt ?? "2026-12-05T00:00:00.000Z",
  };
}

// ── Action Network weekly auto-grader ────────────────────────────────────────
function parseAnWeek(season: number, week: number, data: any): FadeGame[] {
  const out: FadeGame[] = [];
  for (const g of data?.games ?? []) {
    if (g.status !== "complete") continue;
    const ap = g.boxscore?.total_away_points;
    const hp = g.boxscore?.total_home_points;
    if (ap == null || hp == null) continue;
    const mkts = g.markets?.["15"]?.event ?? g.markets?.["30"]?.event;
    if (!mkts) continue;
    const openMkts = g.markets?.["30"]?.event;
    const rec: FadeGame = { s: season, w: week, ap: Number(ap), hp: Number(hp), id: g.id };

    const extract = (arr: any[], openArr: any[] | undefined, aSide: string, hSide: string): MktTuple | undefined => {
      if (!Array.isArray(arr)) return undefined;
      const a = arr.find((x: any) => x.side === aSide);
      const h = arr.find((x: any) => x.side === hSide);
      const aT = a?.bet_info?.tickets?.percent;
      const hT = h?.bet_info?.tickets?.percent;
      if (aT == null || hT == null) return undefined;
      const oa = Array.isArray(openArr) ? openArr.find((x: any) => x.side === hSide) : null;
      const openVal = oa?.value != null ? Number(oa.value) : null;
      return [
        Number(a.value ?? 0),
        Number(h.value ?? 0),
        Number(a.odds ?? -110),
        Number(h.odds ?? -110),
        Number(aT),
        Number(hT),
        openVal,
      ];
    };

    const sp = extract(mkts.spread, openMkts?.spread, "away", "home");
    const tot = extract(mkts.total, openMkts?.total, "over", "under");
    const ml = extract(mkts.moneyline, openMkts?.moneyline, "away", "home");
    if (sp) rec.sp = sp;
    if (tot) rec.tot = tot;
    if (ml) rec.ml = ml;
    if (sp || tot || ml) out.push(rec);
  }
  return out;
}

let refreshing = false;
async function refreshCompletedWeeks() {
  if (refreshing) return;
  refreshing = true;
  try {
    await loadLive();
    // Fetch current Action Network NFL scoreboard to discover current season/week
    const curRes = await axios.get(
      "https://api.actionnetwork.com/web/v2/scoreboard/nfl?bookIds=15,30&periods=event",
      { timeout: 15000, headers: { "User-Agent": "Mozilla/5.0" } },
    );
    const curGames = curRes.data?.games ?? [];
    const season = Number(curGames[0]?.season ?? new Date().getFullYear());
    const curWeek = Number(curGames[0]?.week ?? 0);
    if (!season || !curWeek) return;

    const existing = allGames();
    const maxWeekInSeason = existing
      .filter(g => g.s === season)
      .reduce((m, g) => Math.max(m, g.w), 0);

    // Check from maxWeekInSeason (in case MNF finished) through curWeek
    const startWk = Math.max(1, maxWeekInSeason);
    const endWk = Math.min(22, curWeek);
    let changed = false;

    for (let wk = startWk; wk <= endWk; wk++) {
      try {
        const res = await axios.get(
          `https://api.actionnetwork.com/web/v2/scoreboard/nfl?bookIds=15,30&periods=event&season=${season}&week=${wk}`,
          { timeout: 15000, headers: { "User-Agent": "Mozilla/5.0" } },
        );
        const parsed = parseAnWeek(season, wk, res.data);
        const key = `${season}_${wk}`;
        const prevCount = liveStore.weeks[key]?.length ?? existing.filter(g => g.s === season && g.w === wk).length;
        if (parsed.length > 0 && parsed.length >= prevCount) {
          if (parsed.length > prevCount || !liveStore.weeks[key]) {
            liveStore.weeks[key] = parsed;
            changed = true;
          }
        }
      } catch { /* ignore individual week error */ }
    }
    if (changed) {
      liveStore.updatedAt = new Date().toISOString();
      await saveLive();
    }
  } catch (e: any) {
    console.warn("[fade-public] refresh skipped:", e.message);
  } finally {
    refreshing = false;
  }
}

export function registerFadePublicRoutes(app: Express) {
  app.get("/api/line-movement/fade-public", async (_req, res) => {
    await loadLive();
    res.set("Cache-Control", "public, max-age=300");
    res.json(computeSummary());
  });

  // Auto-grade newly finished weeks shortly after startup, then every 6 hours
  setTimeout(() => { refreshCompletedWeeks(); }, 45 * 1000);
  setInterval(() => { refreshCompletedWeeks(); }, 6 * 60 * 60 * 1000);
}
