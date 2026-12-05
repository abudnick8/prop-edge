/**
 * server/mlb-advanced.ts
 *
 * Phase 2 MLB visuals for Clubhouse IQ.
 *
 *  Player Intel (Statcast tab):
 *   - /api/intel/mlb-advanced/hitter/:id    → today's park factor for his side of the plate + home plate umpire card
 *   - /api/intel/mlb-advanced/pitcher/:id   → pitch movement vs league, arm angle card, umpire card for his next start
 *   - /api/intel/mlb-advanced/arm-angle/:id → arm angle only (used by the matchup tool)
 *
 *  Data Breakdown:
 *   - /api/data-breakdown/mlb-park-factors   (Statcast park factors, L/R/all, 1- or 3-year rolling)
 *   - /api/data-breakdown/mlb-umpire-zones   (UmpScorecards season grades for every plate umpire)
 *   - /api/data-breakdown/mlb-bullpen-fatigue (MLB Stats API box scores, last 5 days of reliever pitch counts)
 *
 * Every source is public and keyless. Each section is optional: if one source fails, the rest still load.
 */
import type { Express } from "express";
import axios from "axios";
import { parseSavantCsv } from "./savant-statcast";

const SAVANT = "https://baseballsavant.mlb.com";
const MLB = "https://statsapi.mlb.com/api/v1";
const UMP = "https://umpscorecards.com/api";
const UA = "Mozilla/5.0 (ClubhouseIQ/1.0; +https://clubhouse-iq.up.railway.app)";
const H = 60 * 60 * 1000;

type Row = Record<string, string>;

// ─── Cache ────────────────────────────────────────────────────────────────────
const cache = new Map<string, { ts: number; ttl: number; data: any }>();
const inflight = new Map<string, Promise<any>>();
async function cached<T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < hit.ttl) return hit.data as T;
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const p = (async () => {
    try {
      const data = await fn();
      cache.set(key, { ts: Date.now(), ttl, data });
      return data;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  return p;
}
async function safe<T>(fn: () => Promise<T>, label: string): Promise<T | null> {
  try { return await fn(); } catch (e: any) { console.warn(`[MLB-Adv] ${label}: ${e?.message}`); return null; }
}
async function getJson(url: string, timeout = 15000): Promise<any> {
  const r = await axios.get(url, { timeout, headers: { "User-Agent": UA, Accept: "application/json" } });
  return r.data;
}
async function mapLimit<T, R>(xs: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, xs.length) }, async () => {
    while (i < xs.length) { const k = i++; out[k] = await fn(xs[k]); }
  }));
  return out;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
