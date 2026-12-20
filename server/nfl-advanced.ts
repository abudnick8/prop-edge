/**
 * NFL Advanced visuals — built entirely from free nflverse release files.
 *
 *   • play-by-play (pbp/play_by_play_{season}.csv.gz)  — passing zones, rush lanes, EPA, win probability, throw map
 *   • FTN charting (ftn_charting/ftn_charting_{season}.csv) — blitz, rushers, play-action, motion, drops
 *     (CC-BY-SA 4.0 — must be credited "FTN Data via nflverse")
 *   • weekly player stats (stats_player/stats_player_week_{season}.csv) — target share, air-yards share, WOPR, RACR
 *   • players (players/players.csv) — ESPN id → GSIS id crosswalk for Player Intel
 *   • schedules (nfldata games.csv) — next opponent
 *
 * Everything is aggregated in one streaming pass and cached for an hour, so new games
 * appear automatically after nflverse publishes them (nightly + game-day refreshes).
 */
import type { Express, Request, Response } from "express";
import { createGunzip } from "node:zlib";
import { Readable } from "node:stream";
import * as readline from "node:readline";

const UA = "ClubhouseIQ/1.0 (https://clubhouse-iq.up.railway.app)";
const REL = "https://github.com/nflverse/nflverse-data/releases/download";
const BUNDLE_TTL = 60 * 60 * 1000;
const IDS_TTL = 24 * 60 * 60 * 1000;

// ── small utils ─────────────────────────────────────────────────────────────
function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else q = false;
      } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}
function parseCsvText(text: string): Record<string, string>[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(l => l.length);
  if (!lines.length) return [];
  const head = parseCsvLine(lines[0]);
  return lines.slice(1).map(l => {
    const c = parseCsvLine(l);
    const o: Record<string, string> = {};
    head.forEach((h, i) => { o[h] = c[i] ?? ""; });
    return o;
  });
}
const num = (v: any): number | null => {
  if (v == null || v === "" || v === "NA") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const r1 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);
const r2 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
const r3 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 1000) / 1000);
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
const tf = (v: string) => v === "TRUE" || v === "1" || v === "true";
const normName = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z]/g, "");

function currentNflSeason(): number {
  // NFL seasons run Sep → Feb; Jan/Feb belong to the prior season.
  const now = new Date();
  const y = Number(new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: "America/New_York" }).format(now));
  const m = Number(new Intl.DateTimeFormat("en-US", { month: "numeric", timeZone: "America/New_York" }).format(now));
  return m <= 7 ? y - 1 : y;
}
function parseSeason(raw: unknown): number | "auto" {
  const s = String(raw ?? "auto").trim().toLowerCase();
  if (!s || s === "auto") return "auto";
  const n = parseInt(s, 10);
  if (!Number.isFinite(n) || n < 2022 || n > currentNflSeason()) return "auto";
  return n;
}
async function fetchText(url: string): Promise<string | null> {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow" });
    if (!r.ok) return null;
    return await r.text();
  } catch {
    return null;
  }
}

// ── zone / lane definitions ────────────────────────────────────────────────
export const DEPTHS = ["Behind LOS", "0–9 yds", "10–19 yds", "20+ yds"] as const;
export const WIDTHS = ["Left", "Middle", "Right"] as const;
export const LANES = ["Left end", "Left tackle", "Left guard", "Middle", "Right guard", "Right tackle", "Right end"] as const;
const depthIdx = (ay: number) => (ay < 0 ? 0 : ay < 10 ? 1 : ay < 20 ? 2 : 3);
const widthIdx = (loc: string) => (loc === "left" ? 0 : loc === "middle" ? 1 : loc === "right" ? 2 : -1);
function laneIdx(loc: string, gap: string): number {
  if (loc === "middle") return 3;
  if (loc === "left") return gap === "end" ? 0 : gap === "tackle" ? 1 : gap === "guard" ? 2 : -1;
  if (loc === "right") return gap === "guard" ? 4 : gap === "tackle" ? 5 : gap === "end" ? 6 : -1;
  return -1;
}

interface ZoneAgg { att: number; cmp: number; yds: number; td: number; int: number; epa: number }
interface LaneAgg { att: number; yds: number; td: number; succ: number; epa: number; expl: number }
interface SplitAgg { db: number; epa: number; att: number; cmp: number; sacks: number; yds: number }
const newZones = (): ZoneAgg[] => Array.from({ length: 12 }, () => ({ att: 0, cmp: 0, yds: 0, td: 0, int: 0, epa: 0 }));
const newLanes = (): LaneAgg[] => Array.from({ length: 7 }, () => ({ att: 0, yds: 0, td: 0, succ: 0, epa: 0, expl: 0 }));
const newSplit = (): SplitAgg => ({ db: 0, epa: 0, att: 0, cmp: 0, sacks: 0, yds: 0 });

function zoneOut(z: ZoneAgg[]) {
  return z.map((c, i) => ({
    depth: DEPTHS[Math.floor(i / 3)], width: WIDTHS[i % 3],
    att: c.att, cmp: c.cmp, cmpPct: pct(c.cmp, c.att), ypa: c.att ? r1(c.yds / c.att) : null,
    epa: c.att ? r2(c.epa / c.att) : null, td: c.td, int: c.int,
  }));
}
function laneOut(l: LaneAgg[]) {
  return l.map((c, i) => ({
    lane: LANES[i], att: c.att, yds: c.yds, ypc: c.att ? r1(c.yds / c.att) : null, td: c.td,
    successPct: pct(c.succ, c.att), epa: c.att ? r2(c.epa / c.att) : null, explosivePct: pct(c.expl, c.att),
  }));
}
function splitOut(s: SplitAgg) {
  return { dropbacks: s.db, epa: s.db ? r2(s.epa / s.db) : null, cmpPct: pct(s.cmp, s.att), sackPct: pct(s.sacks, s.db), ypa: s.att ? r1(s.yds / s.att) : null };
}

