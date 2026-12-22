/**
 * NFL prop model v2 replay (Prop Rules Fix Plan, Phase 2, item 3). Owner-only research: nothing here
 * changes a pick, a grade, a log entry or the board.
 *
 * Rebuilds every graded prop in the log with v2, using only data dated before that game's kickoff,
 * and stores aggregates (no per-pick rows). Free public data only:
 * - nflverse weekly player stats and schedules (github.com/nflverse/nflverse-data releases): game logs,
 *   defense allowance by position, closing spread/total, roof, wind and temperature.
 * - ESPN athlete gamelogs (site.web.api.espn.com) as a fallback for players nflverse can't match.
 * Light on memory and CPU: files are streamed line by line, only skill-position columns are kept,
 * ESPN fetches are throttled and cached, and the loop yields to the event loop.
 */
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { firstLineRows } from "../shared/nfl-prop-rules";
import { projectV2, replaySummary, type ReplayItem, type V2Game, type V2Context } from "../shared/nfl-prop-model-v2";

export const NFLVERSE = "https://github.com/nflverse/nflverse-data/releases/download";
const SKILL = new Set(["QB", "RB", "FB", "WR", "TE"]);
const TEAM_FIX: Record<string, string> = { WSH: "WAS", LAR: "LA", JAC: "JAX" };
export const fixTeam = (t: unknown) => { const s = String(t ?? "").trim().toUpperCase(); return TEAM_FIX[s] ?? s; };
export const nameKey = (s: unknown) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[.'’,-]/g, " ").replace(/\b(jr|sr|ii|iii|iv|v)\b/g, " ").replace(/\s+/g, " ").trim();

export function parseCsvLine(line: string): string[] {
  const out: string[] = []; let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === "\"") { if (line[i + 1] === "\"") { cur += "\""; i++; } else q = false; } else cur += c; }
    else if (c === "\"") q = true; else if (c === ",") { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur);
  return out;
}

type FetchFn = (url: string, init?: any) => Promise<{ ok: boolean; status?: number; body?: any; text(): Promise<string>; json(): Promise<any> }>;
async function* csvRows(url: string, fetchFn: FetchFn): AsyncGenerator<Record<string, string>> {
  const res = await fetchFn(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  const stream = res.body && typeof (res.body as any).getReader === "function" ? Readable.fromWeb(res.body as any) : Readable.from([await res.text()]);
  let head: string[] | null = null;
  for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
    if (!line) continue;
    const cells = parseCsvLine(line);
    if (!head) { head = cells; continue; }
    const row: Record<string, string> = {};
    for (let i = 0; i < head.length; i++) row[head[i]] = cells[i] ?? "";
    yield row;
  }
}

/** UTC ISO time for an America/New_York wall-clock date and time. */
export function easternToIso(day: string, hhmm: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day), t = /^(\d{1,2}):(\d{2})/.exec(hhmm || "13:00");
  if (!m || !t) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +t[1] + 5, +t[2]);
  const part = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "shortOffset" })
    .formatToParts(new Date(guess)).find(p => p.type === "timeZoneName")?.value ?? "GMT-5";
  const off = Number(/GMT([+-]\d+)/.exec(part)?.[1] ?? -5);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +t[1] - off, +t[2])).toISOString();
}

export interface SchedGame { id: string; season: number; week: number; kickoff: string; home: string; away: string; spreadHome: number | null; total: number | null; roof: string | null; temp: number | null; wind: number | null }
export interface WeeklyRow { id: string; name: string; team: string; opp: string; pos: string; gameId: string; season: number; stats: Record<string, number> }

const num = (s: string) => { if (s === "" || s == null || s === "NA") return null; const n = Number(s); return Number.isFinite(n) ? n : null; };

