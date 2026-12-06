/**
 * NFL — Draft Strategy Outcomes (Data Breakdown module).
 *
 * Real-league results from Sleeper 12-team, 1-QB, redraft, snake leagues that finished their
 * season. Finished seasons (2021-2025) were sampled once and ship as a compact summary
 * (server/data/draft-strategy.json: per-season sums by scoring format, draft-slot group and
 * build). New seasons are added automatically: once Sleeper reports a season over, the server
 * samples completed leagues from a stored pool of managers, aggregates them the same way and
 * saves the result to Postgres (ml_data_store) so it survives redeploys.
 */
import type { Express } from "express";
import axios from "axios";
import { db } from "./db";
import base from "./data/draft-strategy.json";

type Sums = [number, number, number, number, number, number, number]; // n, titles, playoffs, sumRank, sumPtsIdx, valueN, valueSum
interface SeasonBlock {
  cells: Record<string, Sums>;           // `${fmt}|${season}|${slot}|${build}`
  runs: { n: number; byRound: Record<string, number>[] };
  counts: { leagues: number; teams: number };
  board?: any;
}
const BASE: any = base;
const BUILDS: string[] = BASE.builds;
const ALL_BUILDS = ["All teams", ...BUILDS];
const SLOTS = ["1-4", "5-8", "9-12"];
const FMTS = ["ppr", "half", "std"];
const LIVE_KEY = "draft_strategy_live.json";
const SLEEPER = "https://api.sleeper.app/v1";

// ── Merge shipped seasons with any seasons added at runtime ──────────────────
let live: { seasons: Record<string, SeasonBlock>; updatedAt?: string; status?: string } = { seasons: {} };
let liveLoaded = false;
async function loadLive() {
  if (liveLoaded) return;
  liveLoaded = true;
  try {
    const row = await db.queryOne(`SELECT content FROM ml_data_store WHERE filename = $1`, [LIVE_KEY]);
    if (row?.content) live = JSON.parse(row.content);
  } catch { /* DB optional */ }
}
async function saveLive() {
  try {
    await db.query(
      `INSERT INTO ml_data_store (filename, content, updated_at) VALUES ($1, $2, NOW())
       ON CONFLICT (filename) DO UPDATE SET content = EXCLUDED.content, updated_at = NOW()`,
      [LIVE_KEY, JSON.stringify(live)],
    );
  } catch (e: any) { console.warn("[draft-strategy] save failed:", e.message); }
}
function allSeasons(): number[] {
  const s = new Set<number>(BASE.seasons);
  for (const k of Object.keys(live.seasons)) s.add(+k);
  return Array.from(s).sort((a, b) => a - b);
}
function cellsFor(season: number): Record<string, Sums> {
  const ls = live.seasons[String(season)];
  if (ls) return ls.cells;
  const out: Record<string, Sums> = {};
  for (const [k, v] of Object.entries(BASE.cells as Record<string, Sums>)) if (k.split("|")[1] === String(season)) out[k] = v;
  return out;
}
const add = (a: Sums, b: Sums): Sums => a.map((x, i) => x + b[i]) as Sums;
const ZERO = (): Sums => [0, 0, 0, 0, 0, 0, 0];
function sumFor(season: number, fmt: string, slot: string, build: string): Sums {
  const cells = cellsFor(season);
  let t = ZERO();
  for (const f of fmt === "all" ? FMTS : [fmt]) for (const s of slot === "all" ? SLOTS : [slot]) {
    const c = cells[`${f}|${season}|${s}|${build}`];
    if (c) t = add(t, c);
  }
  return t;
}
const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;
function stats(t: Sums) {
  const [n, ti, po, rk, pi, vn, vs] = t;
  if (!n) return { n: 0, titles: 0, title: null, playoff: null, missPlayoff: null, finish: null, ptsIdx: null, value: null };
  return { n, titles: ti, title: r2((100 * ti) / n), playoff: r1((100 * po) / n), missPlayoff: r1(100 - (100 * po) / n), finish: r2(rk / n), ptsIdx: r1(pi / n), value: vn ? r1(vs / vn) : null };
}