interface Throw { ay: number; w: number; r: "C" | "I" | "TD" | "INT"; wk: number; opp: string; yds: number; who: string }

interface QbAgg {
  id: string; name: string; team: string; zones: ZoneAgg[]; db: number; epa: number;
  blitz: SplitAgg; noBlitz: SplitAgg; pressured: SplitAgg; clean: SplitAgg;
  weekly: Map<number, { db: number; epa: number; cpoeSum: number; cpoeN: number; att: number; cmp: number; yds: number; td: number; int: number; opp: string }>;
  throws: Throw[];
}
interface RushAgg { id: string; name: string; team: string; lanes: LaneAgg[]; att: number }
interface RecAgg { id: string; name: string; team: string; tgt: number; charted: number; catchable: number; drops: number; contested: number; created: number; targets: Throw[] }
interface TeamAgg {
  team: string;
  defZones: ZoneAgg[]; defLanes: LaneAgg[];
  defCharted: number; defBlitz: number; defRushers: number; defPressured: number; defSacks: number; defDb: number; defEpa: number;
  defBlitzEpa: number; defNoBlitzEpa: number; defNoBlitzN: number;
  plays: number; charted: number; db: number; pa: number; motion: number; rpo: number; screen: number; screenDen: number; noHuddle: number; shotgun: number; boxSum: number; boxN: number;
  paEpa: number; paN: number; nonPaEpa: number; nonPaN: number;
  weekly: Map<number, { opp: string; offPlays: number; offEpa: number; offSucc: number; defPlays: number; defEpa: number; defSucc: number }>;
}
interface GameAgg { id: string; week: number; home: string; away: string; homeScore: number | null; awayScore: number | null; wp: [number, number][]; big: { t: number; swing: number; desc: string; team: string }[] }

export interface NflBundle {
  season: number; updatedAt: string; lastWeek: number; charted: boolean;
  allowed:Map<string,{team:string;week:number;attempts:number;explosive:number;charted:number;pressure:number}>;
  league: { zones: ZoneAgg[]; lanes: LaneAgg[]; blitzDb: number; chartedDb: number; rushers: number; pressured: number; blitz: SplitAgg; noBlitz: SplitAgg; pressuredSplit: SplitAgg; clean: SplitAgg; tend: { plays: number; db: number; pa: number; motion: number; rpo: number; screen: number; screenDen: number; noHuddle: number; shotgun: number; boxSum: number; boxN: number } };
  qbs: Map<string, QbAgg>; rushers: Map<string, RushAgg>; receivers: Map<string, RecAgg>; teams: Map<string, TeamAgg>; games: Map<string, GameAgg>;
  usage: Map<string, UsageAgg>;
}
interface UsageAgg {
  id: string; name: string; pos: string; team: string; headshot: string | null;
  games: number; targets: number; rec: number; recYds: number; recTd: number; airYds: number; carries: number; rushYds: number; rushTd: number;
  tsSum: number; tsN: number; aysSum: number; aysN: number; woprSum: number; woprN: number;
  weekly: { wk: number; opp: string; tgt: number; rec: number; yds: number; carries: number; rushYds: number; ts: number | null; ays: number | null; wopr: number | null }[];
}

function teamAgg(m: Map<string, TeamAgg>, t: string): TeamAgg {
  let a = m.get(t);
  if (!a) {
    a = {
      team: t, defZones: newZones(), defLanes: newLanes(),
      defCharted: 0, defBlitz: 0, defRushers: 0, defPressured: 0, defSacks: 0, defDb: 0, defEpa: 0, defBlitzEpa: 0, defNoBlitzEpa: 0, defNoBlitzN: 0,
      plays: 0, charted: 0, db: 0, pa: 0, motion: 0, rpo: 0, screen: 0, screenDen: 0, noHuddle: 0, shotgun: 0, boxSum: 0, boxN: 0,
      paEpa: 0, paN: 0, nonPaEpa: 0, nonPaN: 0, weekly: new Map(),
    };
    m.set(t, a);
  }
  return a;
}
function addSplit(s: SplitAgg, epa: number, isAtt: boolean, isCmp: boolean, isSack: boolean, yds: number) {
  s.db++; s.epa += epa; if (isAtt) { s.att++; if (isCmp) s.cmp++; s.yds += yds; } if (isSack) s.sacks++;
}