export async function loadSchedule(fetchFn: FetchFn, seasons: number[]): Promise<Map<string, SchedGame>> {
  const out = new Map<string, SchedGame>();
  for await (const r of csvRows(`${NFLVERSE}/schedules/games.csv`, fetchFn)) {
    const season = Number(r.season);
    if (!seasons.includes(season)) continue;
    const kickoff = easternToIso(r.gameday, r.gametime);
    if (!kickoff) continue;
    out.set(r.game_id, { id: r.game_id, season, week: Number(r.week), kickoff, home: r.home_team, away: r.away_team,
      spreadHome: num(r.spread_line), total: num(r.total_line), roof: r.roof || null, temp: num(r.temp), wind: num(r.wind) });
  }
  return out;
}

export async function loadWeekly(fetchFn: FetchFn, season: number): Promise<WeeklyRow[]> {
  const out: WeeklyRow[] = [];
  for await (const r of csvRows(`${NFLVERSE}/stats_player/stats_player_week_${season}.csv`, fetchFn)) {
    if (!SKILL.has(r.position)) continue;
    const st = {
      passingYards: num(r.passing_yards) ?? 0, rushingYards: num(r.rushing_yards) ?? 0, receivingYards: num(r.receiving_yards) ?? 0,
      receptions: num(r.receptions) ?? 0, rushingTouchdowns: num(r.rushing_tds) ?? 0, receivingTouchdowns: num(r.receiving_tds) ?? 0,
      attempts: num(r.attempts) ?? 0, carries: num(r.carries) ?? 0, targets: num(r.targets) ?? 0,
    };
    out.push({ id: r.player_id, name: nameKey(r.player_display_name || r.player_name), team: r.team, opp: r.opponent_team, pos: r.position, gameId: r.game_id, season, stats: st });
  }
  return out;
}

/** Index of everything the replay needs, built once per run. */
export interface ReplayData {
  sched: Map<string, SchedGame>;
  byPlayer: Map<string, Array<WeeklyRow & { date: string }>>;
  /** defense -> games with stats allowed, by position. */
  defense: Map<string, Array<{ date: string; season: number; allowed: Record<string, number> }>>;
  espn?: Map<string, V2Game[]>;
}
const allowKey = (market: string, pos: string) => market === "Pass Yds O/U" ? "QB:passingYards" : market === "Rush Yds O/U" ? "RB:rushingYards"
  : market === "Rec Yds O/U" ? `${pos === "FB" ? "RB" : pos}:receivingYards` : market === "Receptions O/U" ? `${pos === "FB" ? "RB" : pos}:receptions` : null;

export function indexReplayData(sched: Map<string, SchedGame>, weekly: WeeklyRow[]): ReplayData {
  const byPlayer = new Map<string, Array<WeeklyRow & { date: string }>>();
  const defense = new Map<string, Map<string, { date: string; season: number; allowed: Record<string, number> }>>();
  for (const w of weekly) {
    const g = sched.get(w.gameId);
    if (!g) continue;
    const row = { ...w, date: g.kickoff };
    byPlayer.set(w.name, [...(byPlayer.get(w.name) ?? []), row]);
    const d = defense.get(w.opp) ?? new Map();
    const e = d.get(w.gameId) ?? { date: g.kickoff, season: g.season, allowed: {} as Record<string, number> };
    const pos = w.pos === "FB" ? "RB" : w.pos;
    for (const s of ["passingYards", "rushingYards", "receivingYards", "receptions"]) e.allowed[`${pos}:${s}`] = (e.allowed[`${pos}:${s}`] ?? 0) + (w.stats[s] ?? 0);
    d.set(w.gameId, e); defense.set(w.opp, d);
  }
  return { sched, byPlayer, defense: new Map(Array.from(defense, ([k, v]) => [k, Array.from(v.values())])) };
}

/** Opponent allowance vs league average for this market and position, from games before kickoff in the same season. */
export function oppFactor(data: ReplayData, opp: string, market: string, pos: string, kickoff: string, season: number): number | null {
  const key = allowKey(market, pos);
  if (!key) return null;
  const k = Date.parse(kickoff) - 3 * 3600_000;
  const prior = (t: string) => (data.defense.get(t) ?? []).filter(g => g.season === season && Date.parse(g.date) <= k);
  const mine = prior(opp);
  if (mine.length < 4) return null;
  let sum = 0, n = 0;
  for (const t of Array.from(data.defense.keys())) for (const g of prior(t)) { sum += g.allowed[key] ?? 0; n++; }
  const league = n ? sum / n : 0;
  const team = mine.reduce((s, g) => s + (g.allowed[key] ?? 0), 0) / mine.length;
  return league > 0 ? team / league : null;
}