const n = (v: any): number | null => {
  if (v == null) return null;
  const s = String(v).trim();
  if (s === "" || s.toLowerCase() === "nan" || s === "null") return null;
  const x = parseFloat(s);
  return Number.isFinite(x) ? x : null;
};
const r1 = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const nameFlip = (raw?: string | null) => {
  if (!raw) return null;
  const [last, first] = raw.split(",").map(s => s.trim());
  return first ? `${first} ${last}` : raw;
};
function etToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
const currentSeason = () => Number(etToday().slice(0, 4));
const addDays = (iso: string, d: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
function pctRank(values: number[], value: number | null): number | null {
  if (value == null || !values.length) return null;
  const below = values.filter(v => v < value).length;
  const eq = values.filter(v => v === value).length;
  return Math.round(((below + eq / 2) / values.length) * 100);
}
function parseSeason(raw: unknown): number | "auto" {
  const y = parseInt(String(raw ?? "auto"), 10);
  return Number.isFinite(y) && y >= 2015 && y <= currentSeason() + 1 ? y : "auto";
}
async function savantCsv(path: string, ttl = 6 * H): Promise<Row[]> {
  return cached(`csv:${path}`, ttl, async () => {
    const r = await axios.get(`${SAVANT}${path}`, { timeout: 30000, headers: { "User-Agent": UA, Accept: "text/csv,*/*" }, responseType: "text" });
    return parseSavantCsv(String(r.data));
  });
}

// ─── MLB Stats API: season dates, people, schedule ───────────────────────────
interface SeasonDates { season: number; regularSeasonStartDate: string; regularSeasonEndDate: string; postSeasonEndDate: string }
async function seasonDates(y: number): Promise<SeasonDates | null> {
  return cached(`season:${y}`, 24 * H, async () => {
    const d = await getJson(`${MLB}/seasons/${y}?sportId=1`);
    const s = d?.seasons?.[0];
    return s ? { season: y, regularSeasonStartDate: s.regularSeasonStartDate, regularSeasonEndDate: s.regularSeasonEndDate, postSeasonEndDate: s.postSeasonEndDate ?? s.seasonEndDate } : null;
  });
}
/** Latest season whose regular season has started (so the offseason keeps showing the season that just ended). */
async function latestPlayedSeason(): Promise<number> {
  const cy = currentSeason();
  const sd = await safe(() => seasonDates(cy), "season dates");
  return sd && etToday() >= sd.regularSeasonStartDate ? cy : cy - 1;
}
async function person(id: string) {
  return cached(`person:${id}`, 6 * H, async () => {
    const d = await getJson(`${MLB}/people/${id}?hydrate=currentTeam`);
    const p = d?.people?.[0];
    return p ? { id: String(p.id), name: p.fullName as string, bats: p.batSide?.code as string | undefined, throws: p.pitchHand?.code as string | undefined, teamId: p.currentTeam?.id as number | undefined, teamName: p.currentTeam?.name as string | undefined } : null;
  });
}
async function teamInfo(teamId: number) {
  return cached(`team:${teamId}`, 24 * H, async () => {
    const d = await getJson(`${MLB}/teams/${teamId}`);
    const t = d?.teams?.[0];
    return t ? { id: t.id as number, name: t.name as string, abbr: t.abbreviation as string, venueId: t.venue?.id as number, venueName: t.venue?.name as string } : null;
  });
}
/** Team schedule with officials + probable pitchers for a date window. */
async function teamSchedule(teamId: number, start: string, end: string, ttl = 30 * 60 * 1000) {
  return cached(`sched:${teamId}:${start}:${end}`, ttl, async () => {
    const d = await getJson(`${MLB}/schedule?sportId=1&teamId=${teamId}&startDate=${start}&endDate=${end}&gameType=R,F,D,L,W&hydrate=officials,probablePitcher`);
    const games: any[] = [];
    for (const day of d?.dates ?? []) for (const g of day.games ?? []) games.push(g);
    return games;
  });
}
const hpUmp = (g: any): { id: number; name: string } | null => {
  const o = (g?.officials ?? []).find((x: any) => x.officialType === "Home Plate");
  return o?.official ? { id: o.official.id, name: o.official.fullName } : null;
};
const isFinal = (g: any) => String(g?.status?.abstractGameState ?? "").toLowerCase() === "final";
const gameSummary = (g: any, teamId: number) => {
  const home = g.teams?.home?.team?.id === teamId;
  const opp = home ? g.teams?.away : g.teams?.home;
  return {
    gamePk: g.gamePk as number, date: String(g.officialDate ?? g.gameDate ?? "").slice(0, 10), gameDate: g.gameDate ?? null,
    home, opponent: opp?.team?.name ?? null, venueId: g.venue?.id ?? null, venue: g.venue?.name ?? null, final: isFinal(g),
    probableOpp: opp?.probablePitcher ? { id: String(opp.probablePitcher.id), name: opp.probablePitcher.fullName } : null,
    probableOwn: (home ? g.teams?.home : g.teams?.away)?.probablePitcher?.id ?? null,
  };
};
/** Next scheduled game in the next week, else the team's most recent final game this season or last. */
async function contextGame(teamId: number, opts: { pitcherId?: string } = {}) {
  const today = etToday();
  const upcoming = (await safe(() => teamSchedule(teamId, today, addDays(today, 7)), "upcoming schedule")) ?? [];
  const pending = upcoming.filter(g => !isFinal(g));
  let next = pending[0] ?? null;
  if (opts.pitcherId) {
    const own = pending.find(g => String(gameSummary(g, teamId).probableOwn) === opts.pitcherId);
    if (own) next = own;
  }
  if (next) return { kind: "next" as const, game: next };
  const y = await latestPlayedSeason();
  const sd = await safe(() => seasonDates(y), "season dates");
  const start = sd?.regularSeasonStartDate ?? `${y}-03-01`;
  const end = today < (sd?.postSeasonEndDate ?? `${y}-11-30`) ? today : (sd?.postSeasonEndDate ?? `${y}-11-30`);
  const past = ((await safe(() => teamSchedule(teamId, start, end, 6 * H), "season schedule")) ?? []).filter(isFinal);
  let last = past[past.length - 1] ?? null;
  if (opts.pitcherId) {
    // Prefer his last start when we know it (probable pitcher stays on the final game record).
    const mine = [...past].reverse().find(g => String(gameSummary(g, teamId).probableOwn) === opts.pitcherId);
    if (mine) last = mine;
  }
  return last ? { kind: "last" as const, game: last } : null;
}

// ═════════════════════════════════════════════════════════════════════════════
// 1. PARK FACTORS (Statcast)
// ═════════════════════════════════════════════════════════════════════════════
const PARK_STATS = ["index_runs", "index_hr", "index_hits", "index_1b", "index_2b", "index_3b", "index_woba", "index_xwobacon", "index_wobacon", "index_hardhit", "index_so", "index_bb", "index_obp", "index_bacon"] as const;
type ParkSide = Record<string, number | null> & { pa: number | null };

async function parkFactorRows(year: number, side: "L" | "R" | "", rolling: 1 | 3): Promise<any[]> {
  return cached(`park:${year}:${side}:${rolling}`, 24 * H, async () => {
    const url = `${SAVANT}/leaderboard/statcast-park-factors?type=year&year=${year}&batSide=${side}&stat=index_wOBA&condition=All&rolling=${rolling}&parks=mlb`;
    const r = await axios.get(url, { timeout: 30000, headers: { "User-Agent": UA }, responseType: "text" });
    const m = String(r.data).match(/var data\s*=\s*(\[[\s\S]*?\]);/);
    if (!m) throw new Error("park factor data block not found");
    return JSON.parse(m[1]);
  });
}
async function parkFactors(year: number, rolling: 1 | 3) {
  return cached(`parks:${year}:${rolling}`, 24 * H, async () => {
    const [all, L, R] = await Promise.all([parkFactorRows(year, "", rolling), parkFactorRows(year, "L", rolling), parkFactorRows(year, "R", rolling)]);
    if (all.length < 20) return null;
    const pick = (row: any): ParkSide => {
      const o: any = { pa: n(row?.n_pa) };
      for (const k of PARK_STATS) o[k.replace("index_", "")] = n(row?.[k]);
      return o;
    };
    const byVenue = (rows: any[]) => new Map(rows.map(r => [String(r.venue_id), r]));
    const mL = byVenue(L), mR = byVenue(R);
    const parks = all.map(r => ({
      venueId: Number(r.venue_id), venue: r.venue_name as string, team: r.name_display_club as string, teamId: Number(r.main_team_id),
      yearRange: r.year_range as string,
      all: pick(r), L: mL.has(String(r.venue_id)) ? pick(mL.get(String(r.venue_id))) : null, R: mR.has(String(r.venue_id)) ? pick(mR.get(String(r.venue_id))) : null,
    }));
    return { year, rolling, yearRange: all[0]?.year_range ?? String(year), parks };
  });
}
async function parkModule(req: number | "auto", rolling: 1 | 3) {
  const cy = currentSeason();
  for (const y of req === "auto" ? [cy, cy - 1] : [req]) {
    const pf = await safe(() => parkFactors(y, rolling), `park factors ${y}`);
    if (!pf) continue;
    const parks = pf.parks;
    const top = (side: "all" | "L" | "R", key: string, dir = 1) => [...parks].filter(p => p[side]?.[key] != null).sort((a, b) => dir * ((b[side]![key] as number) - (a[side]![key] as number)))[0] ?? null;
    const hrGap = [...parks].filter(p => p.L?.hr != null && p.R?.hr != null).sort((a, b) => Math.abs(b.L!.hr! - b.R!.hr!) - Math.abs(a.L!.hr! - a.R!.hr!))[0] ?? null;
    return {
      season: y, resolvedAutomatically: req === "auto", updatedAt: new Date().toISOString(), source: "Baseball Savant (Statcast park factors)",
      rolling, yearRange: pf.yearRange,
      summary: {
        parks: parks.length,
        topRuns: top("all", "runs"), lowRuns: top("all", "runs", -1),
        topHrL: top("L", "hr"), topHrR: top("R", "hr"), lowHr: top("all", "hr", -1),
        biggestHrSplit: hrGap ? { venue: hrGap.venue, team: hrGap.team, L: hrGap.L!.hr, R: hrGap.R!.hr } : null,
      },
      parks,
    };
  }
  throw new Error("Unable to load Statcast park factors");
}

/** Park card for a hitter: tonight's venue (or home park in the offseason), factors for his side of the plate. */
async function hitterParkCard(id: string, statcastStand?: string | null) {
  const p = await person(id);
  if (!p?.teamId) return null;
  const team = await safe(() => teamInfo(p.teamId!), "team");
  const ctx = await safe(() => contextGame(p.teamId!), "context game");
  const today = etToday();
  const next = ctx?.kind === "next" ? gameSummary(ctx.game, p.teamId) : null;
  const venueId = next?.venueId ?? team?.venueId ?? null;
  const y = await latestPlayedSeason();
  const pf = (await safe(() => parkFactors(y, 3), "park factors 3yr")) ?? (await safe(() => parkFactors(y, 1), "park factors 1yr"));
  if (!pf || venueId == null) return null;
  const park = pf.parks.find(x => x.venueId === Number(venueId));
  // Switch hitters bat opposite the probable starter's hand when known.
  let side: "L" | "R" | "S" = (p.bats as any) === "L" ? "L" : (p.bats as any) === "S" ? "S" : "R";
  let sideNote: string | null = null;
  if (side === "S" && next?.probableOpp) {
    const opp = await safe(() => person(next.probableOpp!.id), "opp pitcher");
    if (opp?.throws) { side = opp.throws === "L" ? "R" : "L"; sideNote = `Switch hitter, batting ${side === "L" ? "left" : "right"}-handed vs ${next.probableOpp.name} (${opp.throws}HP)`; }
  }
  const rankOf = (s: "L" | "R" | "all", key: string) => {
    const vals = pf.parks.map(x => x[s]?.[key]).filter((v): v is number => v != null);
    const v = park?.[s]?.[key];
    return v == null ? null : 1 + vals.filter(x => x > v).length;
  };
  const sideData = (s: "L" | "R") => park?.[s] ? { side: s, ...park[s], hrRank: rankOf(s, "hr"), runsRank: rankOf(s, "runs") } : null;
  return {
    venue: park?.venue ?? next?.venue ?? team?.venueName ?? null, venueId, team: team?.name ?? p.teamName ?? null,
    basis: next ? (next.date === today ? "tonight" : "next game") : "home park",
    game: next ? { date: next.date, opponent: next.opponent, home: next.home } : null,
    bats: p.bats ?? statcastStand ?? null, sideNote,
    yearRange: park?.yearRange ?? pf.yearRange, rolling: pf.rolling,
    found: !!park,
    sides: side === "S" ? [sideData("L"), sideData("R")].filter(Boolean) : [sideData(side)].filter(Boolean),
    all: park ? { ...park.all, hrRank: rankOf("all", "hr"), runsRank: rankOf("all", "runs") } : null,
    parks: pf.parks.length,
  };
}

// ═════════════════════════════════════════════════════════════════════════════
// 2. UMPIRES (UmpScorecards + MLB Stats API)
// ═════════════════════════════════════════════════════════════════════════════
async function umpSeasonGames(y: number): Promise<any[]> {
  const sd = await safe(() => seasonDates(y), "season dates");
  const start = sd?.regularSeasonStartDate ?? `${y}-03-01`;
  const end = sd?.postSeasonEndDate ?? `${y}-11-15`;
  const done = etToday() > end;
  return cached(`umpgames:${y}`, done ? 7 * 24 * H : 6 * H, async () => {
    const d = await getJson(`${UMP}/games?startDate=${start}&endDate=${end}`, 45000);
    return (d?.rows ?? []).filter((g: any) => !g.failed && g.umpire);
  });
}
async function umpSeasonTotals(y: number): Promise<any[]> {
  const sd = await safe(() => seasonDates(y), "season dates");
  const start = sd?.regularSeasonStartDate ?? `${y}-03-01`;
  const end = sd?.postSeasonEndDate ?? `${y}-11-15`;
  return cached(`umptotals:${y}`, etToday() > end ? 7 * 24 * H : 6 * H, async () => {
    const d = await getJson(`${UMP}/umpires?startDate=${start}&endDate=${end}`, 45000);
    return d?.rows ?? [];
  });
}
/** Box score K / BB / PA for one game (both teams). Finals never change, so cache for a week. */
async function gameKbb(gamePk: number): Promise<{ k: number; bb: number; pa: number } | null> {
  return cached(`kbb:${gamePk}`, 7 * 24 * H, async () => {
    const d = await getJson(`${MLB}/game/${gamePk}/boxscore`);
    let k = 0, bb = 0, pa = 0;
    for (const side of ["home", "away"]) {
      const b = d?.teams?.[side]?.teamStats?.batting ?? {};
      k += b.strikeOuts ?? 0; bb += b.baseOnBalls ?? 0; pa += b.plateAppearances ?? 0;
    }
    return pa ? { k, bb, pa } : null;
  });
}
async function leagueKbb(y: number) {
  return cached(`lgkbb:${y}`, 12 * H, async () => {
    const d = await getJson(`${MLB}/teams/stats?season=${y}&group=hitting&stats=season&sportId=1&gameType=R`);
    let k = 0, bb = 0, pa = 0;
    for (const s of d?.stats?.[0]?.splits ?? []) { k += s.stat?.strikeOuts ?? 0; bb += s.stat?.baseOnBalls ?? 0; pa += s.stat?.plateAppearances ?? 0; }
    return pa ? { kPct: r1((k / pa) * 100), bbPct: r1((bb / pa) * 100) } : null;
  });
}
function aggregateUmp(games: any[]) {
  const g = games.filter(x => x.called_pitches);
  const sum = (f: (x: any) => number) => g.reduce((s, x) => s + (Number(f(x)) || 0), 0);
  const called = sum(x => x.called_pitches), correct = sum(x => x.called_correct), xCorrect = sum(x => x.x_correct_calls);
  const challenged = sum(x => x.n_challenged), overturned = sum(x => x.n_overturned);
  const hitterFavor = g.length ? sum(x => (x.home_batter_impact ?? 0) + (x.away_batter_impact ?? 0)) / g.length : null;
  return {
    games: g.length, calledPitches: called,
    accuracy: called ? r1((correct / called) * 100, 1) : null,
    expectedAccuracy: called ? r1((xCorrect / called) * 100, 1) : null,
    aboveExpected: called ? r1(((correct - xCorrect) / called) * 100, 2) : null,
    consistency: g.length ? r1(g.reduce((s, x) => s + (x.consistency ?? 0) * x.called_pitches, 0) / called, 1) : null,
    runImpact: g.length ? r1(sum(x => x.total_run_impact) / g.length, 2) : null,
    hitterFavor: r1(hitterFavor, 2), // + = calls added runs for hitters per game, − = pitcher-friendly
    challenges: challenged, overturned, overturnPct: challenged ? r1((overturned / challenged) * 100, 0) : null,
    challengesPerGame: g.length ? r1(challenged / g.length, 1) : null,
  };
}
async function umpireCard(name: string, gameSeason: number) {
  for (const y of [gameSeason, gameSeason - 1]) {
    const games = (await safe(() => umpSeasonGames(y), `ump games ${y}`)) ?? [];
    const mine = games.filter(g => g.umpire === name && g.type !== "S");
    if (mine.length < 3) continue;
    const agg = aggregateUmp(mine);
    const everyone = new Map<string, any[]>();
    for (const g of games) { if (!everyone.has(g.umpire)) everyone.set(g.umpire, []); everyone.get(g.umpire)!.push(g); }
    const peers = Array.from(everyone.values()).filter(x => x.length >= 10).map(aggregateUmp);
    const lgAcc = peers.length ? r1(peers.reduce((s, x) => s + (x.accuracy ?? 0), 0) / peers.length, 1) : null;
    const lgOver = (() => { const c = peers.reduce((s, x) => s + x.challenges, 0); const o = peers.reduce((s, x) => s + x.overturned, 0); return c ? r1((o / c) * 100, 0) : null; })();
    // K% / BB% in his games from box scores (latest 40 plate games).
    const sample = [...mine].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 40);
    const kbb = (await mapLimit(sample, 6, g => safe(() => gameKbb(g.game_pk), "kbb"))).filter(Boolean) as Array<{ k: number; bb: number; pa: number }>;
    const tot = kbb.reduce((s, x) => ({ k: s.k + x.k, bb: s.bb + x.bb, pa: s.pa + x.pa }), { k: 0, bb: 0, pa: 0 });
    const lg = await safe(() => leagueKbb(y), "league kbb");
    return {
      name, season: y, ...agg,
      accuracyPctl: pctRank(peers.map(x => x.aboveExpected ?? 0), agg.aboveExpected),
      favorPctl: pctRank(peers.map(x => x.hitterFavor ?? 0), agg.hitterFavor),
      league: { accuracy: lgAcc, overturnPct: lgOver, kPct: lg?.kPct ?? null, bbPct: lg?.bbPct ?? null, umpires: peers.length },
      kPct: tot.pa ? r1((tot.k / tot.pa) * 100) : null, bbPct: tot.pa ? r1((tot.bb / tot.pa) * 100) : null, kbbGames: kbb.length,
      lean: agg.hitterFavor == null ? "Neutral" : agg.hitterFavor >= 0.15 ? "Hitter-friendly" : agg.hitterFavor <= -0.15 ? "Pitcher-friendly" : "Neutral",
    };
  }
  return { name, season: gameSeason, games: 0 };
}
async function umpireForTeam(teamId: number, pitcherId?: string) {
  const ctx = await safe(() => contextGame(teamId, { pitcherId }), "umpire context");
  if (!ctx) return null;
  const s = gameSummary(ctx.game, teamId);
  const ump = hpUmp(ctx.game);
  const base = { basis: ctx.kind, game: { date: s.date, opponent: s.opponent, home: s.home, venue: s.venue, gamePk: s.gamePk } };
  if (!ump) return { ...base, assigned: false, note: "Plate umpire assignments are usually posted on game day." };
  const card = await safe(() => umpireCard(ump.name, Number(s.date.slice(0, 4))), "umpire card");
  return { ...base, assigned: true, umpire: card ?? { name: ump.name, games: 0 } };
}
async function umpireModule(req: number | "auto") {
  const cy = currentSeason();
  for (const y of req === "auto" ? [cy, cy - 1] : [req]) {
    const games = (await safe(() => umpSeasonGames(y), `ump games ${y}`)) ?? [];
    if (games.length < 100) continue;
    const by = new Map<string, any[]>();
    for (const g of games.filter(x => x.type !== "S")) { if (!by.has(g.umpire)) by.set(g.umpire, []); by.get(g.umpire)!.push(g); }
    const rows = Array.from(by.entries()).map(([name, gs]) => ({ name, ...aggregateUmp(gs) })).filter(r => r.games >= 5)
      .sort((a, b) => (b.aboveExpected ?? -9) - (a.aboveExpected ?? -9));
    const lgKbb = await safe(() => leagueKbb(y), "league kbb");
    const q = rows.filter(r => r.games >= 10);
    const avg = (f: (r: any) => number | null) => { const v = q.map(f).filter((x): x is number => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const sortBy = (f: (r: any) => number) => [...q].sort((a, b) => f(b) - f(a))[0] ?? null;
    const lgCh = q.reduce((s, r) => s + r.challenges, 0), lgOv = q.reduce((s, r) => s + r.overturned, 0);
    return {
      season: y, resolvedAutomatically: req === "auto", updatedAt: new Date().toISOString(), source: "UmpScorecards · MLB Stats API",
      summary: {
        umpires: rows.length, games: games.length,
        leagueAccuracy: r1(avg(r => r.accuracy), 1), leagueRunImpact: r1(avg(r => r.runImpact), 2),
        leagueOverturnPct: lgCh ? r1((lgOv / lgCh) * 100, 0) : null, leagueKPct: lgKbb?.kPct ?? null, leagueBBPct: lgKbb?.bbPct ?? null,
        mostAccurate: sortBy(r => r.aboveExpected ?? -9), leastAccurate: sortBy(r => -(r.aboveExpected ?? 9)),
        mostHitterFriendly: sortBy(r => r.hitterFavor ?? -9), mostPitcherFriendly: sortBy(r => -(r.hitterFavor ?? 9)),
        mostOverturned: [...q].filter(r => r.challenges >= 15).sort((a, b) => (b.overturnPct ?? 0) - (a.overturnPct ?? 0))[0] ?? null,
      },
      rows,
    };
  }
  throw new Error("Unable to load UmpScorecards data");
}

// ═════════════════════════════════════════════════════════════════════════════
// 3. BULLPEN FATIGUE (MLB Stats API box scores)
// ═════════════════════════════════════════════════════════════════════════════
async function boxPitching(gamePk: number, final: boolean) {
  return cached(`boxp:${gamePk}`, final ? 7 * 24 * H : 10 * 60 * 1000, async () => {
    const d = await getJson(`${MLB}/game/${gamePk}/boxscore`);
    const side = (s: "home" | "away") => {
      const t = d?.teams?.[s];
      const ids: number[] = t?.pitchers ?? [];
      return {
        teamId: t?.team?.id as number, abbr: t?.team?.abbreviation as string | undefined, name: t?.team?.name as string,
        pitchers: ids.map((id, i) => {
          const p = t?.players?.[`ID${id}`];
          const st = p?.stats?.pitching ?? {};
          return { id, name: p?.person?.fullName as string, starter: i === 0, pitches: Number(st.numberOfPitches ?? st.pitchesThrown ?? 0), ip: st.inningsPitched ?? "0.0", hand: null as string | null };
        }),
      };
    };
    return { home: side("home"), away: side("away") };
  });
}
async function teamAbbrs(): Promise<Map<number, { abbr: string; name: string }>> {
  return cached(`teams:all`, 24 * H, async () => {
    const d = await getJson(`${MLB}/teams?sportId=1`);
    return new Map((d?.teams ?? []).map((t: any) => [t.id, { abbr: t.abbreviation, name: t.name }]));
  });
}
async function bullpenModule() {
  const today = etToday();
  const cy = currentSeason();
  const sdNow = await safe(() => seasonDates(cy), "season dates");
  let ref = today, mode: "live" | "offseason" = "live", refSeason = cy;
  const inSeason = sdNow && today >= sdNow.regularSeasonStartDate && today <= sdNow.postSeasonEndDate;
  if (!inSeason) {
    mode = "offseason";
    refSeason = sdNow && today > sdNow.postSeasonEndDate ? cy : cy - 1;
    const sd = await safe(() => seasonDates(refSeason), "season dates");
    ref = sd?.regularSeasonEndDate ?? `${refSeason}-09-28`;
  }
  return cached(`bullpen:${ref}`, mode === "live" ? 15 * 60 * 1000 : 24 * H, async () => {
    const days = [4, 3, 2, 1, 0].map(k => addDays(ref, -k));
    const sched = await getJson(`${MLB}/schedule?sportId=1&startDate=${days[0]}&endDate=${days[4]}&gameType=R,F,D,L,W`);
    const games: Array<{ gamePk: number; date: string; final: boolean; live: boolean }> = [];
    for (const d of sched?.dates ?? []) for (const g of d.games ?? []) {
      const st = String(g.status?.abstractGameState ?? "").toLowerCase();
      if (st === "final" || st === "live") games.push({ gamePk: g.gamePk, date: String(g.officialDate ?? d.date), final: st === "final", live: st === "live" });
    }
    const boxes = await mapLimit(games, 8, async g => ({ g, box: await safe(() => boxPitching(g.gamePk, g.final), `box ${g.gamePk}`) }));
    const names = await safe(() => teamAbbrs(), "teams");
    const teams = new Map<number, { teamId: number; abbr: string; name: string; games: Record<string, number>; arms: Map<number, any> }>();
    for (const { g, box } of boxes) {
      if (!box) continue;
      for (const side of [box.home, box.away]) {
        if (!side?.teamId) continue;
        const meta = names?.get(side.teamId);
        if (!teams.has(side.teamId)) teams.set(side.teamId, { teamId: side.teamId, abbr: meta?.abbr ?? side.abbr ?? "", name: meta?.name ?? side.name, games: {}, arms: new Map() });
        const t = teams.get(side.teamId)!;
        t.games[g.date] = (t.games[g.date] ?? 0) + 1;
        for (const p of side.pitchers) {
          if (p.starter) continue;
          if (!t.arms.has(p.id)) t.arms.set(p.id, { id: p.id, name: p.name, days: Object.fromEntries(days.map(d => [d, 0])), apps: 0 });
          const a = t.arms.get(p.id);
          a.days[g.date] = (a.days[g.date] ?? 0) + p.pitches;
          a.apps += 1;
        }
      }
    }
    const [d1, d2, d3] = [days[4], days[3], days[2]]; // most recent first
    const out = Array.from(teams.values()).map(t => {
      const arms = Array.from(t.arms.values()).map(a => {
        const last3 = [d1, d2, d3].reduce((s, d) => s + (a.days[d] ?? 0), 0);
        const used = days.filter(d => (a.days[d] ?? 0) > 0).length;
        const b2b = (a.days[d1] ?? 0) > 0 && (a.days[d2] ?? 0) > 0;
        const heavy = (a.days[d1] ?? 0) >= 30 || (a.days[d2] ?? 0) >= 30;
        const threeOfFour = days.slice(1).filter(d => (a.days[d] ?? 0) > 0).length >= 3;
        const status = b2b || threeOfFour || (a.days[d1] ?? 0) >= 30 ? "Unavailable" : heavy || (a.days[d1] ?? 0) >= 20 || last3 >= 40 ? "Limited" : "Available";
        return { ...a, total: days.reduce((s, d) => s + (a.days[d] ?? 0), 0), last3, used, flags: { b2b, heavy, threeOfFour }, status };
      }).sort((a, b) => b.total - a.total);
      const total = arms.reduce((s, a) => s + a.total, 0);
      const last3 = arms.reduce((s, a) => s + a.last3, 0);
      const avail = arms.filter(a => a.status === "Available").length;
      const limited = arms.filter(a => a.status === "Limited").length;
      const unavailable = arms.filter(a => a.status === "Unavailable").length;
      // Freshness score 0-100: share of used arms fully available, minus heavy recent workload.
      const fresh = arms.length ? Math.max(0, Math.min(100, Math.round((avail + limited * 0.5) / arms.length * 100 - Math.max(0, last3 - 120) / 4))) : null;
      return { teamId: t.teamId, abbr: t.abbr, name: t.name, games: days.map(d => t.games[d] ?? 0), arms, total, last3, available: avail, limited, unavailable, freshness: fresh };
    }).sort((a, b) => (a.freshness ?? 101) - (b.freshness ?? 101));
    const most = [...out].sort((a, b) => b.last3 - a.last3)[0] ?? null;
    return {
      season: refSeason, resolvedAutomatically: true, mode, refDate: ref, days, updatedAt: new Date().toISOString(), source: "MLB Stats API box scores",
      summary: {
        teams: out.length, games: games.length,
        mostTaxed: most ? { abbr: most.abbr, name: most.name, last3: most.last3, unavailable: most.unavailable } : null,
        freshest: out[out.length - 1] ? { abbr: out[out.length - 1].abbr, name: out[out.length - 1].name, freshness: out[out.length - 1].freshness } : null,
        unavailableArms: out.reduce((s, t) => s + t.unavailable, 0),
        leagueLast3: out.length ? Math.round(out.reduce((s, t) => s + t.last3, 0) / out.length) : null,
      },
      teams: out,
    };
  });
}

// ═════════════════════════════════════════════════════════════════════════════
// 4. PITCH MOVEMENT (player view) + 5. ARM ANGLE
// ═════════════════════════════════════════════════════════════════════════════
async function movementRows(y: number) {
  return savantCsv(`/leaderboard/pitch-movement?year=${y}&team=&min=0&pitch_type=ALL&hand=&x=diff_x_hidden&z=diff_z_hidden&csv=true`);
}
/** Savant reports pitcher_break_x as a magnitude; league_break_x carries the direction (negative = arm side). */
const armSideHb = (r: Row) => { const mag = n(r.pitcher_break_x), lx = n(r.league_break_x); return mag == null ? null : (lx != null && lx > 0 ? -mag : mag); };
async function pitchMovement(id: string) {
  const cy = currentSeason();
  for (const y of [cy, cy - 1]) {
    const rows = (await safe(() => movementRows(y), `movement ${y}`)) ?? [];
    const mine = rows.filter(r => r.pitcher_id === id);
    if (!mine.length) continue;
    const hand = mine[0].pitch_hand || "R";
    // League average by pitch type for the same throwing hand, weighted by pitches thrown.
    const lg = new Map<string, { w: number; z: number; x: number; v: number }>();
    for (const r of rows) {
      if ((r.pitch_hand || "R") !== hand) continue;
      const w = n(r.pitches_thrown) ?? 0, z = n(r.pitcher_break_z_induced), x = armSideHb(r), v = n(r.avg_speed);
      if (!w || z == null || x == null || v == null) continue;
      const a = lg.get(r.pitch_type) ?? { w: 0, z: 0, x: 0, v: 0 };
      a.w += w; a.z += z * w; a.x += x * w; a.v += v * w;
      lg.set(r.pitch_type, a);
    }
    // hb is in inches with arm side positive and glove side negative (the same for RHP and LHP).
    const pitches = mine.map(r => {
      const a = lg.get(r.pitch_type);
      const ivb = n(r.pitcher_break_z_induced), hb = armSideHb(r);
      const lgIvb = a ? a.z / a.w : null, lgHb = a ? a.x / a.w : null;
      return {
        type: r.pitch_type, name: r.pitch_type_name || r.pitch_type, velo: r1(n(r.avg_speed)), usage: r1((n(r.pitch_per) ?? 0) * 100), pitches: n(r.pitches_thrown),
        ivb: r1(ivb), hb: r1(hb), lgIvb: r1(lgIvb), lgHb: r1(lgHb), lgVelo: a ? r1(a.v / a.w) : null,
        ivbVsAvg: ivb != null && lgIvb != null ? r1(ivb - lgIvb) : null, hbVsAvg: hb != null && lgHb != null ? r1(Math.abs(hb) - Math.abs(lgHb)) : null,
        pctRankZ: n(r.percent_rank_diff_z) != null ? Math.round(n(r.percent_rank_diff_z)! * 100) : null,
        pctRankX: n(r.percent_rank_diff_x) != null ? Math.round(n(r.percent_rank_diff_x)! * 100) : null,
      };
    }).sort((a, b) => (b.usage ?? 0) - (a.usage ?? 0));
    return { season: y, hand, name: nameFlip(mine[0]["last_name, first_name"]), pitches };
  }
  return null;
}

async function armRows(y: number) {
  return savantCsv(`/leaderboard/pitcher-arm-angles?season=${y}&min=1&csv=true`);
}
const slotOf = (a: number) => a < 0 ? "Submarine" : a < 15 ? "Sidearm" : a < 30 ? "Low three-quarter" : a < 45 ? "Three-quarter" : a < 60 ? "High three-quarter" : "Over the top";
export async function armAngle(id: string) {
  return cached(`arm:${id}`, 6 * H, async () => {
    const cy = currentSeason();
    for (const y of [cy, cy - 1]) {
      const rows = (await safe(() => armRows(y), `arm ${y}`)) ?? [];
      const me = rows.find(r => r.pitcher === id);
      if (!me) continue;
      const angle = n(me.ball_angle);
      if (angle == null) continue;
      const hand = me.pitch_hand || "R";
      const q = rows.filter(r => (n(r.n_pitches) ?? 0) >= 250 && n(r.ball_angle) != null);
      const all = q.map(r => n(r.ball_angle)!);
      const same = q.filter(r => (r.pitch_hand || "R") === hand).map(r => n(r.ball_angle)!);
      const near = same.filter(a => Math.abs(a - angle) <= 5).length;
      const prev = (await safe(() => armRows(y - 1), `arm ${y - 1}`))?.find(r => r.pitcher === id);
      const prevAngle = n(prev?.ball_angle);
      const share = same.length ? r1((near / same.length) * 100, 0) : null;
      return {
        season: y, name: nameFlip(me.pitcher_name), hand, angle: r1(angle), slot: slotOf(angle), pitches: n(me.n_pitches),
        percentile: pctRank(all, angle), sameHandPercentile: pctRank(same, angle),
        prevSeason: prevAngle != null ? y - 1 : null, prevAngle: r1(prevAngle), change: prevAngle != null ? r1(angle - prevAngle) : null,
        leagueAvg: all.length ? r1(all.reduce((s, a) => s + a, 0) / all.length) : null,
        similarShare: share, rarity: share == null ? null : share < 12 ? "Rare slot" : share < 25 ? "Uncommon slot" : "Common slot",
        // Release & shoulder (feet, catcher's view, relative to pitcher's center) for the figure.
        release: { x: r1(n(me.relative_release_ball_x), 2), z: r1(n(me.release_ball_z), 2) },
        shoulder: { x: r1(n(me.relative_shoulder_x), 2), z: r1(n(me.shoulder_z), 2) },
        distribution: (() => { const bins = Array.from({ length: 10 }, (_, i) => ({ lo: i * 10 - 10, count: 0 })); for (const a of same) { const k = Math.max(0, Math.min(9, Math.floor((a + 10) / 10))); bins[k].count++; } return bins; })(),
      };
    }
    return null;
  });
}

// ═════════════════════════════════════════════════════════════════════════════
// Profiles + routes
// ═════════════════════════════════════════════════════════════════════════════
async function hitterAdvanced(id: string) {
  return cached(`adv:h:${id}`, 30 * 60 * 1000, async () => {
    const p = await safe(() => person(id), "person");
    const [park, umpire] = await Promise.all([
      safe(() => hitterParkCard(id), "park card"),
      p?.teamId ? safe(() => umpireForTeam(p.teamId!), "umpire") : Promise.resolve(null),
    ]);
    return { id, name: p?.name ?? null, bats: p?.bats ?? null, park, umpire, updatedAt: new Date().toISOString() };
  });
}
async function pitcherAdvanced(id: string) {
  return cached(`adv:p:${id}`, 30 * 60 * 1000, async () => {
    const p = await safe(() => person(id), "person");
    const [movement, arm, umpire] = await Promise.all([
      safe(() => pitchMovement(id), "movement"),
      safe(() => armAngle(id), "arm angle"),
      p?.teamId ? safe(() => umpireForTeam(p.teamId!, id), "umpire") : Promise.resolve(null),
    ]);
    return { id, name: p?.name ?? null, throws: p?.throws ?? null, movement, armAngle: arm, umpire, updatedAt: new Date().toISOString() };
  });
}

export function registerMlbAdvancedRoutes(app: Express): void {
  const idOk = (s: string) => /^\d{4,8}$/.test(s);
  app.get("/api/intel/mlb-advanced/hitter/:id", async (req, res) => {
    if (!idOk(req.params.id)) return res.status(400).json({ error: "MLBAM id must be numeric" });
    try { res.json(await hitterAdvanced(req.params.id)); }
    catch (e: any) { console.error("[MLB-Adv] hitter:", e?.message); res.status(500).json({ error: "Failed to load MLB context" }); }
  });
  app.get("/api/intel/mlb-advanced/pitcher/:id", async (req, res) => {
    if (!idOk(req.params.id)) return res.status(400).json({ error: "MLBAM id must be numeric" });
    try { res.json(await pitcherAdvanced(req.params.id)); }
    catch (e: any) { console.error("[MLB-Adv] pitcher:", e?.message); res.status(500).json({ error: "Failed to load MLB context" }); }
  });
  app.get("/api/intel/mlb-advanced/arm-angle/:id", async (req, res) => {
    if (!idOk(req.params.id)) return res.status(400).json({ error: "MLBAM id must be numeric" });
    try { res.json((await armAngle(req.params.id)) ?? { found: false }); }
    catch (e: any) { res.status(500).json({ error: e?.message ?? "Failed to load arm angle" }); }
  });
  app.get("/api/data-breakdown/mlb-park-factors", async (req, res) => {
    try { res.json(await parkModule(parseSeason(req.query.season), String(req.query.rolling ?? "3") === "1" ? 1 : 3)); }
    catch (e: any) { console.error("[DataBreakdown] mlb-park-factors:", e?.message); res.status(500).json({ error: e?.message ?? "Failed to load park factors" }); }
  });
  app.get("/api/data-breakdown/mlb-umpire-zones", async (req, res) => {
    try { res.json(await umpireModule(parseSeason(req.query.season))); }
    catch (e: any) { console.error("[DataBreakdown] mlb-umpire-zones:", e?.message); res.status(500).json({ error: e?.message ?? "Failed to load umpire data" }); }
  });
  app.get("/api/data-breakdown/mlb-bullpen-fatigue", async (_req, res) => {
    try { res.json(await bullpenModule()); }
    catch (e: any) { console.error("[DataBreakdown] mlb-bullpen-fatigue:", e?.message); res.status(500).json({ error: e?.message ?? "Failed to load bullpen data" }); }
  });
}
