/**
 * server/savant-statcast.ts
 *
 * Baseball Savant (Statcast) player intelligence for Clubhouse IQ.
 *
 *  Player Intel (per player, MLBAM id):
 *   - /api/intel/statcast/hitter/:id   → percentiles, Luck Meter, contact & discipline,
 *                                        pitch-type run values, bat tracking, swing path,
 *                                        swing timing, expected HR, speed & baserunning,
 *                                        swing/take, year-to-year, rolling form, prop signals
 *                                        and Savant-style visuals (hitting signature,
 *                                        zone heat maps, rolling xwOBA).
 *   - /api/intel/statcast/pitcher/:id  → Luck Meter (ERA vs xERA), strikeout / HR-risk /
 *                                        running-game signals, swing/take, year-to-year and
 *                                        visuals (velocity distributions, pitch mix by count,
 *                                        location texture heat map, rolling xwOBA allowed).
 *   - /api/intel/statcast/matchup/:batterId/:pitcherId → pitch-type matchup grid.
 *   - /api/intel/statcast/pitchers     → pitcher list for the matchup picker.
 *
 *  Data Breakdown (league-wide, live + cached):
 *   - /api/data-breakdown/mlb-luck-meter
 *   - /api/data-breakdown/mlb-hr-quality
 *   - /api/data-breakdown/mlb-speed-steals
 *   - /api/data-breakdown/mlb-swing-take
 *   - /api/data-breakdown/mlb-plate-discipline
 *
 * All data comes from Baseball Savant's public CSV exports (`csv=true`). Every section is
 * optional: if one export fails or changes, the rest of the profile still loads.
 */

import type { Express } from "express";
import axios from "axios";

const SAVANT = "https://baseballsavant.mlb.com";
const HEADERS = { "User-Agent": "Mozilla/5.0 (ClubhouseIQ/1.0; +https://clubhouse-iq.up.railway.app)", Accept: "text/csv,*/*" };
const LB_TTL = 6 * 60 * 60 * 1000;      // leaderboards: 6h
const PITCH_TTL = 6 * 60 * 60 * 1000;   // per-player pitch-level data: 6h
const PROFILE_TTL = 2 * 60 * 60 * 1000; // assembled profiles: 2h

type Row = Record<string, string>;

