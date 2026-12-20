/**
 * GET /api/data-breakdown/nhl-parlay-check
 *
 * Data Breakdown card: NHL favorites +2.5 parlay check. Information only, never a Best Bet.
 *
 * - History: committed seed (server/data/nhl-parlay-history.json, Dec 2023 onward) plus finished games
 *   added in memory from the free NHL API (scores) and ESPN's public odds feed (DraftKings closing
 *   moneylines). No keys, no paid pulls, no database writes, no new settings.
 * - Tonight: today's NHL schedule with DraftKings moneylines from the same free feeds.
 */
import type { Express } from "express";
import seedJson from "./data/nhl-parlay-history.json";
import { defaultNhlFetchers, isFinal, NHL_TEAMS, type NhlFetchers } from "./lead-capture-nhl";
import { etDay } from "./odds-snapshots";
import { addDays, teamFromEspn } from "../shared/nhl-rule";
import {
  bandTable, favGame, favWinProb, fitLegModel, legChance, simulate, americanFromProb, MARGINS, CLOSE_CENTS,
  type FavGame, type ParlayHistRow,
} from "../shared/nhl-parlay";

const MIN = 60_000;
const HISTORY_TTL = 6 * 60 * MIN;
const TONIGHT_TTL = 10 * MIN;
const MAX_SYNC_DAYS = 45;
const SOURCE = "NHL API (scores) · ESPN public odds feed (DraftKings) · Action Network archive";

const seed = seedJson as unknown as { from: string; through: string; games: ParlayHistRow[] };

let extraRows: ParlayHistRow[] = [];
let syncedThrough = seed.through;
let historyAt = 0;
let lastSyncError: string | null = null;
let tonightCache: { at: number; day: string; data: any } | null = null;

export function resetParlayCheckState() { extraRows = []; syncedThrough = seed.through; historyAt = 0; lastSyncError = null; tonightCache = null; }

/** Adds finished games after the seed, one day at a time, up to yesterday (ET). */
export async function syncParlayHistory(now: number, f: NhlFetchers = defaultNhlFetchers): Promise<{ added: number; through: string }> {
  const yesterday = addDays(etDay(now), -1);
  let added = 0, day = addDays(syncedThrough, 1), n = 0;
  while (day <= yesterday && n < MAX_SYNC_DAYS) {
    const games = (await f.score(day)).filter(g => g.date === day && (g.gameType === 2 || g.gameType === 3));
    if (games.some(g => !isFinal(g) && g.state !== "PPD" && g.state !== "CNCL" && g.schedule !== "PPD" && g.schedule !== "CNCL")) break;
    const events = games.length ? await f.espnEvents(day) : [];
    for (const g of games.filter(isFinal)) {
      const ev = events.find(e => teamFromEspn(e.home) === g.home && teamFromEspn(e.away) === g.away);
      if (!ev) continue;
      const dk = await f.dk(ev.espnId).catch(() => null);
      const h = dk?.closeHome ?? dk?.home ?? null, a = dk?.closeAway ?? dk?.away ?? null;
      if (h == null || a == null) continue;
      extraRows.push([g.date, g.season, g.gameType === 3 ? 1 : 0, g.home, g.away, g.hs!, g.as!, h, a]);
      added++;
    }
    syncedThrough = day; day = addDays(day, 1); n++;
  }
  return { added, through: syncedThrough };
}

export function allFavGames(): { fav: FavGame[]; total: number; pickem: number } {
  const rows = [...seed.games, ...extraRows];
  const fav = rows.map(favGame).filter((g): g is FavGame => g !== null);
  return { fav, total: rows.length, pickem: rows.length - fav.length };
}