// ── loaders ────────────────────────────────────────────────────────────────
type Ftn = { blitz: number; rushers: number; oop: boolean; pa: boolean; motion: boolean; rpo: boolean; screen: boolean; noHuddle: boolean; shotgun: boolean; box: number | null; catchable: boolean; drop: boolean; contested: boolean; created: boolean };
async function loadFtn(season: number): Promise<Map<string, Ftn> | null> {
  const text = await fetchText(`${REL}/ftn_charting/ftn_charting_${season}.csv`);
  if (!text) return null;
  const m = new Map<string, Ftn>();
  for (const r of parseCsvText(text)) {
    m.set(`${r.nflverse_game_id}_${r.nflverse_play_id}`, {
      blitz: num(r.n_blitzers) ?? 0, rushers: num(r.n_pass_rushers) ?? 0, oop: tf(r.is_qb_out_of_pocket),
      pa: tf(r.is_play_action), motion: tf(r.is_motion), rpo: tf(r.is_rpo), screen: tf(r.is_screen_pass), noHuddle: tf(r.is_no_huddle),
      shotgun: r.qb_location === "S", box: num(r.n_defense_box), catchable: tf(r.is_catchable_ball), drop: tf(r.is_drop),
      contested: tf(r.is_contested_ball), created: tf(r.is_created_reception),
    });
  }
  return m;
}

async function loadUsage(season: number): Promise<Map<string, UsageAgg>> {
  const out = new Map<string, UsageAgg>();
  const text = await fetchText(`${REL}/stats_player/stats_player_week_${season}.csv`);
  if (!text) return out;
  const rows = parseCsvText(text).sort((a, b) => (num(a.week) ?? 0) - (num(b.week) ?? 0));
  for (const r of rows) {
    if (!["WR", "TE", "RB", "FB", "QB"].includes(r.position)) continue;
    let u = out.get(r.player_id);
    if (!u) {
      u = { id: r.player_id, name: r.player_display_name || r.player_name, pos: r.position === "FB" ? "RB" : r.position, team: r.team, headshot: r.headshot_url || null,
        games: 0, targets: 0, rec: 0, recYds: 0, recTd: 0, airYds: 0, carries: 0, rushYds: 0, rushTd: 0, tsSum: 0, tsN: 0, aysSum: 0, aysN: 0, woprSum: 0, woprN: 0, weekly: [] };
      out.set(r.player_id, u);
    }
    u.team = r.team || u.team;
    u.games++;
    const tgt = num(r.targets) ?? 0, rec = num(r.receptions) ?? 0, yds = num(r.receiving_yards) ?? 0;
    u.targets += tgt; u.rec += rec; u.recYds += yds; u.recTd += num(r.receiving_tds) ?? 0; u.airYds += num(r.receiving_air_yards) ?? 0;
    u.carries += num(r.carries) ?? 0; u.rushYds += num(r.rushing_yards) ?? 0; u.rushTd += num(r.rushing_tds) ?? 0;
    const ts = num(r.target_share), ays = num(r.air_yards_share), wopr = num(r.wopr);
    if (ts != null) { u.tsSum += ts; u.tsN++; }
    if (ays != null) { u.aysSum += ays; u.aysN++; }
    if (wopr != null) { u.woprSum += wopr; u.woprN++; }
    u.weekly.push({ wk: num(r.week) ?? 0, opp: r.opponent_team, tgt, rec, yds, carries: num(r.carries) ?? 0, rushYds: num(r.rushing_yards) ?? 0,
      ts: ts == null ? null : r3(ts), ays: ays == null ? null : r3(ays), wopr: wopr == null ? null : r3(wopr) });
  }
  return out;
}

let idsCache: { ts: number; byEspn: Map<string, { gsis: string; name: string; pos: string; team: string }>; byName: Map<string, { gsis: string; pos: string; team: string }[]> } | null = null;
async function loadIds() {
  if (idsCache && Date.now() - idsCache.ts < IDS_TTL) return idsCache;
  const text = await fetchText(`${REL}/players/players.csv`);
  const byEspn = new Map<string, { gsis: string; name: string; pos: string; team: string }>();
  const byName = new Map<string, { gsis: string; pos: string; team: string }[]>();
  if (text) {
    for (const r of parseCsvText(text)) {
      if (!r.gsis_id) continue;
      if (r.espn_id) byEspn.set(String(r.espn_id).replace(/\.0$/, ""), { gsis: r.gsis_id, name: r.display_name, pos: r.position, team: r.latest_team });
      const k = normName(r.display_name || "");
      if (k) { const arr = byName.get(k) ?? []; arr.push({ gsis: r.gsis_id, pos: r.position, team: r.latest_team }); byName.set(k, arr); }
    }
    idsCache = { ts: Date.now(), byEspn, byName };
  }
  return idsCache ?? { ts: 0, byEspn, byName };
}

let schedCache: { ts: number; rows: Record<string, string>[] } | null = null;
async function loadSchedule() {
  if (schedCache && Date.now() - schedCache.ts < BUNDLE_TTL) return schedCache.rows;
  const text = await fetchText("https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv");
  if (text) schedCache = { ts: Date.now(), rows: parseCsvText(text) };
  return schedCache?.rows ?? [];
}
async function nextOpponent(team: string, season: number): Promise<{ opp: string; week: number; gameday: string; home: boolean } | null> {
  const rows = await loadSchedule();
  const today = new Date().toISOString().slice(0, 10);
  const g = rows
    .filter(r => Number(r.season) === season && (r.home_team === team || r.away_team === team) && (r.result === "" || r.result === "NA") && r.gameday >= today)
    .sort((a, b) => a.gameday.localeCompare(b.gameday))[0];
  if (!g) return null;
  const home = g.home_team === team;
  return { opp: home ? g.away_team : g.home_team, week: Number(g.week), gameday: g.gameday, home };
}