/** Schedule context for a team's game near kickoff: team spread (negative = favored), total and weather. */
export function gameContext(data: ReplayData, team: string, kickoff: string): (V2Context & { game?: SchedGame }) {
  const t = fixTeam(team), k = Date.parse(kickoff);
  const g = Array.from(data.sched.values()).find(x => (x.home === t || x.away === t) && Math.abs(Date.parse(x.kickoff) - k) <= 36 * 3600_000);
  if (!g) return {};
  const teamSpread = g.spreadHome == null ? null : g.home === t ? -g.spreadHome : g.spreadHome;
  return { game: g, teamSpread, total: g.total, weather: { roof: g.roof, windMph: g.wind, tempF: g.temp } };
}

/** Compact current-season context kept between runs for the live shadow: defense allowance and positions. */
export interface LiveContext { season: number; builtAt: string; defense: Record<string, Record<string, { sum: number; n: number }>>; positions: Record<string, string> }
export function buildLiveContext(data: ReplayData, season: number, nowMs = Date.now()): LiveContext {
  const defense: LiveContext["defense"] = {};
  for (const [team, games] of Array.from(data.defense)) for (const g of games) {
    if (g.season !== season || Date.parse(g.date) > nowMs) continue;
    const d = defense[team] ??= {};
    for (const [k, v] of Object.entries(g.allowed)) { const e = d[k] ??= { sum: 0, n: 0 }; e.sum += v; e.n++; }
  }
  const positions: Record<string, string> = {};
  for (const [name, rows] of Array.from(data.byPlayer)) { const r = rows.filter(x => x.season === season).sort((a, b) => b.date.localeCompare(a.date))[0]; if (r) positions[name] = r.pos; }
  return { season, builtAt: new Date(nowMs).toISOString(), defense, positions };
}
export function liveOppFactor(live: LiveContext | null, opp: string, market: string, playerName: string): number | null {
  if (!live) return null;
  const key = allowKey(market, live.positions[nameKey(playerName)] ?? (market === "Pass Yds O/U" ? "QB" : market === "Rush Yds O/U" ? "RB" : "WR"));
  const mine = key ? live.defense[fixTeam(opp)]?.[key] : undefined;
  if (!key || !mine || mine.n < 4) return null;
  let sum = 0, n = 0;
  for (const d of Object.values(live.defense)) { const e = d[key]; if (e) { sum += e.sum; n += e.n; } }
  return n && sum ? (mine.sum / mine.n) / (sum / n) : null;
}

export interface LoggedProp { playerName?: string; team?: string; opponent?: string; market?: string; line?: number; pickSide?: string; bookPct?: number; edge?: number; gameTime?: string; result?: string; actual?: number | null; priceAmerican?: number | null; espnId?: string | null }