export function buildHistoryPayload(now: number) {
  const { fav, total, pickem } = allFavGames();
  const model = fitLegModel(fav);
  const today = etDay(now);
  const legRate = fav.length ? fav.filter(g => g.covered).length / fav.length : 0;
  const windows = [
    { key: "1y", label: "Last 1 year", from: addDays(today, -365) },
    { key: "2y", label: "Last 2 years", from: addDays(today, -730) },
  ];
  const sims: Record<string, Record<string, ReturnType<typeof simulate>>> = {};
  for (const w of windows) {
    sims[w.key] = {};
    for (const legs of [2, 3, 4]) sims[w.key][String(legs)] = simulate(fav, model, legs, w.from);
  }
  const avgParlay = [2, 3, 4].map(legs => {
    const p = Math.pow(legRate, legs);
    return { legs, winPct: Math.round(p * 1000) / 10, breakEven: p > 0 && p < 1 ? americanFromProb(p) : null };
  });
  const lost3 = fav.filter(g => !g.covered).length;
  return {
    history: {
      from: seed.from, through: syncedThrough, games: total, favoriteGames: fav.length, pickem,
      favWins: fav.filter(g => g.margin > 0).length, favLosses: fav.filter(g => g.margin < 0).length,
      lostBy3Plus: lost3, lostBy3PlusPct: fav.length ? Math.round((1000 * lost3) / fav.length) / 10 : 0,
      legWinPct: Math.round(legRate * 1000) / 10, legBreakEven: legRate > 0 && legRate < 1 ? americanFromProb(legRate) : null,
    },
    model: { a: model.a, b: model.b, games: model.games },
    avgParlay,
    bands: bandTable(fav),
    windows,
    sims,
    margins: MARGINS,
    closeCents: CLOSE_CENTS,
  };
}

export async function buildTonight(now: number, f: NhlFetchers = defaultNhlFetchers, model = fitLegModel(allFavGames().fav)) {
  const day = etDay(now);
  const games = (await f.score(day)).filter(g => g.date === day && (g.gameType === 2 || g.gameType === 3));
  const events = games.length ? await f.espnEvents(day) : [];
  const out = [];
  for (const g of games) {
    const ev = events.find(e => teamFromEspn(e.home) === g.home && teamFromEspn(e.away) === g.away);
    const dk = ev ? await f.dk(ev.espnId).catch(() => null) : null;
    const h = dk?.home ?? dk?.closeHome ?? null, a = dk?.away ?? dk?.closeAway ?? null;
    const wp = h != null && a != null ? favWinProb(h, a) : null;
    const homeFav = wp != null ? (h as number) < (a as number) : null;
    const started = !(g.state === "FUT" || g.state === "PRE");
    out.push({
      id: g.id, startAt: g.startAt, state: g.state, started,
      home: g.home, away: g.away, homeName: NHL_TEAMS[g.home] ?? g.home, awayName: NHL_TEAMS[g.away] ?? g.away,
      mlHome: h, mlAway: a,
      fav: homeFav == null ? null : homeFav ? g.home : g.away,
      favName: homeFav == null ? null : NHL_TEAMS[homeFav ? g.home : g.away] ?? (homeFav ? g.home : g.away),
      favMl: homeFav == null ? null : homeFav ? h : a,
      favWinPct: wp == null ? null : Math.round(wp * 1000) / 10,
      plus25Chance: wp == null ? null : Math.round(legChance(model, wp) * 1000) / 1000,
      plus25BreakEven: wp == null ? null : americanFromProb(legChance(model, wp)),
    });
  }
  out.sort((x, y) => (y.plus25Chance ?? -1) - (x.plus25Chance ?? -1));
  return { day, games: out };
}

export function registerNhlParlayCheckRoutes(app: Express, f: NhlFetchers = defaultNhlFetchers) {
  app.get("/api/data-breakdown/nhl-parlay-check", async (_req, res) => {
    const now = Date.now();
    try {
      if (now - historyAt > HISTORY_TTL) {
        try { await syncParlayHistory(now, f); lastSyncError = null; }
        catch (e: any) { lastSyncError = "Could not add the newest games yet"; console.error("[ParlayCheck] sync:", e?.message); }
        historyAt = now;
      }
      const hist = buildHistoryPayload(now);
      let tonight: any = null, tonightError: string | null = null;
      try {
        if (!tonightCache || tonightCache.day !== etDay(now) || now - tonightCache.at > TONIGHT_TTL) {
          tonightCache = { at: now, day: etDay(now), data: await buildTonight(now, f) };
        }
        tonight = tonightCache.data;
      } catch (e: any) { tonightError = "Tonight's games could not be loaded"; console.error("[ParlayCheck] tonight:", e?.message); }
      res.json({ ...hist, tonight, tonightError, syncError: lastSyncError, source: SOURCE, updatedAt: new Date(now).toISOString() });
    } catch (e: any) {
      console.error("[ParlayCheck]", e?.message);
      res.status(500).json({ error: "Failed to load the parlay check" });
    }
  });
}