async function buildBundle(season: number): Promise<NflBundle | null> {
  const resp = await fetch(`${REL}/pbp/play_by_play_${season}.csv.gz`, { headers: { "User-Agent": UA }, redirect: "follow" }).catch(() => null);
  if (!resp || !resp.ok || !resp.body) return null;
  const [ftn, usage] = await Promise.all([loadFtn(season), loadUsage(season)]);

  const b: NflBundle = {
    season, updatedAt: new Date().toISOString(), lastWeek: 0, charted: !!ftn, allowed:new Map(),
    league: { zones: newZones(), lanes: newLanes(), blitzDb: 0, chartedDb: 0, rushers: 0, pressured: 0, blitz: newSplit(), noBlitz: newSplit(), pressuredSplit: newSplit(), clean: newSplit(),
      tend: { plays: 0, db: 0, pa: 0, motion: 0, rpo: 0, screen: 0, screenDen: 0, noHuddle: 0, shotgun: 0, boxSum: 0, boxN: 0 } },
    qbs: new Map(), rushers: new Map(), receivers: new Map(), teams: new Map(), games: new Map(), usage,
  };

  const rl = readline.createInterface({ input: Readable.fromWeb(resp.body as any).pipe(createGunzip()), crlfDelay: Infinity });
  let H: Record<string, number> | null = null;
  for await (const line of rl) {
    if (!line) continue;
    const c = parseCsvLine(line);
    if (!H) { H = {}; c.forEach((h, i) => { H![h.replace(/^\uFEFF/, "")] = i; }); continue; }
    const g = (k: string) => c[H![k]] ?? "";
    const gameId = g("game_id");
    const week = num(g("week")) ?? 0;
    const home = g("home_team"), away = g("away_team");
    if (week > b.lastWeek) b.lastWeek = week;

    // game / win probability
    let game = b.games.get(gameId);
    if (!game) { game = { id: gameId, week, home, away, homeScore: num(g("home_score")), awayScore: num(g("away_score")), wp: [], big: [] }; b.games.set(gameId, game); }
    const hwp = num(g("home_wp"));
    const gsr = num(g("game_seconds_remaining"));
    const qtr = num(g("qtr")) ?? 0;
    if (hwp != null && gsr != null) {
      const t = qtr <= 4 ? 3600 - gsr : 3600 + Math.max(0, 600 - gsr);
      const last = game.wp[game.wp.length - 1];
      if (!last || last[0] !== t) game.wp.push([Math.round(t), Math.round(hwp * 1000) / 1000]);
      else last[1] = Math.round(hwp * 1000) / 1000;
    }
    const wpa = num(g("wpa"));
    const posteam = g("posteam"), defteam = g("defteam");
    if (wpa != null && posteam && gsr != null) {
      const swing = posteam === home ? wpa : -wpa;
      const t = qtr <= 4 ? 3600 - gsr : 3600 + Math.max(0, 600 - gsr);
      game.big.push({ t: Math.round(t), swing: Math.round(swing * 1000) / 1000, desc: g("desc").slice(0, 170), team: posteam });
      if (game.big.length > 12) { game.big.sort((a, z) => Math.abs(z.swing) - Math.abs(a.swing)); game.big.length = 6; }
    }

    const pt = g("play_type");
    if (!posteam || !defteam || (pt !== "pass" && pt !== "run")) continue;
    if (g("two_point_attempt") === "1" || g("aborted_play") === "1") continue;
    const epa = num(g("epa")) ?? 0;
    const succ = g("success") === "1" ? 1 : 0;
    const key = `${gameId}_${g("play_id")}`;
    const f = ftn?.get(key) ?? null;
    const off = teamAgg(b.teams, posteam), def = teamAgg(b.teams, defteam);

    // team weekly EPA
    const ow = off.weekly.get(week) ?? { opp: defteam, offPlays: 0, offEpa: 0, offSucc: 0, defPlays: 0, defEpa: 0, defSucc: 0 };
    ow.offPlays++; ow.offEpa += epa; ow.offSucc += succ; off.weekly.set(week, ow);
    const dw = def.weekly.get(week) ?? { opp: posteam, offPlays: 0, offEpa: 0, offSucc: 0, defPlays: 0, defEpa: 0, defSucc: 0 };
    dw.defPlays++; dw.defEpa += epa; dw.defSucc += succ; def.weekly.set(week, dw);

    const dropback = g("qb_dropback") === "1";
    const isPassAtt = g("pass_attempt") === "1" && g("sack") !== "1";
    const isSack = g("sack") === "1";
    const isCmp = g("complete_pass") === "1";
    const yds = num(g("yards_gained")) ?? 0;

    // tendencies (offense, FTN)
    off.plays++;
    if (dropback) off.db++;
    b.league.tend.plays++; if (dropback) b.league.tend.db++;
    if (f) {
      off.charted++;
      const T = b.league.tend;
      if (f.pa && dropback) { off.pa++; T.pa++; }
      if (f.motion) { off.motion++; T.motion++; }
      if (f.rpo) { off.rpo++; T.rpo++; }
      if (isPassAtt) { off.screenDen++; T.screenDen++; if (f.screen) { off.screen++; T.screen++; } }
      if (f.noHuddle) { off.noHuddle++; T.noHuddle++; }
      if (f.shotgun) { off.shotgun++; T.shotgun++; }
      if (f.box != null && f.box > 0) { off.boxSum += f.box; off.boxN++; T.boxSum += f.box; T.boxN++; }
      if (dropback) { if (f.pa) { off.paEpa += epa; off.paN++; } else { off.nonPaEpa += epa; off.nonPaN++; } }
    }

    // dropbacks: QB pressure / blitz splits
    if (dropback) {
      // Per week so the private model can exclude later or incomplete games.
      const k=defteam+":"+week;
      const a=b.allowed.get(k)??{team:defteam,week,attempts:0,explosive:0,charted:0,pressure:0};
      if(isPassAtt){a.attempts++;if(isCmp&&yds>=20)a.explosive++;}
      if(f){a.charted++;if(isSack||g("qb_hit")==="1"||f.oop)a.pressure++;}
      b.allowed.set(k,a);
      const qbId = g("passer_player_id") || (g("qb_scramble") === "1" ? g("rusher_player_id") : "");
      const qbName = g("passer_player_name") || g("rusher_player_name");
      def.defDb++; def.defEpa += epa; if (isSack) def.defSacks++;
      let qb: QbAgg | undefined;
      if (qbId) {
        qb = b.qbs.get(qbId);
        if (!qb) { qb = { id: qbId, name: qbName, team: posteam, zones: newZones(), db: 0, epa: 0, blitz: newSplit(), noBlitz: newSplit(), pressured: newSplit(), clean: newSplit(), weekly: new Map(), throws: [] }; b.qbs.set(qbId, qb); }
        qb.team = posteam; qb.db++; qb.epa += epa;
        const wk = qb.weekly.get(week) ?? { db: 0, epa: 0, cpoeSum: 0, cpoeN: 0, att: 0, cmp: 0, yds: 0, td: 0, int: 0, opp: defteam };
        wk.db++; wk.epa += epa;
        const cp = num(g("cpoe")); if (cp != null) { wk.cpoeSum += cp; wk.cpoeN++; }
        if (isPassAtt) { wk.att++; if (isCmp) { wk.cmp++; wk.yds += yds; } if (g("pass_touchdown") === "1") wk.td++; if (g("interception") === "1") wk.int++; }
        qb.weekly.set(week, wk);
      }
      if (f) {
        const blitzed = f.blitz > 0;
        const pressured = isSack || g("qb_hit") === "1" || f.oop;
        def.defCharted++; def.defRushers += f.rushers; if (blitzed) { def.defBlitz++; def.defBlitzEpa += epa; } else { def.defNoBlitzEpa += epa; def.defNoBlitzN++; }
        if (pressured) def.defPressured++;
        b.league.chartedDb++; b.league.rushers += f.rushers; if (blitzed) b.league.blitzDb++; if (pressured) b.league.pressured++;
        addSplit(blitzed ? b.league.blitz : b.league.noBlitz, epa, isPassAtt, isCmp, isSack, yds);
        addSplit(pressured ? b.league.pressuredSplit : b.league.clean, epa, isPassAtt, isCmp, isSack, yds);
        if (qb) {
          addSplit(blitzed ? qb.blitz : qb.noBlitz, epa, isPassAtt, isCmp, isSack, yds);
          addSplit(pressured ? qb.pressured : qb.clean, epa, isPassAtt, isCmp, isSack, yds);
        }
      }
    }

    // passing zones + throw map + receiver targets
    if (isPassAtt) {
      const ay = num(g("air_yards"));
      const w = widthIdx(g("pass_location"));
      if (ay != null && w >= 0) {
        const zi = depthIdx(ay) * 3 + w;
        const td = g("pass_touchdown") === "1", int = g("interception") === "1";
        const add = (z: ZoneAgg[]) => { const cz = z[zi]; cz.att++; if (isCmp) { cz.cmp++; cz.yds += yds; } if (td) cz.td++; if (int) cz.int++; cz.epa += epa; };
        add(b.league.zones); add(def.defZones);
        const res: Throw["r"] = int ? "INT" : td ? "TD" : isCmp ? "C" : "I";
        const qbId = g("passer_player_id");
        const qb = qbId ? b.qbs.get(qbId) : undefined;
        const recId = g("receiver_player_id"), recName = g("receiver_player_name");
        if (qb) { add(qb.zones); qb.throws.push({ ay: Math.round(ay), w, r: res, wk: week, opp: defteam, yds: isCmp ? yds : 0, who: recName }); }
        if (recId) {
          let rc = b.receivers.get(recId);
          if (!rc) { rc = { id: recId, name: recName, team: posteam, tgt: 0, charted: 0, catchable: 0, drops: 0, contested: 0, created: 0, targets: [] }; b.receivers.set(recId, rc); }
          rc.team = posteam; rc.tgt++;
          rc.targets.push({ ay: Math.round(ay), w, r: res, wk: week, opp: defteam, yds: isCmp ? yds : 0, who: g("passer_player_name") });
          if (f) { rc.charted++; if (f.catchable) rc.catchable++; if (f.drop) rc.drops++; if (f.contested) rc.contested++; if (f.created) rc.created++; }
        }
      }
    }

    // rush lanes (designed runs only — scrambles and kneels excluded)
    if (pt === "run" && g("rush_attempt") === "1" && g("qb_scramble") !== "1") {
      const li = laneIdx(g("run_location"), g("run_gap"));
      if (li >= 0) {
        const td = g("rush_touchdown") === "1";
        const add = (l: LaneAgg[]) => { const cl = l[li]; cl.att++; cl.yds += yds; if (td) cl.td++; cl.succ += succ; cl.epa += epa; if (yds >= 10) cl.expl++; };
        add(b.league.lanes); add(def.defLanes);
        const rid = g("rusher_player_id");
        if (rid) {
          let ra = b.rushers.get(rid);
          if (!ra) { ra = { id: rid, name: g("rusher_player_name"), team: posteam, lanes: newLanes(), att: 0 }; b.rushers.set(rid, ra); }
          ra.team = posteam; ra.att++; add(ra.lanes);
        }
      }
    }
  }
  // pbp uses short names ("P.Mahomes"); swap in full display names from weekly stats.
  for (const m of [b.qbs, b.rushers, b.receivers] as Map<string, { id: string; name: string }>[]) {
    m.forEach(x => { const u = usage.get(x.id); if (u?.name) x.name = u.name; });
  }
  for (const gm of b.games.values()) gm.big = gm.big.sort((a, z) => Math.abs(z.swing) - Math.abs(a.swing)).slice(0, 6);
  return b;
}