/** Rebuild one logged prop with v2 at the same line. Returns null (with a reason) when it can't be rebuilt. */
export function rebuildOne(p: LoggedProp, data: ReplayData): { item?: ReplayItem; skip?: string } {
  if (!["win", "loss", "push"].includes(String(p.result)) || p.actual == null || !Number.isFinite(Number(p.actual))) return { skip: "not graded" };
  if (p.pickSide !== "Over" && p.pickSide !== "Under") return { skip: "no side" };
  const kickoff = String(p.gameTime ?? "");
  const kick = Date.parse(kickoff);
  if (!Number.isFinite(kick)) return { skip: "no kickoff" };
  const overBook = p.pickSide === "Over" ? Number(p.bookPct) : 100 - Number(p.bookPct);
  const rows = (data.byPlayer.get(nameKey(p.playerName)) ?? []);
  const team = fixTeam(p.team);
  // Two players can share a name: keep the one who played for this team (traded players keep their id).
  const ids = new Set(rows.filter(r => r.team === team).map(r => r.id));
  const allIds = new Set(rows.map(r => r.id));
  if (!ids.size && allIds.size > 1) return { skip: "ambiguous player name" };
  const mine = ids.size ? rows.filter(r => ids.has(r.id)) : rows;
  let log: V2Game[] = mine.map(r => ({ date: r.date, stats: r.stats }));
  let source = "nflverse";
  if (!log.length && p.espnId && data.espn?.has(String(p.espnId))) { log = data.espn.get(String(p.espnId))!; source = "espn"; }
  if (!log.length) return { skip: "player not found" };
  const pos = mine.find(r => Date.parse(r.date) < kick)?.pos ?? mine[0]?.pos ?? "WR";
  const ctx = gameContext(data, team, kickoff);
  const season = ctx.game?.season ?? new Date(kick).getUTCFullYear();
  const opp = fixTeam(p.opponent) || (ctx.game ? (ctx.game.home === team ? ctx.game.away : ctx.game.home) : "");
  const v2 = projectV2({ market: String(p.market), line: Number(p.line), overBookPct: overBook, kickoff, log,
    teamSpread: ctx.teamSpread, total: ctx.total, weather: ctx.weather, oppFactor: oppFactor(data, opp, String(p.market), pos, kickoff, season) });
  if (!v2) return { skip: source === "espn" ? "too few games (espn)" : "too few games before kickoff" };
  return { item: {
    market: String(p.market), line: Number(p.line), actual: Number(p.actual),
    v1Side: p.pickSide, v1Edge: Number(p.edge ?? 0), v1Result: p.result as any, v1Price: p.priceAmerican ?? null,
    v2Side: v2.pickSide, v2Edge: v2.edge,
  } };
}

/** Run the replay over a list of logged props. Yields to the event loop every 25 props. */
export async function runReplay(entries: LoggedProp[], data: ReplayData) {
  const items: ReplayItem[] = [];
  const skipped: Record<string, number> = {};
  let i = 0;
  for (const p of entries) {
    const r = rebuildOne(p, data);
    if (r.item) items.push(r.item); else skipped[r.skip!] = (skipped[r.skip!] ?? 0) + 1;
    if (++i % 25 === 0) await new Promise(res => setImmediate(res));
  }
  const dates = entries.map(e => String(e.gameTime ?? "")).filter(Boolean).sort();
  return { ...replaySummary(items), skipped, from: dates[0]?.slice(0, 10) ?? null, through: dates[dates.length - 1]?.slice(0, 10) ?? null };
}