// ─── Cache ────────────────────────────────────────────────────────────────────
const cache = new Map<string, { ts: number; data: any }>();
const inflight = new Map<string, Promise<any>>();
async function cached<T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < ttl) return hit.data as T;
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const p = (async () => {
    try {
      const data = await fn();
      cache.set(key, { ts: Date.now(), data });
      return data;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  return p;
}

// ─── CSV ──────────────────────────────────────────────────────────────────────
/** Savant sometimes reports rates as 0-1 fractions; normalise to a 0-100 percentage. */
function frac(v: any): number | null {
  const x = n(v);
  if (x == null) return null;
  return r1(Math.abs(x) <= 1 ? x * 100 : x);
}
/** 1 -> 1st, 22 -> 22nd, 71 -> 71st, 13 -> 13th */
function ord(v: any): string {
  const x = Math.round(Number(v));
  if (!Number.isFinite(x)) return "—";
  const m100 = x % 100, m10 = x % 10;
  const suf = m100 >= 11 && m100 <= 13 ? "th" : m10 === 1 ? "st" : m10 === 2 ? "nd" : m10 === 3 ? "rd" : "th";
  return `${x}${suf}`;
}

export function parseSavantCsv(text: string): Row[] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", q = false;
  const t = String(text ?? "").replace(/^\uFEFF/, "");
  if (t.trimStart().startsWith("<")) return []; // HTML page, not CSV
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"') { if (t[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  const [hdr, ...body] = rows;
  if (!hdr) return [];
  // Duplicate header names keep the first occurrence
  return body.map(r => {
    const o: Row = {};
    hdr.forEach((h, i) => { if (!(h in o)) o[h] = r[i] ?? ""; });
    return o;
  });
}

async function savantCsv(path: string, ttl = LB_TTL, timeout = 25000): Promise<Row[]> {
  return cached(`csv:${path}`, ttl, async () => {
    const r = await axios.get(`${SAVANT}${path}`, { timeout, headers: HEADERS, responseType: "text" });
    return parseSavantCsv(String(r.data));
  });
}

/** Safe leaderboard fetch: never throws, returns [] on failure. */
async function lb(path: string): Promise<Row[]> {
  try { return await savantCsv(path); } catch (e: any) {
    console.warn(`[Savant] ${path.split("?")[0]} unavailable: ${e?.message}`);
    return [];
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
const n = (v: any): number | null => {
  if (v == null) return null;
  const s = String(v).trim();
  if (s === "" || s.toLowerCase() === "nan" || s === "null") return null;
  const x = parseFloat(s);
  return Number.isFinite(x) ? x : null;
};
const r1 = (v: number | null, d = 1) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
const pid = (row: Row) => String(row.player_id ?? row.id ?? row.entity_id ?? row.pitcher ?? "");
const findId = (rows: Row[], id: string | number) => rows.find(x => pid(x) === String(id));
const nameOf = (row?: Row) => {
  if (!row) return null;
  const raw = row["last_name, first_name"] ?? row.player_name ?? row.name ?? row.player ?? row.entity_name ?? row.pitcher_name ?? "";
  if (!raw) return null;
  const [last, first] = raw.split(",").map(s => s.trim());
  return first ? `${first} ${last}` : raw;
};
const mean = (xs: Array<number | null | undefined>) => {
  const v = xs.filter((x): x is number => x != null && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
const clamp = (x: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, x));
/** Percentile rank (0-100) of `value` within `values` (higher value = higher pct). */
function pctRank(values: number[], value: number | null): number | null {
  if (value == null || !values.length) return null;
  const below = values.filter(v => v < value).length;
  const eq = values.filter(v => v === value).length;
  return Math.round(((below + eq / 2) / values.length) * 100);
}
function grade(score: number | null): string {
  if (score == null) return "No data";
  if (score >= 80) return "Elite";
  if (score >= 65) return "Strong";
  if (score >= 45) return "Average";
  if (score >= 30) return "Below Avg";
  return "Weak";
}

function etToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function currentSeason(): number {
  return Number(etToday().slice(0, 4));
}

// ─── Leaderboard loaders (per season) ────────────────────────────────────────
const BATTER_CUSTOM =
  "pa,ab,home_run,batting_avg,slg_percent,on_base_percent,woba,xba,xslg,xwoba,xobp,xiso,exit_velocity_avg,launch_angle_avg,sweet_spot_percent,barrel_batted_rate,hard_hit_percent,k_percent,bb_percent,z_swing_percent,oz_swing_percent,whiff_percent,swing_percent,edge_percent,f_strike_percent,meatball_percent,meatball_swing_percent,pull_percent,straightaway_percent,opposite_percent,groundballs_percent,flyballs_percent,linedrives_percent,popups_percent,r_total_stolen_base,r_total_caught_stealing,sprint_speed";
const PITCHER_CUSTOM =
  "p_formatted_ip,pa,p_era,batting_avg,slg_percent,woba,xba,xslg,xwoba,xera,k_percent,bb_percent,whiff_percent,oz_swing_percent,barrel_batted_rate,hard_hit_percent,home_run,p_strikeout,groundballs_percent,flyballs_percent,exit_velocity_avg";
const YOY_BATTER = "pa,woba,xwoba,xba,xslg,exit_velocity_avg,barrel_batted_rate,hard_hit_percent,k_percent,bb_percent,oz_swing_percent,whiff_percent,sprint_speed,avg_swing_speed,squared_up_swing,attack_angle";
const YOY_PITCHER = "pa,p_era,woba,xwoba,xera,k_percent,bb_percent,whiff_percent,oz_swing_percent,barrel_batted_rate,hard_hit_percent,exit_velocity_avg";

const L = {
  batterCustom: (y: number) => lb(`/leaderboard/custom?year=${y}&type=batter&filter=&min=1&selections=${BATTER_CUSTOM}&csv=true`),
  pitcherCustom: (y: number) => lb(`/leaderboard/custom?year=${y}&type=pitcher&filter=&min=1&selections=${PITCHER_CUSTOM}&csv=true`),
  batterPctl: (y: number) => lb(`/leaderboard/percentile-rankings?type=batter&year=${y}&csv=true`),
  pitcherPctl: (y: number) => lb(`/leaderboard/percentile-rankings?type=pitcher&year=${y}&csv=true`),
  batterExpected: (y: number) => lb(`/leaderboard/expected_statistics?type=batter&year=${y}&position=&team=&filterType=pa&min=q&csv=true`),
  pitcherExpected: (y: number) => lb(`/leaderboard/expected_statistics?type=pitcher&year=${y}&position=&team=&filterType=pa&min=q&csv=true`),
  batterArsenal: (y: number) => lb(`/leaderboard/pitch-arsenal-stats?type=batter&pitchType=&year=${y}&team=&min=1&csv=true`),
  pitcherArsenal: (y: number) => lb(`/leaderboard/pitch-arsenal-stats?type=pitcher&pitchType=&year=${y}&team=&min=1&csv=true`),
  batTracking: (y: number) => lb(`/leaderboard/bat-tracking?type=batter&year=${y}&min=1&csv=true`),
  swingPath: (y: number) => lb(`/leaderboard/bat-tracking/swing-path-attack-angle?dateStart=${y}-01-01&dateEnd=${y}-12-31&gameType=Regular&minSwings=1&minGroupSwings=1&seasonStart=${y}&seasonEnd=${y}&type=batter&csv=true`),
  swingTiming: (y: number) => lb(`/leaderboard/bat-tracking/swing-timing-miss-distance?type=batter&year=${y}&csv=true`),
  homeRuns: (y: number) => lb(`/leaderboard/home-runs?year=${y}&type=batter&csv=true`),
  sprint: (y: number) => lb(`/leaderboard/sprint_speed?year=${y}&position=&team=&min=0&csv=true`),
  baserunning: (y: number) => lb(`/leaderboard/baserunning-run-value?game_type=Regular&season_start=${y}&season_end=${y}&sortColumn=runner_runs_tot&sortDirection=desc&split=no&n=0&team=&type=Batter&with_team_only=1&csv=true`),
  basestealing: (y: number) => lb(`/leaderboard/basestealing-run-value?game_type=Regular&n=0&season_end=${y}&season_start=${y}&split=no&team=&type=Batter&with_team_only=1&csv=true`),
  swingTakeBatter: (y: number) => lb(`/leaderboard/swing-take?year=${y}&team=&group=Batter&type=All&sub_type=null&min=1&csv=true`),
  swingTakePitcher: (y: number) => lb(`/leaderboard/swing-take?year=${y}&team=&group=Pitcher&type=All&sub_type=null&min=1&csv=true`),
  pitcherRunning: (y: number) => lb(`/leaderboard/pitcher-running-game?year=${y}&csv=true`),
  yoyBatter: (y: number) => lb(`/leaderboard/custom?year=${[y, y - 1, y - 2, y - 3].join(",")}&type=batter&filter=&min=1&selections=${YOY_BATTER}&csv=true`),
  yoyPitcher: (y: number) => lb(`/leaderboard/custom?year=${[y, y - 1, y - 2, y - 3].join(",")}&type=pitcher&filter=&min=1&selections=${YOY_PITCHER}&csv=true`),
};

/** Pick the latest season that has data for this player (current, then previous). */
async function resolveSeason(id: string, group: "batter" | "pitcher"): Promise<number> {
  const cy = currentSeason();
  for (const y of [cy, cy - 1]) {
    const rows = group === "batter" ? await L.batterCustom(y) : await L.pitcherCustom(y);
    if (findId(rows, id)) return y;
  }
  return cy;
}

// ─── Pitch-level data (Statcast Search) ──────────────────────────────────────
async function playerPitches(id: string, season: number, group: "batter" | "pitcher"): Promise<Row[]> {
  const lookup = group === "batter" ? "batters_lookup" : "pitchers_lookup";
  const path = `/statcast_search/csv?all=true&hfGT=R%7C&hfSea=${season}%7C&player_type=${group}&${lookup}%5B%5D=${id}&type=details&min_pitches=0&min_results=0`;
  try {
    return await savantCsv(path, PITCH_TTL, 60000);
  } catch (e: any) {
    console.warn(`[Savant] pitch data ${group} ${id} unavailable: ${e?.message}`);
    return [];
  }
}

const SWING = new Set(["swinging_strike", "swinging_strike_blocked", "foul", "foul_tip", "hit_into_play", "foul_bunt", "missed_bunt", "bunt_foul_tip"]);
const WHIFF = new Set(["swinging_strike", "swinging_strike_blocked", "foul_tip", "missed_bunt"]);
const HIT = new Set(["single", "double", "triple", "home_run"]);

function sortChrono(rows: Row[]): Row[] {
  return [...rows].sort((a, b) =>
    a.game_date === b.game_date
      ? (n(a.at_bat_number)! - n(b.at_bat_number)!) || (n(a.pitch_number)! - n(b.pitch_number)!)
      : a.game_date < b.game_date ? -1 : 1);
}

/** PA-ending rows → xwOBA value per PA (contact = estimated xwOBA, otherwise wOBA value). */
function paXwoba(rows: Row[]) {
  return sortChrono(rows)
    .filter(r => r.events && n(r.woba_denom) === 1)
    .map(r => {
      const est = n(r.estimated_woba_using_speedangle);
      const val = r.description === "hit_into_play" && est != null ? est : (n(r.woba_value) ?? 0);
      return { date: r.game_date, x: val, w: n(r.woba_value) ?? 0 };
    });
}

function rollingSeries(pas: Array<{ date: string; x: number; w: number }>, window = 50) {
  const out: Array<{ i: number; date: string; xwoba: number; woba: number }> = [];
  if (pas.length < Math.min(window, 20)) return out;
  const win = Math.min(window, pas.length);
  let sx = 0, sw = 0;
  for (let i = 0; i < pas.length; i++) {
    sx += pas[i].x; sw += pas[i].w;
    if (i >= win) { sx -= pas[i - win].x; sw -= pas[i - win].w; }
    if (i >= win - 1) out.push({ i: i + 1, date: pas[i].date, xwoba: +(sx / win).toFixed(3), woba: +(sw / win).toFixed(3) });
  }
  // Downsample to ≤160 points
  const step = Math.max(1, Math.ceil(out.length / 160));
  return out.filter((_, k) => k % step === 0 || k === out.length - 1);
}

/** Form windows anchored to the player's last game (works in the offseason too). */
function formWindows(rows: Row[]) {
  if (!rows.length) return null;
  const last = rows.reduce((m, r) => (r.game_date > m ? r.game_date : m), "");
  const lastMs = new Date(`${last}T12:00:00Z`).getTime();
  const within = (days: number) => rows.filter(r => lastMs - new Date(`${r.game_date}T12:00:00Z`).getTime() <= days * 86400000);
  const summarize = (rs: Row[]) => {
    const pas = paXwoba(rs);
    const bbe = rs.filter(r => r.description === "hit_into_play" && n(r.launch_speed) != null);
    const hard = bbe.filter(r => n(r.launch_speed)! >= 95).length;
    const barrels = bbe.filter(r => r.launch_speed_angle === "6").length;
    const swings = rs.filter(r => SWING.has(r.description)).length;
    const whiffs = rs.filter(r => WHIFF.has(r.description)).length;
    const ks = rs.filter(r => r.events === "strikeout" || r.events === "strikeout_double_play").length;
    const hits = rs.filter(r => HIT.has(r.events)).length;
    const abEvents = rs.filter(r => r.events && n(r.woba_denom) === 1 && !["walk", "intent_walk", "hit_by_pitch", "sac_fly", "sac_bunt", "catcher_interf"].includes(r.events)).length;
    return {
      pa: pas.length,
      xwoba: pas.length ? +(pas.reduce((s, p) => s + p.x, 0) / pas.length).toFixed(3) : null,
      woba: pas.length ? +(pas.reduce((s, p) => s + p.w, 0) / pas.length).toFixed(3) : null,
      avg: abEvents ? +(hits / abEvents).toFixed(3) : null,
      hardHitPct: bbe.length ? r1((hard / bbe.length) * 100) : null,
      barrelPct: bbe.length ? r1((barrels / bbe.length) * 100) : null,
      avgEV: bbe.length ? r1(bbe.reduce((s, r) => s + n(r.launch_speed)!, 0) / bbe.length) : null,
      whiffPct: swings ? r1((whiffs / swings) * 100) : null,
      kPct: pas.length ? r1((ks / pas.length) * 100) : null,
    };
  };
  const season = summarize(rows), d15 = summarize(within(15)), d30 = summarize(within(30));
  const delta = d15.xwoba != null && season.xwoba != null ? +(d15.xwoba - season.xwoba).toFixed(3) : null;
  return {
    lastGame: last,
    season, d15, d30,
    trend: delta == null || d15.pa < 15 ? "steady" : delta >= 0.03 ? "hot" : delta <= -0.03 ? "cold" : "steady",
    delta15: delta,
  };
}

/** Savant zones 1-9 (heart grid) + 11-14 (outer quadrants). */
function zoneGrid(rows: Row[], perspective: "batter" | "pitcher") {
  const zones: Record<string, any> = {};
  for (const z of [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14]) zones[z] = { pitches: 0, swings: 0, whiffs: 0, bbe: 0, xwobaSum: 0, rv: 0 };
  for (const r of rows) {
    const z = zones[r.zone];
    if (!z) continue;
    z.pitches++;
    if (SWING.has(r.description)) z.swings++;
    if (WHIFF.has(r.description)) z.whiffs++;
    const est = n(r.estimated_woba_using_speedangle);
    if (r.description === "hit_into_play" && est != null) { z.bbe++; z.xwobaSum += est; }
    const dre = n(r.delta_run_exp);
    if (dre != null) z.rv += perspective === "batter" ? dre : -dre;
  }
  const total = rows.filter(r => zones[r.zone]).length || 1;
  return Object.entries(zones).map(([zone, z]: any) => ({
    zone: +zone,
    pitches: z.pitches,
    pitchPct: r1((z.pitches / total) * 100),
    swingPct: z.pitches ? r1((z.swings / z.pitches) * 100) : null,
    whiffPct: z.swings ? r1((z.whiffs / z.swings) * 100) : null,
    xwobacon: z.bbe ? +(z.xwobaSum / z.bbe).toFixed(3) : null,
    runValue: r1(z.rv, 1),
  }));
}

/** Hitting Signature: exit velocity × launch angle of every batted ball. */
function hittingSignature(rows: Row[]) {
  const bbe = rows.filter(r => r.description === "hit_into_play" && n(r.launch_speed) != null && n(r.launch_angle) != null);
  const pts = bbe.map(r => [
    r1(n(r.launch_speed)!, 1), Math.round(n(r.launch_angle)!),
    r.events === "home_run" ? "hr" : HIT.has(r.events) ? "hit" : "out",
    r.launch_speed_angle === "6" ? 1 : 0,
  ]);
  const step = Math.max(1, Math.ceil(pts.length / 700));
  return { count: pts.length, points: pts.filter((_, i) => i % step === 0) };
}

const COUNT_GROUPS: Array<{ key: string; label: string; test: (b: number, s: number) => boolean }> = [
  { key: "first", label: "First Pitch (0-0)", test: (b, s) => b === 0 && s === 0 },
  { key: "ahead", label: "Pitcher Ahead", test: (b, s) => s > b && s < 2 },
  { key: "even", label: "Even (1-1, 2-2)", test: (b, s) => b === s && b > 0 && s < 2 },
  { key: "behind", label: "Pitcher Behind", test: (b, s) => b > s },
  { key: "twoStrike", label: "Two Strikes", test: (_b, s) => s === 2 },
];
/** Spray chart: every batted ball with a hit location (Savant hc_x / hc_y, home plate ≈ 125.42, 198.27). */
function sprayChart(rows: Row[]) {
  const stand = (() => { const c: Record<string, number> = {}; for (const r of rows) if (r.stand) c[r.stand] = (c[r.stand] ?? 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1]).map(e => e[0]); })();
  const bb: Record<string, string> = { ground_ball: "g", line_drive: "l", fly_ball: "f", popup: "p" };
  const points: Array<[number, number, string, string, number | null, number | null, string]> = [];
  const dir = { pull: 0, center: 0, oppo: 0 };
  for (const r of rows) {
    const x = n(r.hc_x), y = n(r.hc_y);
    if (x == null || y == null || r.type !== "X") continue;
    const res = r.events === "home_run" ? "hr" : HIT.has(r.events) ? "hit" : "out";
    const ang = (Math.atan2(x - 125.42, 198.27 - y) * 180) / Math.PI; // − = left field, + = right field
    const side = r.stand || stand[0] || "R";
    const d = Math.abs(ang) <= 15 ? "center" : (ang < 0) === (side === "R") ? "pull" : "oppo";
    dir[d as keyof typeof dir]++;
    points.push([r1(x, 1)!, r1(y, 1)!, res, bb[r.bb_type] ?? "", r1(n(r.launch_speed)), n(r.hit_distance_sc), side]);
  }
  const total = points.length;
  return total ? {
    count: total, stand: stand.length > 1 ? "S" : stand[0] ?? null, points,
    split: { pullPct: r1((dir.pull / total) * 100), centerPct: r1((dir.center / total) * 100), oppoPct: r1((dir.oppo / total) * 100) },
  } : null;
}

function pitchMixByCount(rows: Row[]) {
  const types = new Map<string, string>();
  for (const r of rows) if (r.pitch_type) types.set(r.pitch_type, r.pitch_name || r.pitch_type);
  return COUNT_GROUPS.map(g => {
    const rs = rows.filter(r => r.pitch_type && g.test(n(r.balls) ?? 0, n(r.strikes) ?? 0));
    const mix: Record<string, number> = {};
    for (const r of rs) mix[r.pitch_type] = (mix[r.pitch_type] ?? 0) + 1;
    return {
      key: g.key, label: g.label, pitches: rs.length,
      mix: Array.from(types.keys()).map(t => ({ type: t, name: types.get(t), pct: rs.length ? r1(((mix[t] ?? 0) / rs.length) * 100) : 0 }))
        .filter(m => (m.pct ?? 0) > 0).sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0)),
    };
  });
}

function velocityDistributions(rows: Row[]) {
  const byType = new Map<string, Row[]>();
  for (const r of rows) if (r.pitch_type && n(r.release_speed) != null) (byType.get(r.pitch_type) ?? byType.set(r.pitch_type, []).get(r.pitch_type)!).push(r);
  const total = rows.length || 1;
  return Array.from(byType.entries()).filter(([, rs]) => rs.length >= 10).map(([type, rs]: [string, Row[]]) => {
    const v = rs.map(r => n(r.release_speed)!).sort((a, b) => a - b);
    const bins: Record<string, number> = {};
    for (const x of v) { const b = Math.round(x); bins[b] = (bins[b] ?? 0) + 1; }
    const q = (p: number) => v[Math.min(v.length - 1, Math.floor(p * (v.length - 1)))];
    const spin = rs.map(r => n(r.release_spin_rate)).filter((x): x is number => x != null);
    return {
      type, name: rs[0].pitch_name || type, pitches: rs.length, usage: r1((rs.length / total) * 100),
      avg: r1(v.reduce((a, b) => a + b, 0) / v.length), min: q(0.02), max: q(0.98), p10: q(0.1), p90: q(0.9),
      spin: spin.length ? Math.round(spin.reduce((a, b) => a + b, 0) / spin.length) : null,
      bins: Object.entries(bins).map(([mph, c]) => ({ mph: +mph, count: c })).sort((a, b) => a.mph - b.mph),
    };
  }).sort((a, b) => b.pitches - a.pitches);
}

/** Texture heat map: pitch-location density on a 0.25 ft grid, per pitch type. */
function locationTexture(rows: Row[]) {
  const cell = 0.25, x0 = -2, z0 = 0.5, cols = 16, rowsN = 16;
  const build = (rs: Row[]) => {
    const grid = Array.from({ length: rowsN }, () => Array(cols).fill(0));
    let max = 0;
    for (const r of rs) {
      const x = n(r.plate_x), z = n(r.plate_z);
      if (x == null || z == null) continue;
      const c = Math.floor((x - x0) / cell), k = Math.floor((z - z0) / cell);
      if (c < 0 || c >= cols || k < 0 || k >= rowsN) continue;
      grid[k][c]++; if (grid[k][c] > max) max = grid[k][c];
    }
    return { grid, max, n: rs.length };
  };
  const types = Array.from(new Set(rows.map(r => r.pitch_type).filter(Boolean)));
  const out: Record<string, any> = { ALL: build(rows) };
  for (const t of types) { const rs = rows.filter(r => r.pitch_type === t); if (rs.length >= 25) out[t] = build(rs); }
  const szTop = mean(rows.map(r => n(r.sz_top))) ?? 3.4, szBot = mean(rows.map(r => n(r.sz_bot))) ?? 1.6;
  return { cell, x0, z0, cols, rows: rowsN, szTop: r1(szTop, 2), szBot: r1(szBot, 2), byType: out };
}

// ─── Year to year ─────────────────────────────────────────────────────────────
function yearToYear(rows: Row[], id: string, metrics: Array<{ key: string; label: string; fmt: string; lowerIsBetter?: boolean }>) {
  const mine = rows.filter(r => pid(r) === String(id)).sort((a, b) => +a.year - +b.year);
  if (!mine.length) return null;
  return {
    seasons: mine.map(r => +r.year),
    metrics: metrics.map(m => {
      const values = mine.map(r => n(r[m.key]));
      const lastTwo = values.filter(v => v != null) as number[];
      const delta = lastTwo.length >= 2 ? lastTwo[lastTwo.length - 1] - lastTwo[lastTwo.length - 2] : null;
      return { ...m, values, delta: delta == null ? null : +delta.toFixed(m.fmt === "avg" ? 3 : m.fmt === "era" ? 2 : 1) };
    }).filter(m => m.values.some(v => v != null)),
  };
}

// ─── Next opponent (MLB Stats API schedule) ─────────────────────────────────
async function nextOpponentPitcher(id: string) {
  try {
    const p = await axios.get(`https://statsapi.mlb.com/api/v1/people/${id}?hydrate=currentTeam`, { timeout: 8000 });
    const teamId = p.data?.people?.[0]?.currentTeam?.id;
    if (!teamId) return null;
    const start = etToday();
    const end = new Date(Date.parse(`${start}T12:00:00Z`) + 3 * 86400000).toISOString().slice(0, 10);
    const s = await axios.get(`https://statsapi.mlb.com/api/v1/schedule?sportId=1&teamId=${teamId}&startDate=${start}&endDate=${end}&hydrate=probablePitcher`, { timeout: 8000 });
    for (const d of s.data?.dates ?? []) {
      for (const g of d.games ?? []) {
        const st = String(g.status?.abstractGameState ?? "").toLowerCase();
        if (st === "final") continue;
        const side = g.teams?.home?.team?.id === teamId ? "home" : "away";
        const opp = side === "home" ? g.teams?.away : g.teams?.home;
        if (opp?.probablePitcher?.id) {
          return { id: String(opp.probablePitcher.id), name: opp.probablePitcher.fullName, team: opp.team?.name ?? null, gameDate: g.gameDate ?? null };
        }
      }
    }
  } catch { /* optional */ }
  return null;
}

// ─── Hitter profile ──────────────────────────────────────────────────────────
export async function buildHitterProfile(id: string) {
  return cached(`hitter:${id}`, PROFILE_TTL, async () => {
    const season = await resolveSeason(id, "batter");
    const [custom, pctl, arsenal, bt, sp, st, hr, sprint, bsr, steal, swingTake, yoy, pitches, nextOpp] = await Promise.all([
      L.batterCustom(season), L.batterPctl(season), L.batterArsenal(season), L.batTracking(season), L.swingPath(season),
      L.swingTiming(season), L.homeRuns(season), L.sprint(season), L.baserunning(season), L.basestealing(season),
      L.swingTakeBatter(season), L.yoyBatter(season), playerPitches(id, season, "batter"), nextOpponentPitcher(id),
    ]);
    const c = findId(custom, id), p = findId(pctl, id);
    if (!c && !p && !pitches.length) return { season, found: false };

    const P = (k: string) => n(p?.[k]);
    const metric = (label: string, value: number | null, percentile: number | null, fmt: string) => ({ label, value, percentile, fmt });
    const btRow = findId(bt, id), spRow = findId(sp, id), stRow = findId(st, id);
    const percentiles = [
      metric("xwOBA", n(c?.xwoba), P("xwoba"), "avg"),
      metric("xBA", n(c?.xba), P("xba"), "avg"),
      metric("xSLG", n(c?.xslg), P("xslg"), "avg"),
      metric("Avg Exit Velo", n(c?.exit_velocity_avg), P("exit_velocity"), "mph"),
      metric("Max Exit Velo", (() => { const evs = pitches.map(r => n(r.launch_speed)).filter((v): v is number => v != null); return evs.length ? r1(Math.max(...evs)) : null; })(), P("max_ev"), "mph"),
      metric("Barrel %", n(c?.barrel_batted_rate), P("brl_percent"), "pct"),
      metric("Hard-Hit %", n(c?.hard_hit_percent), P("hard_hit_percent"), "pct"),
      metric("Bat Speed", r1(n(btRow?.avg_bat_speed)), P("bat_speed"), "mph"),
      metric("Squared-Up %", btRow ? r1(n(btRow.squared_up_per_swing)! * 100) : null, P("squared_up_rate"), "pct"),
      metric("Chase %", n(c?.oz_swing_percent), P("chase_percent"), "pct"),
      metric("Whiff %", n(c?.whiff_percent), P("whiff_percent"), "pct"),
      metric("K %", n(c?.k_percent), P("k_percent"), "pct"),
      metric("BB %", n(c?.bb_percent), P("bb_percent"), "pct"),
      metric("Sprint Speed", n(c?.sprint_speed), P("sprint_speed"), "fts"),
      metric("OAA", null, P("oaa"), "num"),
      metric("Arm Strength", null, P("arm_strength"), "mph"),
    ].filter(m => m.value != null || m.percentile != null);

    // Luck Meter
    const woba = n(c?.woba), xwoba = n(c?.xwoba), ba = n(c?.batting_avg), xba = n(c?.xba), slg = n(c?.slg_percent), xslg = n(c?.xslg);
    const gap = woba != null && xwoba != null ? +(xwoba - woba).toFixed(3) : null;
    const luck = {
      rows: [
        { label: "BA", actual: ba, expected: xba, diff: ba != null && xba != null ? +(xba - ba).toFixed(3) : null },
        { label: "SLG", actual: slg, expected: xslg, diff: slg != null && xslg != null ? +(xslg - slg).toFixed(3) : null },
        { label: "wOBA", actual: woba, expected: xwoba, diff: gap },
      ],
      gap,
      verdict: gap == null ? "No data" : gap >= 0.02 ? "Unlucky — due to rise" : gap <= -0.02 ? "Lucky — due to cool off" : "Results match contact",
      tone: gap == null ? "neutral" : gap >= 0.02 ? "buy" : gap <= -0.02 ? "sell" : "neutral",
    };

    // Batted ball & discipline
    const battedBall = c ? {
      launchAngle: n(c.launch_angle_avg), sweetSpotPct: n(c.sweet_spot_percent),
      gbPct: n(c.groundballs_percent), fbPct: n(c.flyballs_percent), ldPct: n(c.linedrives_percent), puPct: n(c.popups_percent),
      pullPct: n(c.pull_percent), straightPct: n(c.straightaway_percent), oppoPct: n(c.opposite_percent),
    } : null;
    const discipline = c ? {
      zoneSwingPct: n(c.z_swing_percent), chasePct: n(c.oz_swing_percent), whiffPct: n(c.whiff_percent), swingPct: n(c.swing_percent),
      edgePct: n(c.edge_percent), firstStrikePct: n(c.f_strike_percent), meatballPct: n(c.meatball_percent), meatballSwingPct: n(c.meatball_swing_percent),
      kPct: n(c.k_percent), bbPct: n(c.bb_percent),
    } : null;

    // Pitch types
    const pitchTypes = arsenal.filter(r => pid(r) === id).map(r => ({
      type: r.pitch_type, name: r.pitch_name, pitches: n(r.pitches), usage: n(r.pitch_usage), pa: n(r.pa),
      rv: r1(n(r.run_value), 1), rv100: r1(n(r.run_value_per_100), 1), ba: n(r.ba), slg: n(r.slg), woba: n(r.woba),
      xwoba: n(r.est_woba), whiffPct: n(r.whiff_percent), kPct: n(r.k_percent), hardHitPct: n(r.hard_hit_percent), putAway: n(r.put_away),
    })).sort((a, b) => (b.pitches ?? 0) - (a.pitches ?? 0));

    // Bat tracking / swing path / timing
    const batTracking = btRow ? {
      batSpeed: r1(n(btRow.avg_bat_speed)), fastSwingPct: r1(n(btRow.hard_swing_rate)! * 100), swingLength: r1(n(btRow.swing_length), 2),
      squaredUpPct: r1(n(btRow.squared_up_per_swing)! * 100), blastPct: r1(n(btRow.blast_per_swing)! * 100),
      swords: n(btRow.swords), competitiveSwings: n(btRow.swings_competitive),
    } : null;
    const swingPath = spRow ? {
      attackAngle: r1(n(spRow.attack_angle)), idealAttackAnglePct: r1(n(spRow.ideal_attack_angle_rate)! * 100),
      attackDirection: r1(n(spRow.attack_direction)), swingTilt: r1(n(spRow.swing_tilt)),
    } : null;
    const swingTiming = stRow ? {
      missDistance: r1(n(stRow.miss_distance)), earlyPct: frac(stRow.early_percent), onTimePct: frac(stRow.on_time_percent), latePct: frac(stRow.late_percent),
      perfectPct: frac(stRow.perfect_percent), flawedPct: frac(stRow.flawed_percent),
    } : null;

    // Expected home runs
    const hrRow = findId(hr, id);
    const homeRuns = hrRow ? {
      hr: n(hrRow.hr_total), xhr: n(hrRow.xhr), diff: n(hrRow.xhr_diff), noDoubters: n(hrRow.no_doubters), mostlyGone: n(hrRow.mostly_gone),
      doubters: n(hrRow.doubters), noDoubterPct: n(hrRow.no_doubter_per), avgTrot: n(hrRow.avg_hr_trot),
    } : null;

    // Speed & baserunning
    const sRow = findId(sprint, id), bRow = findId(bsr, id), stealRow = findId(steal, id);
    const attemptRates = steal.map(r => n(r.rate_sbx)).filter((x): x is number => x != null);
    const speed = (sRow || bRow || stealRow) ? {
      sprintSpeed: n(sRow?.sprint_speed) ?? n(c?.sprint_speed), hpTo1b: n(sRow?.hp_to_1b), bolts: n(sRow?.bolts),
      baserunningRuns: r1(n(bRow?.runner_runs_tot)), extraBaseRuns: r1(n(bRow?.runner_runs_XB)), stealRuns: r1(n(stealRow?.runs_stolen_on_running_act)),
      sb: n(stealRow?.n_sb) ?? n(c?.r_total_stolen_base), cs: n(stealRow?.n_cs) ?? n(c?.r_total_caught_stealing),
      attemptRatePctl: pctRank(attemptRates, n(stealRow?.rate_sbx)), leadDistance: r1(n(stealRow?.r_primary_lead)),
    } : null;

    // Swing / take
    const stk = findId(swingTake, id);
    const swingTakeRv = stk ? {
      heart: r1(n(stk.runs_heart)), shadow: r1(n(stk.runs_shadow)), chase: r1(n(stk.runs_chase)), waste: r1(n(stk.runs_waste)), all: r1(n(stk.runs_all)),
    } : null;

    // Year-to-year
    const yoyData = yearToYear(yoy, id, [
      { key: "xwoba", label: "xwOBA", fmt: "avg" }, { key: "woba", label: "wOBA", fmt: "avg" }, { key: "xba", label: "xBA", fmt: "avg" },
      { key: "xslg", label: "xSLG", fmt: "avg" }, { key: "exit_velocity_avg", label: "Exit Velo", fmt: "mph" },
      { key: "barrel_batted_rate", label: "Barrel %", fmt: "pct" }, { key: "hard_hit_percent", label: "Hard-Hit %", fmt: "pct" },
      { key: "avg_swing_speed", label: "Bat Speed", fmt: "mph" }, { key: "attack_angle", label: "Attack Angle", fmt: "deg" },
      { key: "k_percent", label: "K %", fmt: "pct", lowerIsBetter: true }, { key: "bb_percent", label: "BB %", fmt: "pct" },
      { key: "oz_swing_percent", label: "Chase %", fmt: "pct", lowerIsBetter: true }, { key: "whiff_percent", label: "Whiff %", fmt: "pct", lowerIsBetter: true },
      { key: "sprint_speed", label: "Sprint Speed", fmt: "fts" },
    ]);

    // Form & visuals from pitch-level data
    const form = formWindows(pitches);
    const visuals = pitches.length ? {
      pitches: pitches.length,
      signature: hittingSignature(pitches),
      spray: sprayChart(pitches),
      zones: zoneGrid(pitches, "batter"),
      rolling: rollingSeries(paXwoba(pitches), 50),
    } : null;

    // Prop signals
    const reasons = (xs: Array<string | false | null | undefined>) => xs.filter(Boolean) as string[];
    const hrBase = mean([P("brl_percent"), P("xslg"), P("max_ev"), P("hard_hit_percent"), P("bat_speed")]);
    const hrAdj = homeRuns?.diff != null ? clamp(-homeRuns.diff * 2, -8, 8) : 0; // xHR above HR (negative diff) = due
    const hrScore = hrBase == null ? null : Math.round(clamp(hrBase + hrAdj + (form?.trend === "hot" ? 4 : form?.trend === "cold" ? -4 : 0)));
    const contactBase = mean([P("xba"), P("k_percent"), P("whiff_percent"), P("squared_up_rate")]);
    const contactScore = contactBase == null ? null : Math.round(clamp(contactBase + (gap != null ? clamp(gap * 200, -6, 6) : 0) + (form?.trend === "hot" ? 4 : form?.trend === "cold" ? -4 : 0)));
    const kBase = mean([P("k_percent"), P("whiff_percent"), P("chase_percent")]);
    const kRisk = kBase == null ? null : Math.round(clamp(100 - kBase));
    const sbBase = speed ? mean([P("sprint_speed"), speed.attemptRatePctl]) : null;
    const sbScore = sbBase == null ? null : Math.round(clamp(sbBase));

    const signals = [
      {
        key: "hr", label: "Home Run Power", score: hrScore, grade: grade(hrScore), prop: "HR / Total Bases",
        reasons: reasons([
          P("brl_percent") != null && `Barrel % ranks in the ${ord(P("brl_percent"))} percentile`,
          P("max_ev") != null && `Max exit velo ${ord(P("max_ev"))} percentile`,
          homeRuns?.xhr != null && `${homeRuns.hr} HR vs ${homeRuns.xhr} expected (${(homeRuns.diff ?? 0) > 0 ? "+" : ""}${homeRuns.diff})`,
          homeRuns?.noDoubterPct != null && `${homeRuns.noDoubterPct}% of homers were no-doubters`,
        ]),
      },
      {
        key: "hits", label: "Hit / Contact", score: contactScore, grade: grade(contactScore), prop: "Hits / Beat the Streak",
        reasons: reasons([
          P("xba") != null && `xBA ${n(c?.xba)?.toFixed(3).replace(/^0/, "")} (${ord(P("xba"))} pct)`,
          P("k_percent") != null && `Strikeout avoidance ${ord(P("k_percent"))} pct`,
          gap != null && `xwOBA ${gap >= 0 ? "+" : ""}${gap.toFixed(3)} vs actual wOBA`,
          form && form.trend !== "steady" && `Last 15 days: ${form.trend === "hot" ? "hot" : "cold"} (${form.delta15! >= 0 ? "+" : ""}${form.delta15} xwOBA)`,
        ]),
      },
      {
        key: "k", label: "Strikeout Risk", score: kRisk, grade: kRisk == null ? "No data" : kRisk >= 65 ? "High" : kRisk >= 45 ? "Moderate" : "Low", prop: "Batter Strikeouts", inverse: true,
        reasons: reasons([
          n(c?.k_percent) != null && `K% ${n(c?.k_percent)}%`,
          n(c?.whiff_percent) != null && `Whiff% ${n(c?.whiff_percent)}%`,
          n(c?.oz_swing_percent) != null && `Chase% ${n(c?.oz_swing_percent)}%`,
          swingTiming?.latePct != null && `Late on ${swingTiming.latePct}% of swings`,
        ]),
      },
      {
        key: "sb", label: "Stolen Base Edge", score: sbScore, grade: grade(sbScore), prop: "Stolen Bases",
        reasons: reasons([
          speed?.sprintSpeed != null && `Sprint speed ${speed.sprintSpeed} ft/s (${ord(P("sprint_speed"))} pct)`,
          speed?.sb != null && `${speed.sb} SB / ${speed.cs ?? 0} CS`,
          speed?.attemptRatePctl != null && `Steal attempt rate ${ord(speed.attemptRatePctl)} pct`,
          speed?.stealRuns != null && `Basestealing runs ${speed.stealRuns >= 0 ? "+" : ""}${speed.stealRuns}`,
        ]),
      },
    ];

    return {
      found: true, group: "batter", season, name: nameOf(c) ?? nameOf(p), pa: n(c?.pa),
      percentiles, luck, battedBall, discipline, pitchTypes, batTracking, swingPath, swingTiming, homeRuns, speed,
      swingTake: swingTakeRv, yoy: yoyData, form, visuals, signals, nextOpponent: nextOpp,
      source: "Baseball Savant (Statcast)", updatedAt: new Date().toISOString(),
    };
  });
}

// ─── Pitcher profile ─────────────────────────────────────────────────────────
export async function buildPitcherProfile(id: string) {
  return cached(`pitcher:${id}`, PROFILE_TTL, async () => {
    const season = await resolveSeason(id, "pitcher");
    const [custom, pctl, running, swingTake, yoy, pitches] = await Promise.all([
      L.pitcherCustom(season), L.pitcherPctl(season), L.pitcherRunning(season), L.swingTakePitcher(season), L.yoyPitcher(season),
      playerPitches(id, season, "pitcher"),
    ]);
    const c = findId(custom, id), p = findId(pctl, id);
    if (!c && !p && !pitches.length) return { season, found: false };
    const P = (k: string) => n(p?.[k]);

    const era = n(c?.p_era), xera = n(c?.xera), woba = n(c?.woba), xwoba = n(c?.xwoba);
    const eraGap = era != null && xera != null ? +(era - xera).toFixed(2) : null;
    const luck = {
      rows: [
        { label: "ERA", actual: era, expected: xera, diff: eraGap, fmt: "era" },
        { label: "BA", actual: n(c?.batting_avg), expected: n(c?.xba), diff: n(c?.batting_avg) != null && n(c?.xba) != null ? +(n(c?.batting_avg)! - n(c?.xba)!).toFixed(3) : null, fmt: "avg" },
        { label: "wOBA", actual: woba, expected: xwoba, diff: woba != null && xwoba != null ? +(woba - xwoba).toFixed(3) : null, fmt: "avg" },
      ],
      gap: eraGap,
      verdict: eraGap == null ? "No data" : eraGap >= 0.5 ? "Unlucky — ERA should drop" : eraGap <= -0.5 ? "Lucky — ERA likely to rise" : "ERA matches contact allowed",
      tone: eraGap == null ? "neutral" : eraGap >= 0.5 ? "buy" : eraGap <= -0.5 ? "sell" : "neutral",
    };

    const runRows = running.filter(r => (r.key_target_base ?? "All") === "All");
    const rRow = runRows.find(r => pid(r) === id);
    const attemptRates = runRows.map(r => n(r.rate_sbx)).filter((x): x is number => x != null);
    const runningGame = rRow ? {
      runsPrevented: r1(n(rRow.runs_prevented_on_running_attr), 1), sb: n(rRow.n_sb), cs: n(rRow.n_cs), pickoffs: n(rRow.n_pk),
      attemptRateAllowedPctl: pctRank(attemptRates, n(rRow.rate_sbx)), opportunities: n(rRow.n_init),
      leadAllowed: r1(n(rRow.r_primary_lead)),
    } : null;

    const stk = findId(swingTake, id);
    const swingTakeRv = stk ? {
      heart: r1(n(stk.runs_heart)), shadow: r1(n(stk.runs_shadow)), chase: r1(n(stk.runs_chase)), waste: r1(n(stk.runs_waste)), all: r1(n(stk.runs_all)),
    } : null;

    const yoyData = yearToYear(yoy, id, [
      { key: "p_era", label: "ERA", fmt: "era", lowerIsBetter: true }, { key: "xera", label: "xERA", fmt: "era", lowerIsBetter: true },
      { key: "xwoba", label: "xwOBA", fmt: "avg", lowerIsBetter: true }, { key: "k_percent", label: "K %", fmt: "pct" },
      { key: "bb_percent", label: "BB %", fmt: "pct", lowerIsBetter: true }, { key: "whiff_percent", label: "Whiff %", fmt: "pct" },
      { key: "oz_swing_percent", label: "Chase %", fmt: "pct" }, { key: "barrel_batted_rate", label: "Barrel %", fmt: "pct", lowerIsBetter: true },
      { key: "hard_hit_percent", label: "Hard-Hit %", fmt: "pct", lowerIsBetter: true }, { key: "exit_velocity_avg", label: "Exit Velo", fmt: "mph", lowerIsBetter: true },
    ]);

    // Form (allowed) — invert interpretation: lower xwOBA allowed = hot
    const formRaw = formWindows(pitches);
    const form = formRaw ? { ...formRaw, trend: formRaw.delta15 == null || formRaw.d15.pa < 15 ? "steady" : formRaw.delta15 <= -0.03 ? "hot" : formRaw.delta15 >= 0.03 ? "cold" : "steady" } : null;
    const visuals = pitches.length ? {
      pitches: pitches.length,
      velocity: velocityDistributions(pitches),
      countMix: pitchMixByCount(pitches),
      texture: locationTexture(pitches),
      zones: zoneGrid(pitches, "pitcher"),
      rolling: rollingSeries(paXwoba(pitches), 75),
    } : null;

    const reasons = (xs: Array<string | false | null | undefined>) => xs.filter(Boolean) as string[];
    const kBase = mean([P("k_percent"), P("whiff_percent"), P("chase_percent")]);
    const kScore = kBase == null ? null : Math.round(clamp(kBase + (form?.trend === "hot" ? 3 : form?.trend === "cold" ? -3 : 0)));
    const hrBase = mean([P("brl_percent"), P("hard_hit_percent"), P("xslg")]);
    const hrRisk = hrBase == null ? null : Math.round(clamp(100 - hrBase));
    const runScore = runningGame?.attemptRateAllowedPctl ?? null;

    const signals = [
      {
        key: "k", label: "Strikeout Upside", score: kScore, grade: grade(kScore), prop: "Pitcher Strikeouts",
        reasons: reasons([
          n(c?.k_percent) != null && `K% ${n(c?.k_percent)}% (${ord(P("k_percent"))} pct)`,
          n(c?.whiff_percent) != null && `Whiff% ${n(c?.whiff_percent)}% (${ord(P("whiff_percent"))} pct)`,
          n(c?.oz_swing_percent) != null && `Chase% ${n(c?.oz_swing_percent)}%`,
          form && form.trend !== "steady" && `Last 15 days: ${form.trend}`,
        ]),
      },
      {
        key: "hr", label: "HR Allowed Risk", score: hrRisk, grade: hrRisk == null ? "No data" : hrRisk >= 65 ? "High" : hrRisk >= 45 ? "Moderate" : "Low", prop: "Opponent HR / Overs", inverse: true,
        reasons: reasons([
          n(c?.barrel_batted_rate) != null && `Barrel% allowed ${n(c?.barrel_batted_rate)}%`,
          n(c?.hard_hit_percent) != null && `Hard-hit% allowed ${n(c?.hard_hit_percent)}%`,
          n(c?.flyballs_percent) != null && `Fly-ball rate ${n(c?.flyballs_percent)}%`,
          n(c?.home_run) != null && `${n(c?.home_run)} HR allowed`,
        ]),
      },
      {
        key: "luck", label: "ERA Regression", score: eraGap == null ? null : Math.round(clamp(50 + eraGap * 25)), grade: luck.verdict, prop: "Runs Allowed / Totals",
        reasons: reasons([
          era != null && xera != null && `ERA ${era.toFixed(2)} vs xERA ${xera.toFixed(2)}`,
          woba != null && xwoba != null && `wOBA ${woba.toFixed(3).replace(/^0/, "")} vs xwOBA ${xwoba.toFixed(3).replace(/^0/, "")}`,
        ]),
      },
      {
        key: "run", label: "Easy to Run On", score: runScore, grade: runScore == null ? "No data" : runScore >= 65 ? "Runners attack" : runScore >= 35 ? "Average" : "Controls the run game", prop: "Opponent Stolen Bases", inverse: true,
        reasons: reasons([
          runningGame?.sb != null && `${runningGame.sb} SB / ${runningGame.cs ?? 0} CS allowed`,
          runningGame?.pickoffs != null && `${runningGame.pickoffs} pickoffs`,
          runningGame?.runsPrevented != null && `Run-game runs prevented ${runningGame.runsPrevented >= 0 ? "+" : ""}${runningGame.runsPrevented}`,
        ]),
      },
    ];

    return {
      found: true, group: "pitcher", season, name: nameOf(c) ?? nameOf(p), ip: c?.p_formatted_ip ?? null,
      luck, runningGame, swingTake: swingTakeRv, yoy: yoyData, form, visuals, signals,
      source: "Baseball Savant (Statcast)", updatedAt: new Date().toISOString(),
    };
  });
}

// ─── Matchup grid ────────────────────────────────────────────────────────────
export async function buildMatchup(batterId: string, pitcherId: string) {
  const season = await resolveSeason(batterId, "batter");
  const pSeason = await resolveSeason(pitcherId, "pitcher");
  const [bArs, pArs] = await Promise.all([L.batterArsenal(season), L.pitcherArsenal(pSeason)]);
  const mix = pArs.filter(r => pid(r) === pitcherId);
  const bat = bArs.filter(r => pid(r) === batterId);
  if (!mix.length) return { found: false, season, pitcherSeason: pSeason };
  const rows = mix.map(m => {
    const b = bat.find(x => x.pitch_type === m.pitch_type);
    const usage = n(m.pitch_usage) ?? 0;
    const bPitches = n(b?.pitches) ?? 0;
    const shrink = Math.min(1, bPitches / 150); // small samples pulled toward 0
    const bRv = (n(b?.run_value_per_100) ?? 0) * shrink;
    const pRv = n(m.run_value_per_100) ?? 0; // positive = good for pitcher
    const edge = (bRv - pRv) / 2;
    return {
      type: m.pitch_type, name: m.pitch_name, usage, pitcherRv100: r1(pRv), pitcherWhiff: n(m.whiff_percent), pitcherXwoba: n(m.est_woba),
      batterRv100: b ? r1(n(b.run_value_per_100)) : null, batterPitches: bPitches, batterXwoba: n(b?.est_woba), batterWhiff: n(b?.whiff_percent),
      edge: r1(edge), weighted: r1((usage / 100) * edge, 2),
    };
  }).sort((a, b) => b.usage - a.usage);
  const score = +rows.reduce((s, r) => s + (r.weighted ?? 0), 0).toFixed(2);
  return {
    found: true, season, pitcherSeason: pSeason,
    batter: nameOf(bat[0]), pitcher: nameOf(mix[0]), rows, score,
    verdict: score >= 0.4 ? "Batter edge" : score <= -0.4 ? "Pitcher edge" : "Even matchup",
  };
}

async function pitcherList() {
  const cy = currentSeason();
  for (const y of [cy, cy - 1]) {
    const rows = await L.pitcherArsenal(y);
    if (!rows.length) continue;
    const seen = new Map<string, any>();
    for (const r of rows) {
      const id = pid(r);
      if (!seen.has(id)) seen.set(id, { id, name: nameOf(r), team: r.team_name_alt ?? null, pitches: 0 });
      seen.get(id).pitches += n(r.pitches) ?? 0;
    }
    return { season: y, pitchers: Array.from(seen.values()).sort((a, b) => b.pitches - a.pitches) };
  }
  return { season: cy, pitchers: [] };
}

// ─── Data Breakdown modules ─────────────────────────────────────────────────
function parseSeason(raw: unknown): number | "auto" {
  const s = String(raw ?? "auto").toLowerCase();
  const y = parseInt(s, 10);
  return Number.isFinite(y) && y >= 2015 && y <= currentSeason() + 1 ? y : "auto";
}
async function withSeason<T>(req: number | "auto", key: string, build: (y: number) => Promise<T | null>) {
  const cy = currentSeason();
  const candidates = req === "auto" ? [cy, cy - 1] : [req];
  for (const y of candidates) {
    const ck = `db:${key}:${y}`;
    const hit = cache.get(ck);
    let data: T | null = hit && Date.now() - hit.ts < LB_TTL ? hit.data : null;
    if (!data) {
      data = await build(y);
      if (data) cache.set(ck, { ts: Date.now(), data });
    }
    if (data) return { season: y, resolvedAutomatically: req === "auto", updatedAt: new Date().toISOString(), ...(data as any) };
  }
  throw new Error(`Unable to load Baseball Savant data for ${key}`);
}

async function luckMeterModule(y: number) {
  const [b, p] = await Promise.all([L.batterExpected(y), L.pitcherExpected(y)]);
  if (b.length < 20) return null;
  const batters = b.map(r => ({
    id: pid(r), name: nameOf(r), pa: n(r.pa), ba: n(r.ba), xba: n(r.est_ba), slg: n(r.slg), xslg: n(r.est_slg),
    woba: n(r.woba), xwoba: n(r.est_woba), gap: r1(n(r.est_woba)! - n(r.woba)!, 3),
  })).filter(r => r.woba != null && r.xwoba != null);
  const pitchers = p.map(r => ({
    id: pid(r), name: nameOf(r), pa: n(r.pa), era: n(r.era), xera: n(r.xera), woba: n(r.woba), xwoba: n(r.est_woba),
    gap: r1(n(r.era)! - n(r.xera)!, 2),
  })).filter(r => r.era != null && r.xera != null);
  const sortBy = <T,>(xs: T[], f: (x: T) => number) => [...xs].sort((a, b) => f(b) - f(a));
  return {
    summary: {
      batters: batters.length, pitchers: pitchers.length,
      unluckiestHitter: sortBy(batters, r => r.gap ?? 0)[0] ?? null,
      luckiestHitter: sortBy(batters, r => -(r.gap ?? 0))[0] ?? null,
      unluckiestPitcher: sortBy(pitchers, r => r.gap ?? 0)[0] ?? null,
      luckiestPitcher: sortBy(pitchers, r => -(r.gap ?? 0))[0] ?? null,
    },
    batters, pitchers,
  };
}

async function hrQualityModule(y: number) {
  const rows = (await L.homeRuns(y)).map(r => ({
    id: pid(r), name: nameOf(r), team: r.team_abbrev, hr: n(r.hr_total), xhr: n(r.xhr), diff: n(r.xhr_diff),
    noDoubters: n(r.no_doubters), mostlyGone: n(r.mostly_gone), doubters: n(r.doubters), noDoubterPct: n(r.no_doubter_per), trot: n(r.avg_hr_trot),
  })).filter(r => r.hr != null && r.xhr != null && (r.hr ?? 0) >= 5);
  if (rows.length < 20) return null;
  rows.sort((a, b) => (b.hr ?? 0) - (a.hr ?? 0));
  const by = (f: (r: any) => number) => [...rows].sort((a, b) => f(b) - f(a))[0] ?? null;
  return {
    summary: {
      hitters: rows.length, leader: rows[0], mostDue: by(r => -(r.diff ?? 0)), mostFortunate: by(r => r.diff ?? 0),
      topNoDoubter: by(r => ((r.hr ?? 0) >= 15 ? r.noDoubterPct ?? 0 : 0)),
      leagueNoDoubterPct: r1(mean(rows.map(r => r.noDoubterPct)), 1),
    },
    rows,
  };
}

async function speedStealsModule(y: number) {
  const [sprint, steal, running] = await Promise.all([L.sprint(y), L.basestealing(y), L.pitcherRunning(y)]);
  if (sprint.length < 20) return null;
  const stealMap = new Map(steal.filter(r => (r.key_target_base ?? "All") === "All").map(r => [pid(r), r]));
  const runners = sprint.map(r => {
    const s = stealMap.get(pid(r));
    return {
      id: pid(r), name: nameOf(r), team: r.team, pos: r.position, sprintSpeed: n(r.sprint_speed), hpTo1b: n(r.hp_to_1b), bolts: n(r.bolts),
      sb: n(s?.n_sb), cs: n(s?.n_cs), stealRuns: r1(n(s?.runs_stolen_on_running_act), 1), attemptRate: s ? r1(n(s.rate_sbx)! * 100, 2) : null,
      lead: r1(n(s?.r_primary_lead), 1),
    };
  }).filter(r => r.sprintSpeed != null).sort((a, b) => (b.sprintSpeed ?? 0) - (a.sprintSpeed ?? 0));
  const pitchers = running.filter(r => (r.key_target_base ?? "All") === "All" && (n(r.n_init) ?? 0) >= 50).map(r => ({
    id: pid(r), name: nameOf(r), team: r.team_name, sb: n(r.n_sb), cs: n(r.n_cs), pickoffs: n(r.n_pk),
    runsPrevented: r1(n(r.runs_prevented_on_running_attr), 1), attemptRate: r1(n(r.rate_sbx)! * 100, 2),
  })).sort((a, b) => (a.runsPrevented ?? 0) - (b.runsPrevented ?? 0));
  return {
    summary: {
      runners: runners.length, fastest: runners[0] ?? null,
      topStealRuns: [...runners].sort((a, b) => (b.stealRuns ?? -99) - (a.stealRuns ?? -99))[0] ?? null,
      easiestToRunOn: pitchers[0] ?? null, toughestToRunOn: pitchers[pitchers.length - 1] ?? null,
      leagueAvgSprint: r1(mean(runners.map(r => r.sprintSpeed)), 1),
    },
    runners, pitchers,
  };
}

async function swingTakeModule(y: number) {
  const [b, p] = await Promise.all([L.swingTakeBatter(y), L.swingTakePitcher(y)]);
  if (b.length < 20) return null;
  const map = (r: Row) => ({
    id: pid(r), name: nameOf(r), pa: n(r.pa), pitches: n(r.pitches), heart: r1(n(r.runs_heart)), shadow: r1(n(r.runs_shadow)),
    chase: r1(n(r.runs_chase)), waste: r1(n(r.runs_waste)), all: r1(n(r.runs_all)),
  });
  const batters = b.map(map).filter(r => r.all != null).sort((a, b2) => (b2.all ?? 0) - (a.all ?? 0));
  const pitchers = p.map(map).filter(r => r.all != null).sort((a, b2) => (b2.all ?? 0) - (a.all ?? 0));
  return {
    summary: {
      batters: batters.length, pitchers: pitchers.length, topBatter: batters[0] ?? null, topPitcher: pitchers[0] ?? null,
      bestChaseDiscipline: [...batters].sort((a, b2) => (b2.chase ?? 0) - (a.chase ?? 0))[0] ?? null,
      bestHeartDamage: [...batters].sort((a, b2) => (b2.heart ?? 0) - (a.heart ?? 0))[0] ?? null,
    },
    batters, pitchers,
  };
}

async function plateDisciplineModule(y: number) {
  const rows = (await L.batterCustom(y)).map(r => ({
    id: pid(r), name: nameOf(r), pa: n(r.pa), chasePct: n(r.oz_swing_percent), whiffPct: n(r.whiff_percent), zoneSwingPct: n(r.z_swing_percent),
    kPct: n(r.k_percent), bbPct: n(r.bb_percent), xwoba: n(r.xwoba), barrelPct: n(r.barrel_batted_rate),
  })).filter(r => (r.pa ?? 0) >= 200 && r.chasePct != null && r.whiffPct != null);
  if (rows.length < 20) return null;
  // Archetypes are relative to this season's league averages so they adapt as the league changes.
  const lgChase = mean(rows.map(r => r.chasePct)) ?? 29, lgWhiff = mean(rows.map(r => r.whiffPct)) ?? 25;
  const archetype = (r: any) => {
    const lowChase = r.chasePct <= lgChase - 3, highChase = r.chasePct >= lgChase + 3;
    const lowWhiff = r.whiffPct <= lgWhiff - 3, highWhiff = r.whiffPct >= lgWhiff + 3;
    if (lowChase && lowWhiff) return "Elite Eye";
    if (highChase && highWhiff) return "Free Swinger";
    if (lowChase) return "Patient Power";
    if (highChase) return "Contact Chaser";
    if (lowWhiff) return "Bat-to-Ball";
    return "Balanced";
  };
  const out = rows.map(r => ({ ...r, archetype: archetype(r) })).sort((a, b) => (b.xwoba ?? 0) - (a.xwoba ?? 0));
  return {
    summary: {
      hitters: out.length, leagueChase: r1(mean(out.map(r => r.chasePct)), 1), leagueWhiff: r1(mean(out.map(r => r.whiffPct)), 1),
      lowestChase: [...out].sort((a, b) => (a.chasePct ?? 99) - (b.chasePct ?? 99))[0] ?? null,
      lowestWhiff: [...out].sort((a, b) => (a.whiffPct ?? 99) - (b.whiffPct ?? 99))[0] ?? null,
    },
    rows: out,
  };
}

// ─── Routes ──────────────────────────────────────────────────────────────────
export function registerSavantStatcastRoutes(app: Express): void {
  const idOk = (s: string) => /^\d{4,8}$/.test(s);

  app.get("/api/intel/statcast/hitter/:id", async (req, res) => {
    if (!idOk(req.params.id)) return res.status(400).json({ error: "MLBAM id must be numeric" });
    try { res.json(await buildHitterProfile(req.params.id)); }
    catch (e: any) { console.error("[Savant] hitter profile:", e?.message); res.status(500).json({ error: "Failed to load Statcast hitter profile" }); }
  });

  app.get("/api/intel/statcast/pitcher/:id", async (req, res) => {
    if (!idOk(req.params.id)) return res.status(400).json({ error: "MLBAM id must be numeric" });
    try { res.json(await buildPitcherProfile(req.params.id)); }
    catch (e: any) { console.error("[Savant] pitcher profile:", e?.message); res.status(500).json({ error: "Failed to load Statcast pitcher profile" }); }
  });

  app.get("/api/intel/statcast/matchup/:batterId/:pitcherId", async (req, res) => {
    const { batterId, pitcherId } = req.params;
    if (!idOk(batterId) || !idOk(pitcherId)) return res.status(400).json({ error: "ids must be numeric" });
    try { res.json(await buildMatchup(batterId, pitcherId)); }
    catch (e: any) { console.error("[Savant] matchup:", e?.message); res.status(500).json({ error: "Failed to load matchup" }); }
  });

  app.get("/api/intel/statcast/pitchers", async (_req, res) => {
    try { res.json(await pitcherList()); }
    catch (e: any) { res.status(500).json({ error: e?.message ?? "Failed to load pitchers" }); }
  });

  const modules: Record<string, (y: number) => Promise<any>> = {
    "mlb-luck-meter": luckMeterModule,
    "mlb-hr-quality": hrQualityModule,
    "mlb-speed-steals": speedStealsModule,
    "mlb-swing-take": swingTakeModule,
    "mlb-plate-discipline": plateDisciplineModule,
  };
  for (const [key, build] of Object.entries(modules)) {
    app.get(`/api/data-breakdown/${key}`, async (req, res) => {
      try { res.json(await withSeason(parseSeason(req.query.season), key, build)); }
      catch (e: any) { console.error(`[DataBreakdown] ${key}:`, e?.message); res.status(500).json({ error: e?.message ?? `Failed to load ${key}` }); }
    });
  }
}