const bundles = new Map<number, { ts: number; b: NflBundle }>();
const inflight = new Map<number, Promise<NflBundle | null>>();
export async function getBundle(season: number): Promise<NflBundle | null> {
  const hit = bundles.get(season);
  if (hit && Date.now() - hit.ts < BUNDLE_TTL) return hit.b;
  let p = inflight.get(season);
  if (!p) {
    p = buildBundle(season).then(b => { if (b) bundles.set(season, { ts: Date.now(), b }); return b ?? hit?.b ?? null; }).finally(() => inflight.delete(season));
    inflight.set(season, p);
  }
  return p;
}
async function resolveBundle(requested: number | "auto"): Promise<{ b: NflBundle; auto: boolean } | null> {
  const cands = requested === "auto" ? [currentNflSeason(), currentNflSeason() - 1] : [requested];
  for (const s of cands) {
    const b = await getBundle(s);
    if (b && b.games.size > 0) return { b, auto: requested === "auto" };
  }
  return null;
}

// ── serializers ────────────────────────────────────────────────────────────
function teamTendOut(t: TeamAgg) {
  return {
    team: t.team, plays: t.plays, charted: t.charted,
    playActionPct: pct(t.pa, t.db), motionPct: pct(t.motion, t.charted), rpoPct: pct(t.rpo, t.charted), screenPct: pct(t.screen, t.screenDen),
    noHuddlePct: pct(t.noHuddle, t.charted), shotgunPct: pct(t.shotgun, t.charted), avgBox: t.boxN ? r2(t.boxSum / t.boxN) : null,
    paEpa: t.paN ? r2(t.paEpa / t.paN) : null, nonPaEpa: t.nonPaN ? r2(t.nonPaEpa / t.nonPaN) : null,
  };
}
function teamPressOut(t: TeamAgg) {
  return {
    team: t.team, dropbacks: t.defDb, charted: t.defCharted, blitzPct: pct(t.defBlitz, t.defCharted), avgRushers: t.defCharted ? r2(t.defRushers / t.defCharted) : null,
    pressurePct: pct(t.defPressured, t.defCharted), sackPct: pct(t.defSacks, t.defDb), epaAllowed: t.defDb ? r2(t.defEpa / t.defDb) : null,
    epaVsBlitz: t.defBlitz ? r2(t.defBlitzEpa / t.defBlitz) : null, epaVsNoBlitz: t.defNoBlitzN ? r2(t.defNoBlitzEpa / t.defNoBlitzN) : null,
  };
}
function teamWeeklyOut(t: TeamAgg) {
  return [...t.weekly.entries()].sort((a, z) => a[0] - z[0]).map(([wk, w]) => ({
    week: wk, opp: w.opp, offEpa: w.offPlays ? r2(w.offEpa / w.offPlays) : null, offSuccess: pct(w.offSucc, w.offPlays),
    defEpa: w.defPlays ? r2(w.defEpa / w.defPlays) : null, defSuccess: pct(w.defSucc, w.defPlays),
  }));
}
function leagueTendOut(b: NflBundle) {
  const T = b.league.tend;
  const charted = [...b.teams.values()].reduce((s, t) => s + t.charted, 0);
  return { playActionPct: pct(T.pa, T.db), motionPct: pct(T.motion, charted), rpoPct: pct(T.rpo, charted), screenPct: pct(T.screen, T.screenDen), noHuddlePct: pct(T.noHuddle, charted), shotgunPct: pct(T.shotgun, charted), avgBox: T.boxN ? r2(T.boxSum / T.boxN) : null };
}
function leaguePressOut(b: NflBundle) {
  const L = b.league;
  return { blitzPct: pct(L.blitzDb, L.chartedDb), avgRushers: L.chartedDb ? r2(L.rushers / L.chartedDb) : null, pressurePct: pct(L.pressured, L.chartedDb),
    blitz: splitOut(L.blitz), noBlitz: splitOut(L.noBlitz), pressured: splitOut(L.pressuredSplit), clean: splitOut(L.clean) };
}
function qbRow(q: QbAgg) {
  return { id: q.id, name: q.name, team: q.team, dropbacks: q.db, epa: q.db ? r2(q.epa / q.db) : null,
    blitz: splitOut(q.blitz), noBlitz: splitOut(q.noBlitz), pressured: splitOut(q.pressured), clean: splitOut(q.clean) };
}
function usageRow(u: UsageAgg) {
  return { id: u.id, name: u.name, pos: u.pos, team: u.team, games: u.games, targets: u.targets, rec: u.rec, recYds: u.recYds, recTd: u.recTd,
    targetShare: u.tsN ? r1((u.tsSum / u.tsN) * 100) : null, airShare: u.aysN ? r1((u.aysSum / u.aysN) * 100) : null, wopr: u.woprN ? r2(u.woprSum / u.woprN) : null,
    racr: u.airYds > 0 ? r2(u.recYds / u.airYds) : null, adot: u.targets ? r1(u.airYds / u.targets) : null, carries: u.carries, rushYds: u.rushYds, rushTd: u.rushTd };
}
const throwsOut = (t: Throw[]) => t.map(x => [x.ay, x.w, x.r, x.wk, x.opp, x.yds, x.who]);
const meta = (b: NflBundle, auto: boolean) => ({ season: b.season, resolvedAutomatically: auto, updatedAt: b.updatedAt, lastWeek: b.lastWeek, charted: b.charted,
  source: b.charted ? "nflverse play-by-play · FTN Data via nflverse" : "nflverse play-by-play" });