/** ESPN gamelog for a player and season, as dated v2 games (fallback source). */
export async function fetchEspnGamelog(fetchFn: FetchFn, espnId: string, season: number): Promise<V2Game[]> {
  const res = await fetchFn(`https://site.web.api.espn.com/apis/common/v3/sports/football/nfl/athletes/${espnId}/gamelog?season=${season}`,
    { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) return [];
  const data: any = await res.json();
  const names: string[] = data.names ?? [];
  const map: Record<string, string> = { passingYards: "passingYards", rushingYards: "rushingYards", receivingYards: "receivingYards", receptions: "receptions", rushingTouchdowns: "rushingTouchdowns", receivingTouchdowns: "receivingTouchdowns" };
  const out: V2Game[] = [];
  for (const st of data.seasonTypes ?? []) for (const c of st.categories ?? []) for (const ev of c.events ?? []) {
    const info = data.events?.[String(ev.eventId)] ?? {};
    const stats: Record<string, number> = {};
    names.forEach((n, i) => { if (map[n]) { const v = parseFloat(ev.stats?.[i]); if (!isNaN(v)) stats[map[n]] = v; } });
    if (info.gameDate) out.push({ date: info.gameDate, stats });
  }
  return out;
}

// ─── Job ───────────────────────────────────────────────────────────────────

export interface ReplayJobDeps {
  fetchFn: FetchFn;
  entries: () => LoggedProp[];
  save: (summary: any) => void;
  load?: () => any;
  log?: (msg: string) => void;
  /** Max ESPN fallback fetches per run, and the delay between them. */
  espnLimit?: number; espnDelayMs?: number;
}
/** Saved summaries without this basis counted line moves as separate results and are ignored. */
export const REPLAY_COUNT_BASIS = "first-line";

export function createReplayJob(deps: ReplayJobDeps) {
  const saved: any = deps.load?.() ?? null;
  let latest: any = saved?.countBasis === REPLAY_COUNT_BASIS ? saved : null;
  let live: LiveContext | null = null;
  let running = false, lastError: string | null = null, lastRunAt: string | null = latest?.runAt ?? null;
  const espnCache = new Map<string, V2Game[]>();
  async function run() {
    if (running) return latest;
    running = true; lastError = null;
    const t0 = Date.now();
    try {
      const logged = deps.entries().filter(e => ["win", "loss", "push"].includes(String(e.result)));
      const entries = firstLineRows(logged); // each prop once per game, at its first logged line
      const seasons = Array.from(new Set(entries.flatMap(e => { const y = new Date(String(e.gameTime)).getUTCFullYear(), m = new Date(String(e.gameTime)).getUTCMonth(); const s = m < 6 ? y - 1 : y; return [s, s - 1]; }))).filter(Number.isFinite).sort();
      const sched = await loadSchedule(deps.fetchFn, seasons);
      const weekly: WeeklyRow[] = [];
      for (const s of seasons) { try { weekly.push(...await loadWeekly(deps.fetchFn, s)); } catch (e: any) { deps.log?.(`[Prop replay] nflverse ${s}: ${e.message}`); } }
      const data = indexReplayData(sched, weekly);
      weekly.length = 0;
      const curSeason = nflSeason(new Date().toISOString());
      if (seasons.includes(curSeason)) live = buildLiveContext(data, curSeason);
      // ESPN fallback for players nflverse can't match (throttled, cached across runs).
      const missing = Array.from(new Set(entries.filter(e => e.espnId && !data.byPlayer.has(nameKey(e.playerName))).map(e => `${e.espnId}|${nflSeason(e.gameTime)}`)));
      let fetched = 0;
      for (const k of missing) {
        if (espnCache.has(k)) continue;
        if (fetched >= (deps.espnLimit ?? 60)) break;
        const [id, season] = k.split("|");
        try { espnCache.set(k, [...await fetchEspnGamelog(deps.fetchFn, id, +season), ...await fetchEspnGamelog(deps.fetchFn, id, +season - 1)]); } catch { espnCache.set(k, []); }
        fetched += 2;
        await new Promise(r => setTimeout(r, deps.espnDelayMs ?? 1500));
      }
      data.espn = new Map();
      for (const [k, v] of Array.from(espnCache)) { const id = k.split("|")[0]; data.espn.set(id, [...(data.espn.get(id) ?? []), ...v]); }
      const summary = await runReplay(entries, data);
      latest = { ...summary, countBasis: REPLAY_COUNT_BASIS, loggedLines: logged.length, runAt: new Date().toISOString(), ms: Date.now() - t0, sources: { nflverseSeasons: seasons, scheduleGames: sched.size, espnFallbackPlayers: espnCache.size } };
      lastRunAt = latest.runAt;
      deps.save(latest);
      deps.log?.(`[Prop replay] ${summary.counts.rebuilt}/${summary.counts.graded} rebuilt in ${Date.now() - t0}ms; gates ${summary.allGatesPass ? "pass" : "fail"}`);
    } catch (e: any) { lastError = e.message; deps.log?.(`[Prop replay] failed: ${e.message}`); }
    finally { running = false; }
    return latest;
  }
  return { run, status: () => ({ running, lastRunAt, lastError }), latest: () => latest, live: () => live };
}
const nflSeason = (iso: unknown) => { const d = new Date(String(iso)); return d.getUTCMonth() < 6 ? d.getUTCFullYear() - 1 : d.getUTCFullYear(); };