function summary(fmt: string, slot: string, range: string) {
  const seasons = allSeasons();
  const inRange = range === "all" ? seasons : range === "2023-2025" ? seasons.filter(s => s >= 2023 && s <= 2025) : seasons.filter(s => String(s) === range);
  const builds = ALL_BUILDS.map(b => {
    let tot = ZERO();
    const bySeason: Record<string, any> = {};
    for (const s of seasons) { const x = sumFor(s, fmt, slot, b); bySeason[s] = stats(x); if (inRange.includes(s)) tot = add(tot, x); }
    const bySlot: Record<string, any> = {};
    for (const sl of SLOTS) { let t = ZERO(); for (const s of inRange) t = add(t, sumFor(s, fmt, sl, b)); bySlot[sl] = stats(t); }
    return { build: b, def: BASE.definitions[b] ?? "Every drafted team", ...stats(tot), bySeason, bySlot };
  });
  // round-by-round position mix (PPR leagues)
  const runSeasons = inRange.length ? inRange : seasons;
  const runOf = (y: number) => live.seasons[String(y)]?.runs ?? BASE.runs[String(y)];
  const n = runSeasons.reduce((s, y) => s + (runOf(y)?.n ?? 0), 0);
  const mix = Array.from({ length: 6 }, (_, i) => {
    const o: Record<string, number> = {};
    for (const p of ["RB", "WR", "QB", "TE"]) {
      const c = runSeasons.reduce((s, y) => s + (runOf(y)?.byRound?.[i]?.[p] ?? 0), 0);
      o[p] = n ? r1((100 * c) / n) : 0;
    }
    return { round: i + 1, ...o };
  });
  const boardSeason = inRange.length === 1 ? inRange[0] : runSeasons[runSeasons.length - 1];
  const board = live.seasons[String(boardSeason)]?.board ?? BASE.boards[String(boardSeason)] ?? null;
  const counts: Record<string, any> = {};
  for (const s of seasons) counts[s] = live.seasons[String(s)]?.counts ?? BASE.counts[String(s)];
  const sample = inRange.reduce((acc, s) => ({ leagues: acc.leagues + (counts[s]?.leagues ?? 0), teams: acc.teams + (counts[s]?.teams ?? 0) }), { leagues: 0, teams: 0 });
  const fmtTeams = stats(inRange.reduce((t, s) => add(t, sumFor(s, fmt, slot, "All teams")), ZERO())).n;
  return {
    fmt, slot, range, seasons, inRange, baseline: BASE.baseline, counts, sample, fmtTeams, builds, mix, board,
    definitions: BASE.definitions, method: BASE.method,
    video: { source: "League Logs (TikTok)", window: "2023-2025", zeroRb: 6.2, zeroRbMissPlayoffs: 56, rbRb: 11.7, wrWr: 7.0,
      bySeason: { 2023: { wrWr: 9.8, rbRb: 6.7 }, 2024: { wrWr: 7.8, rbRb: 10.0 }, 2025: { wrWr: 5.2, rbRb: 14.2 } } },
    videoCheck: (["Zero RB", "RB-RB", "WR-WR"] as const).map(b => {
      const win = seasons.filter(y => y >= 2023 && y <= 2025);
      const tot = stats(win.reduce((t, y) => add(t, sumFor(y, "all", "all", b)), ZERO()));
      const per: Record<string, number | null> = {};
      for (const y of win) per[y] = stats(sumFor(y, "all", "all", b)).title;
      return { build: b, ours: tot.title, oursMissPlayoffs: tot.missPlayoff, n: tot.n, bySeason: per };
    }),
    live: { status: live.status ?? "idle", updatedAt: live.updatedAt ?? null, added: Object.keys(live.seasons) },
    source: "Sleeper public API (completed 12-team 1-QB redraft snake leagues)",
    updatedAt: live.updatedAt ?? "2026-12-05T00:00:00.000Z",
  };
}

// ── Runtime sampler for a newly finished season ──────────────────────────────
let lastCall = 0;
async function sget(path: string): Promise<any> {
  const wait = Math.max(0, lastCall + 260 - Date.now()); // ~4 requests/second
  lastCall = Date.now() + wait;
  if (wait) await new Promise(r => setTimeout(r, wait));
  try { const { data } = await axios.get(SLEEPER + path, { timeout: 15000 }); return data; } catch { return null; }
}
const qualifies = (l: any) => l && l.total_rosters === 12 && l.status === "complete" && (l.settings?.type ?? 0) === 0 && !l.settings?.best_ball &&
  (l.roster_positions || []).filter((p: string) => p === "QB").length === 1 && !(l.roster_positions || []).includes("SUPER_FLEX") && l.draft_id;