// ── routes ─────────────────────────────────────────────────────────────────
export function registerNflAdvancedRoutes(app: Express): void {
  const wrap = (fn: (req: Request, res: Response) => Promise<any>) => async (req: Request, res: Response) => {
    try {
      const out = await fn(req, res);
      if (out !== undefined) res.json(out);
    } catch (e: any) {
      console.error("[nfl-advanced]", req.path, e?.message);
      res.status(500).json({ error: e?.message ?? "NFL advanced data failed" });
    }
  };
  const need = async (req: Request, res: Response) => {
    const r = await resolveBundle(parseSeason(req.query.season));
    if (!r) { res.status(503).json({ error: "nflverse play-by-play is not available right now. Try again shortly." }); return null; }
    return r;
  };

  // Player Intel — NFL Advanced tab
  app.get("/api/intel/nfl-advanced/:espnId", wrap(async (req, res) => {
    const r = await need(req, res); if (!r) return;
    const { b, auto } = r;
    const ids = await loadIds();
    const espn = String(req.params.espnId);
    const qName = normName(String(req.query.name ?? ""));
    const qPos = String(req.query.pos ?? "").toUpperCase();
    let gsis = ids.byEspn.get(espn)?.gsis ?? null;
    if (!gsis && qName) {
      const cands = ids.byName.get(qName) ?? [];
      gsis = (cands.find(c => !qPos || c.pos === qPos) ?? cands[0])?.gsis ?? null;
    }
    if (!gsis && qName) {
      // last resort: match by name inside this season's data
      for (const u of b.usage.values()) if (normName(u.name) === qName) { gsis = u.id; break; }
    }
    if (!gsis) return { ...meta(b, auto), found: false, message: "No nflverse record matches this player yet." };

    const u = b.usage.get(gsis);
    const qb = b.qbs.get(gsis);
    const ru = b.rushers.get(gsis);
    const rc = b.receivers.get(gsis);
    const pos = (u?.pos ?? ids.byEspn.get(espn)?.pos ?? qPos ?? "").toUpperCase();
    const team = u?.team ?? qb?.team ?? ru?.team ?? rc?.team ?? ids.byEspn.get(espn)?.team ?? "";
    const role = pos === "QB" || (qb && qb.db >= 50) ? "QB" : pos === "RB" || pos === "FB" ? "RB" : pos === "TE" ? "TE" : "WR";
    const next = team ? await nextOpponent(team, b.season) : null;
    const oppT = next ? b.teams.get(next.opp) : undefined;
    const myT = team ? b.teams.get(team) : undefined;

    return {
      ...meta(b, auto), found: true,
      player: { gsis, name: u?.name ?? qb?.name ?? ru?.name ?? rc?.name ?? "", team, pos, role, headshot: u?.headshot ?? null },
      nextOpponent: next,
      league: { zones: zoneOut(b.league.zones), lanes: laneOut(b.league.lanes), pressure: leaguePressOut(b), tendencies: leagueTendOut(b) },
      qb: qb ? {
        ...qbRow(qb), zones: zoneOut(qb.zones), throws: throwsOut(qb.throws),
        weekly: [...qb.weekly.entries()].sort((a, z) => a[0] - z[0]).map(([wk, w]) => ({ week: wk, opp: w.opp, dropbacks: w.db, epa: w.db ? r2(w.epa / w.db) : null, cpoe: w.cpoeN ? r1(w.cpoeSum / w.cpoeN) : null, att: w.att, cmp: w.cmp, yds: w.yds, td: w.td, int: w.int })),
      } : null,
      rushing: ru ? { att: ru.att, lanes: laneOut(ru.lanes) } : null,
      receiving: rc ? { targets: rc.tgt, charted: rc.charted, catchablePct: pct(rc.catchable, rc.charted), drops: rc.drops, dropPct: pct(rc.drops, rc.catchable), contestedPct: pct(rc.contested, rc.charted), created: rc.created, throws: throwsOut(rc.targets) } : null,
      usage: u ? { ...usageRow(u), weekly: u.weekly } : null,
      team: myT ? { tendencies: teamTendOut(myT), weekly: teamWeeklyOut(myT) } : null,
      opponent: oppT ? { team: oppT.team, zones: zoneOut(oppT.defZones), lanes: laneOut(oppT.defLanes), pressure: teamPressOut(oppT), weekly: teamWeeklyOut(oppT) } : null,
    };
  }));

  // Data Breakdown modules
  app.get("/api/data-breakdown/nfl-qb-zones", wrap(async (req, res) => {
    const r = await need(req, res); if (!r) return;
    const { b, auto } = r;
    const qbs = [...b.qbs.values()].filter(q => q.zones.reduce((s, z) => s + z.att, 0) >= 100)
      .map(q => ({ id: q.id, name: q.name, team: q.team, att: q.zones.reduce((s, z) => s + z.att, 0), epa: q.db ? r2(q.epa / q.db) : null, zones: zoneOut(q.zones) }))
      .sort((a, z) => z.att - a.att);
    const defenses = [...b.teams.values()].map(t => ({ id: t.team, name: t.team, team: t.team, att: t.defZones.reduce((s, z) => s + z.att, 0), zones: zoneOut(t.defZones) })).sort((a, z) => a.team.localeCompare(z.team));
    return { ...meta(b, auto), league: zoneOut(b.league.zones), qbs, defenses };
  }));

  app.get("/api/data-breakdown/nfl-rush-direction", wrap(async (req, res) => {
    const r = await need(req, res); if (!r) return;
    const { b, auto } = r;
    const rushers = [...b.rushers.values()].filter(x => x.att >= 40).map(x => ({ id: x.id, name: x.name, team: x.team, att: x.att, lanes: laneOut(x.lanes) })).sort((a, z) => z.att - a.att);
    const defenses = [...b.teams.values()].map(t => ({ id: t.team, name: t.team, team: t.team, att: t.defLanes.reduce((s, l) => s + l.att, 0), lanes: laneOut(t.defLanes) })).sort((a, z) => a.team.localeCompare(z.team));
    return { ...meta(b, auto), league: laneOut(b.league.lanes), rushers, defenses };
  }));

  app.get("/api/data-breakdown/nfl-usage", wrap(async (req, res) => {
    const r = await need(req, res); if (!r) return;
    const { b, auto } = r;
    const rows = [...b.usage.values()].filter(u => u.pos !== "QB" && u.targets >= 15).map(usageRow).sort((a, z) => (z.wopr ?? 0) - (a.wopr ?? 0));
    return { ...meta(b, auto), rows };
  }));

  app.get("/api/data-breakdown/nfl-pressure-blitz", wrap(async (req, res) => {
    const r = await need(req, res); if (!r) return;
    const { b, auto } = r;
    const defenses = [...b.teams.values()].map(teamPressOut).sort((a, z) => (z.blitzPct ?? 0) - (a.blitzPct ?? 0));
    const qbs = [...b.qbs.values()].filter(q => q.db >= 150).map(qbRow).sort((a, z) => z.dropbacks - a.dropbacks);
    return { ...meta(b, auto), league: leaguePressOut(b), defenses, qbs };
  }));

  app.get("/api/data-breakdown/nfl-play-style", wrap(async (req, res) => {
    const r = await need(req, res); if (!r) return;
    const { b, auto } = r;
    const teams = [...b.teams.values()].map(teamTendOut).sort((a, z) => a.team.localeCompare(z.team));
    const receivers = [...b.receivers.values()].filter(x => x.charted >= 30).map(x => ({ id: x.id, name: x.name, team: x.team, targets: x.tgt, charted: x.charted,
      catchablePct: pct(x.catchable, x.charted), drops: x.drops, dropPct: pct(x.drops, x.catchable), contestedPct: pct(x.contested, x.charted), created: x.created })).sort((a, z) => z.targets - a.targets);
    return { ...meta(b, auto), league: leagueTendOut(b), teams, receivers };
  }));

  app.get("/api/data-breakdown/nfl-epa-wp", wrap(async (req, res) => {
    const r = await need(req, res); if (!r) return;
    const { b, auto } = r;
    const teams = [...b.teams.values()].map(t => {
      const w = teamWeeklyOut(t);
      let op = 0, oe = 0, dp = 0, de = 0, os = 0, ds = 0;
      for (const x of t.weekly.values()) { op += x.offPlays; oe += x.offEpa; dp += x.defPlays; de += x.defEpa; os += x.offSucc; ds += x.defSucc; }
      return { id: t.team, team: t.team, name: t.team, offEpa: op ? r3(oe / op) : null, defEpa: dp ? r3(de / dp) : null, offSuccess: pct(os, op), defSuccess: pct(ds, dp), weekly: w };
    }).sort((a, z) => ((z.offEpa ?? 0) - (z.defEpa ?? 0)) - ((a.offEpa ?? 0) - (a.defEpa ?? 0)));
    const games = [...b.games.values()].filter(g => g.wp.length > 20).sort((a, z) => z.week - a.week || a.id.localeCompare(z.id))
      .map(g => ({ id: g.id, week: g.week, home: g.home, away: g.away, homeScore: g.homeScore, awayScore: g.awayScore }));
    return { ...meta(b, auto), teams, games };
  }));

  app.get("/api/data-breakdown/nfl-epa-wp/game/:gameId", wrap(async (req, res) => {
    const r = await need(req, res); if (!r) return;
    const g = r.b.games.get(String(req.params.gameId));
    if (!g) { res.status(404).json({ error: "Game not found" }); return; }
    return { ...meta(r.b, r.auto), game: { id: g.id, week: g.week, home: g.home, away: g.away, homeScore: g.homeScore, awayScore: g.awayScore, wp: g.wp, bigPlays: g.big } };
  }));
}

// Exposed for local testing
export const __test = { getBundle, resolveBundle, loadIds, nextOpponent };