export function buildsOf(pos: (string | null)[]): string[] {
  const out: string[] = [];
  const combo = `${pos[0]}-${pos[1]}`;
  if (["RB-RB", "RB-WR", "WR-RB", "WR-WR"].includes(combo)) out.push(combo);
  const cnt = (n: number) => pos.slice(0, n).filter(p => p === "RB").length;
  if (cnt(3) === 0) out.push("Zero RB");
  if (cnt(2) === 1 && cnt(5) === 1) out.push("Hero RB");
  if (pos.slice(0, 3).includes("QB")) out.push("Early QB");
  if (pos.slice(0, 3).includes("TE")) out.push("Early TE");
  if (cnt(4) >= 3) out.push("Robust RB");
  return out;
}
async function sampleSeason(season: number, maxLeagues = 800): Promise<SeasonBlock | null> {
  const pool: string[] = [...BASE.userPool];
  const seenL = new Set<string>(), seenU = new Set<string>(pool);
  const leagues: any[] = [];
  for (let i = 0; i < pool.length && leagues.length < maxLeagues && i < 6000; i++) {
    const ls = await sget(`/user/${pool[i]}/leagues/nfl/${season}`);
    for (const l of Array.isArray(ls) ? ls : []) {
      if (seenL.has(l.league_id) || !qualifies(l)) continue;
      seenL.add(l.league_id);
      const [draft, picks, rosters, bracket] = [await sget(`/draft/${l.draft_id}`), await sget(`/draft/${l.draft_id}/picks`), await sget(`/league/${l.league_id}/rosters`), await sget(`/league/${l.league_id}/winners_bracket`)];
      if (!draft || draft.type !== "snake" || draft.status !== "complete" || !Array.isArray(picks) || picks.length < 120 || !Array.isArray(rosters) || !Array.isArray(bracket)) continue;
      const champ = bracket.find((m: any) => m.p === 1)?.w; if (!champ) continue;
      if (![4, 6, 7, 8].includes(l.settings?.playoff_teams)) continue;
      const playoff = new Set<number>(); for (const m of bracket) { if (typeof m.t1 === "number") playoff.add(m.t1); if (typeof m.t2 === "number") playoff.add(m.t2); }
      const rs = rosters.map((r: any) => ({ rid: r.roster_id, owner: r.owner_id, w: r.settings?.wins ?? 0, l: r.settings?.losses ?? 0, pts: (r.settings?.fpts ?? 0) + (r.settings?.fpts_decimal ?? 0) / 100 }));
      if (rs.filter((r: any) => r.pts > 0).length < 12) continue;
      leagues.push({ id: l.league_id, rec: l.scoring_settings?.rec ?? 0, rounds: draft.settings?.rounds, champ, playoff, rosters: rs, picks: picks.map((p: any) => [p.pick_no, p.round, p.draft_slot, p.roster_id, p.player_id, p.metadata?.position, `${p.metadata?.first_name ?? ""} ${p.metadata?.last_name ?? ""}`.trim()]) });
      for (const r of rs) if (r.owner && !seenU.has(r.owner)) { seenU.add(r.owner); pool.push(r.owner); }
      if (leagues.length >= maxLeagues) break;
    }
  }
  if (leagues.length < 100) return null;
  return aggregateSeason(season, leagues);
}
function aggregateSeason(season: number, leagues: any[]): SeasonBlock {
  const fmtOf = (rec: number) => (rec >= 1 ? "ppr" : rec >= 0.5 ? "half" : "std");
  const adpList = new Map<string, number[]>();
  for (const l of leagues) for (const p of l.picks) if (p[4]) { const a = adpList.get(p[4]) ?? []; a.push(p[0]); adpList.set(p[4], a); }
  const adp = new Map<string, number>(); adpList.forEach((v, k) => { if (v.length >= 5) adp.set(k, v.reduce((a, b) => a + b, 0) / v.length); });
  const cells: Record<string, Sums> = {};
  const runs = { n: 0, byRound: Array.from({ length: 6 }, () => ({ RB: 0, WR: 0, QB: 0, TE: 0 } as Record<string, number>)) };
  const teamsByLeague = new Map<string, any[]>();
  for (const l of leagues) {
    const byr = new Map<number, Map<number, any[]>>(); const slot = new Map<number, number>();
    for (const p of l.picks) { if (!byr.has(p[3])) byr.set(p[3], new Map()); byr.get(p[3])!.set(p[1], p); slot.set(p[3], p[2]); }
    const order = [...l.rosters].sort((a: any, b: any) => b.w - a.w || b.pts - a.pts); const rank = new Map(order.map((r: any, i: number) => [r.rid, i + 1]));
    const avg = l.rosters.reduce((s: number, r: any) => s + r.pts, 0) / l.rosters.length;
    const fmt = fmtOf(l.rec); const ts: any[] = [];
    for (const r of l.rosters) {
      const mine = byr.get(r.rid); const ds = slot.get(r.rid); if (!mine || !ds) continue;
      const pos = [1, 2, 3, 4, 5, 6].map(i => mine.get(i)?.[5] ?? null);
      const vals = [1, 2, 3, 4, 5].map(i => mine.get(i)).filter(p => p && adp.has(p[4])).map(p => adp.get(p![4])! - p![0]);
      const b = buildsOf(pos); const sl = ds <= 4 ? "1-4" : ds <= 8 ? "5-8" : "9-12";
      const row: Sums = [1, r.rid === l.champ ? 1 : 0, l.playoff.has(r.rid) ? 1 : 0, rank.get(r.rid) ?? 6, avg ? (100 * r.pts) / avg : 100, vals.length ? 1 : 0, vals.length ? vals.reduce((a, c) => a + c, 0) / vals.length : 0];
      for (const bb of ["All teams", ...b]) { const k = `${fmt}|${season}|${sl}|${bb}`; cells[k] = add(cells[k] ?? ZERO(), row); }
      if (fmt === "ppr") { runs.n++; pos.forEach((p, i) => { if (p && p in runs.byRound[i]) runs.byRound[i][p]++; }); }
      ts.push({ rid: r.rid, slot: ds, b, champ: r.rid === l.champ, w: r.w, l: r.l, pts: Math.round(r.pts * 10) / 10, rank: rank.get(r.rid), playoff: l.playoff.has(r.rid) });
    }
    teamsByLeague.set(l.id, ts);
  }
  for (const k of Object.keys(cells)) cells[k] = cells[k].map((x, i) => (i === 4 || i === 6 ? r1(x) : x)) as Sums;
  // sample board
  let board: any = null;
  for (const l of leagues) {
    if (l.rec < 1 || l.picks.length < 144) continue;
    const ts = teamsByLeague.get(l.id) ?? []; const ch = ts.find(t => t.champ); const z = ts.find(t => t.b.includes("Zero RB"));
    if (!ch || !z || !(ch.b.includes("RB-RB") || ch.b.includes("RB-WR"))) continue;
    const rounds = Math.min(l.rounds || 15, 15);
    const grid: any[][] = Array.from({ length: rounds }, () => Array(12).fill(null));
    for (const p of l.picks) if (p[1] <= rounds && p[2] >= 1 && p[2] <= 12) grid[p[1] - 1][p[2] - 1] = [p[5], p[6], p[0]];
    board = { season, fmt: "ppr", rounds, grid, managers: ts.map(t => ({ slot: t.slot, rid: t.rid, w: t.w, l: t.l, pts: t.pts, rank: t.rank, champ: t.champ, playoff: t.playoff, builds: t.b })).sort((a, b) => a.slot - b.slot), champSlot: ch.slot, zeroSlot: z.slot };
    break;
  }
  return { cells, runs, counts: { leagues: leagues.length, teams: leagues.length * 12 }, board };
}
let running = false;
async function refreshSeasons() {
  if (running) return;
  running = true;
  try {
    await loadLive();
    const state = await sget("/state/nfl");
    const cur = Number(state?.season); if (!cur) return;
    const lastDone = state?.season_type === "off" ? cur : cur - 1;
    const have = new Set(allSeasons());
    for (let s = Math.max(...BASE.seasons) + 1; s <= lastDone; s++) {
      if (have.has(s)) continue;
      live.status = `sampling ${s}`;
      console.log(`[draft-strategy] sampling completed Sleeper leagues for ${s}`);
      const block = await sampleSeason(s);
      if (block) { live.seasons[String(s)] = block; live.updatedAt = new Date().toISOString(); console.log(`[draft-strategy] added ${s}: ${block.counts.leagues} leagues`); }
      live.status = "idle";
      await saveLive();
    }
  } catch (e: any) { console.warn("[draft-strategy] refresh failed:", e.message); live.status = "idle"; }
  finally { running = false; }
}

export function registerDraftStrategyRoutes(app: Express) {
  app.get("/api/data-breakdown/nfl-draft-strategy", async (req, res) => {
    await loadLive();
    const fmt = ["ppr", "half", "std", "all"].includes(String(req.query.fmt)) ? String(req.query.fmt) : "ppr";
    const slot = ["all", ...SLOTS].includes(String(req.query.slot)) ? String(req.query.slot) : "all";
    const range = String(req.query.range ?? "all");
    res.set("Cache-Control", "public, max-age=600");
    res.json(summary(fmt, slot, range));
  });
  // Check once shortly after start, then weekly.
  setTimeout(() => { refreshSeasons(); }, 90 * 1000);
  setInterval(() => { refreshSeasons(); }, 7 * 24 * 60 * 60 * 1000);
}
