/**
 * NFL capture for the early-season preseason win-totals lead (Clubhouse IQ Lead Tracking Plan, step T4).
 *
 * Off by default. Turns on only when LEAD_TRACKING_NFL=true and DATABASE_URL is set.
 *
 * - Win totals: the owner enters all 32 preseason lines once per season. The entry is locked: the
 *   table is insert-only, one row per season, and the insert is refused once Week 1 has kicked off.
 * - Schedule, week and site: the free nflverse games file.
 * - Spreads and prices: the snapshots the app already saves from The Odds API (an early snapshot
 *   30 min to 4 h before the day's first game, and a close 5–10 min before every kickoff). This step
 *   makes no Odds API calls and spends no credits.
 * - Every regular-season game in weeks 1–6 gets two insert-only records before kickoff:
 *     nfl_close  the headline record ("close, as tested")
 *     nfl_early  the early read ("decision-time, untested timing")
 */
import type { Express, Request, Response } from "express";
import axios from "axios";
import { db } from "./db";
import { requireOwner } from "./middleware";
import { NFL_R3, nflDecide, nflRating, nflTeam, quotesFromOddsApi, type NflBetDecision } from "../shared/lead-rules";
import { buildLeadRecord, leadRecordId, LeadRecordStore, type LeadRecordInput } from "./lead-records";
import { etClock } from "./lead-capture-mlb";
import { etDay, snapshotDDL } from "./odds-snapshots";

type Query = (sql: string, args?: any[]) => Promise<{ rows: any[] }>;

const MIN = 60_000;
const HOUR = 60 * MIN;
const GAMES_CSV = "https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv";
const NFELO_CSV = "https://raw.githubusercontent.com/greerreNFL/nfelosrs/main/nfelosrs/Manual%20Data/win_totals.csv";
const SOURCE = "The Odds API (app snapshots); nflverse games.csv; owner-entered win totals";

/** nflverse team codes and The Odds API team names. */
export const NFL_TEAMS: Readonly<Record<string, string>> = Object.freeze({
  ARI: "Arizona Cardinals", ATL: "Atlanta Falcons", BAL: "Baltimore Ravens", BUF: "Buffalo Bills",
  CAR: "Carolina Panthers", CHI: "Chicago Bears", CIN: "Cincinnati Bengals", CLE: "Cleveland Browns",
  DAL: "Dallas Cowboys", DEN: "Denver Broncos", DET: "Detroit Lions", GB: "Green Bay Packers",
  HOU: "Houston Texans", IND: "Indianapolis Colts", JAX: "Jacksonville Jaguars", KC: "Kansas City Chiefs",
  LA: "Los Angeles Rams", LAC: "Los Angeles Chargers", LV: "Las Vegas Raiders", MIA: "Miami Dolphins",
  MIN: "Minnesota Vikings", NE: "New England Patriots", NO: "New Orleans Saints", NYG: "New York Giants",
  NYJ: "New York Jets", PHI: "Philadelphia Eagles", PIT: "Pittsburgh Steelers", SEA: "Seattle Seahawks",
  SF: "San Francisco 49ers", TB: "Tampa Bay Buccaneers", TEN: "Tennessee Titans", WAS: "Washington Commanders",
});
const CODES = Object.keys(NFL_TEAMS);
const codeForName = new Map(Object.entries(NFL_TEAMS).map(([c, n]) => [n.toLowerCase(), c]));

export function leadTrackingNflEnabled(): boolean {
  return process.env.LEAD_TRACKING_NFL === "true" && !!process.env.DATABASE_URL;
}

// ── nflverse schedule ───────────────────────────────────────────────────────

export interface NflGame {
  gameId: string; season: number; gameType: string; week: number;
  gameday: string; gametime: string; away: string; home: string; location: string;
}

/** Minimal CSV parser (nflverse games.csv has no quoted commas in the columns used, but quotes are handled). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let cur: string[] = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') q = false;
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { cur.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      cur.push(field); field = "";
      if (cur.length > 1 || cur[0] !== "") rows.push(cur);
      cur = [];
    } else field += ch;
  }
  if (field !== "" || cur.length) { cur.push(field); rows.push(cur); }
  const [head, ...body] = rows;
  if (!head) return [];
  return body.map(r => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? "").trim()])));
}

export function nflGamesFromCsv(text: string): NflGame[] {
  return parseCsv(text).flatMap(r => {
    const season = Number(r.season), week = Number(r.week);
    if (!r.game_id || !Number.isInteger(season) || !Number.isInteger(week) || !r.away_team || !r.home_team) return [];
    return [{ gameId: r.game_id, season, gameType: r.game_type, week, gameday: r.gameday, gametime: r.gametime,
      away: nflTeam(r.away_team), home: nflTeam(r.home_team), location: r.location || "Home" }];
  });
}

/** Scheduled kickoff (nflverse gameday and gametime are US Eastern). */
export function kickoff(g: NflGame): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(g.gametime ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(g.gameday ?? "") || !m) return null;
  try { return etClock(g.gameday, Number(m[1]), Number(m[2])); } catch { return null; }
}

/** First Week 1 regular-season kickoff of a season: win totals must be locked before it. */
export function firstKickoff(games: NflGame[], season: number): number | null {
  const ts = games.filter(g => g.season === season && g.gameType === "REG" && g.week === 1)
    .map(kickoff).filter((t): t is number => t != null);
  return ts.length ? Math.min(...ts) : null;
}

// ── Win totals ──────────────────────────────────────────────────────────────

export interface WinTotalsInput { season: number; source: string; sourceDate: string; totals: Record<string, number> }
export interface WinTotals extends WinTotalsInput { enteredAt?: string; firstKickoff?: string }

export class WinTotalsError extends Error {}

/** All 32 teams, each a half-win line from 0.5 to 16.5; a source and its date are required. */
export function validateWinTotals(x: any, now = Date.now()): WinTotalsInput {
  const season = Number(x?.season);
  if (!Number.isInteger(season) || season < 2026 || season > 2100) throw new WinTotalsError("season must be a year from 2026");
  const source = typeof x?.source === "string" ? x.source.trim() : "";
  if (!source || source.length > 120) throw new WinTotalsError("source is required (for example \"DraftKings\")");
  const sourceDate = typeof x?.sourceDate === "string" ? x.sourceDate.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sourceDate) || !Number.isFinite(Date.parse(sourceDate))) throw new WinTotalsError("sourceDate must be YYYY-MM-DD");
  if (sourceDate > etDay(now)) throw new WinTotalsError("sourceDate is in the future");
  const raw = x?.totals && typeof x.totals === "object" && !Array.isArray(x.totals) ? x.totals : null;
  if (!raw) throw new WinTotalsError("totals must map team codes to win totals");
  const totals: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    const code = nflTeam(String(k).toUpperCase().trim());
    if (!CODES.includes(code)) throw new WinTotalsError(`unknown team ${k}`);
    if (code in totals) throw new WinTotalsError(`team ${code} listed twice`);
    const n = typeof v === "string" ? Number(v) : v;
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0.5 || n > 16.5 || Math.round(n * 2) !== n * 2)
      throw new WinTotalsError(`win total for ${code} must be a half-win line from 0.5 to 16.5`);
    totals[code] = n;
  }
  const missing = CODES.filter(c => !(c in totals));
  if (missing.length) throw new WinTotalsError(`missing teams: ${missing.join(", ")}`);
  return { season, source, sourceDate, totals };
}

/** One season's lines from the nfelo file, for cross-checking an entry. */
export function nfeloTotals(text: string, season: number): { totals: Record<string, number>; source: string | null; sourceDate: string | null } {
  const rows = parseCsv(text).filter(r => Number(r.season) === season);
  const totals: Record<string, number> = {};
  for (const r of rows) { const n = Number(r.line); if (r.team && Number.isFinite(n)) totals[nflTeam(r.team)] = n; }
  return { totals, source: rows[0]?.source ?? null, sourceDate: rows[0]?.source_date?.slice(0, 10) ?? null };
}

export const winTotalsDDL = [
  `CREATE TABLE IF NOT EXISTS lead_nfl_win_totals (
    season int PRIMARY KEY, source text NOT NULL, source_date date NOT NULL, totals jsonb NOT NULL,
    first_kickoff timestamptz NOT NULL, entered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (entered_at < first_kickoff))`,
  `CREATE OR REPLACE FUNCTION lead_nfl_win_totals_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'lead_nfl_win_totals is locked'; END $$`,
  `DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'lead_nfl_win_totals_no_change') THEN
      CREATE TRIGGER lead_nfl_win_totals_no_change BEFORE UPDATE OR DELETE ON lead_nfl_win_totals
        FOR EACH ROW EXECUTE FUNCTION lead_nfl_win_totals_immutable();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'lead_nfl_win_totals_no_truncate') THEN
      CREATE TRIGGER lead_nfl_win_totals_no_truncate BEFORE TRUNCATE ON lead_nfl_win_totals
        FOR EACH STATEMENT EXECUTE FUNCTION lead_nfl_win_totals_immutable();
    END IF;
  END $$`,
];

export type LockResult = { status: "saved" | "exists"; winTotals: WinTotals } | { status: "too_late" };

export class WinTotalsStore {
  private ready: Promise<void> | null = null;
  constructor(private query: Query) {}
  private ensure() {
    if (!this.ready) {
      this.ready = (async () => { for (const sql of winTotalsDDL) await this.query(sql); })();
      this.ready.catch(() => { this.ready = null; });
    }
    return this.ready;
  }
  /** Lock once per season, only while the database clock is before the first Week 1 kickoff. */
  async lock(x: WinTotalsInput, firstKick: number): Promise<LockResult> {
    await this.ensure();
    const r = await this.query(
      `INSERT INTO lead_nfl_win_totals (season, source, source_date, totals, first_kickoff)
       SELECT $1, $2, $3::date, $4::jsonb, $5::timestamptz WHERE clock_timestamp() < $5::timestamptz
       ON CONFLICT DO NOTHING RETURNING season`,
      [x.season, x.source, x.sourceDate, JSON.stringify(x.totals), new Date(firstKick).toISOString()]);
    if (r.rows.length) return { status: "saved", winTotals: (await this.get(x.season))! };
    const existing = await this.get(x.season);
    return existing ? { status: "exists", winTotals: existing } : { status: "too_late" };
  }
  async get(season: number): Promise<WinTotals | null> {
    await this.ensure();
    const { rows } = await this.query("SELECT * FROM lead_nfl_win_totals WHERE season = $1", [season]);
    const r = rows[0];
    if (!r) return null;
    return { season: r.season, source: r.source, sourceDate: new Date(r.source_date).toISOString().slice(0, 10),
      totals: typeof r.totals === "string" ? JSON.parse(r.totals) : r.totals,
      enteredAt: new Date(r.entered_at).toISOString(), firstKickoff: new Date(r.first_kickoff).toISOString() };
  }
}

// ── Evaluation (pure) ───────────────────────────────────────────────────────

export interface NflSnapRow { eventId: string; planKey: string; capturedAt: number; commenceTime: number;
  homeTeam: string; awayTeam: string; isClose: boolean; bookmakers: any[] }

/** Same two teams on the same ET day. Orientation can differ at neutral sites; nflverse's home team is kept. */
export function rowMatchesGame(row: NflSnapRow, g: NflGame): boolean {
  const a = codeForName.get(row.awayTeam.toLowerCase()), h = codeForName.get(row.homeTeam.toLowerCase());
  if (!a || !h) return false;
  const same = (a === g.away && h === g.home) || (a === g.home && h === g.away);
  return same && etDay(row.commenceTime) === g.gameday;
}

/** Decide one game from one snapshot, using nflverse's listed home team. */
export function decideGame(g: NflGame, totals: Record<string, number>, row: NflSnapRow): NflBetDecision {
  const base = { season: g.season, week: g.week, gameType: g.gameType,
    awayWinTotal: totals[g.away] ?? null, homeWinTotal: totals[g.home] ?? null };
  const home = quotesFromOddsApi(row.bookmakers, "spreads", NFL_TEAMS[g.home]);
  const away = quotesFromOddsApi(row.bookmakers, "spreads", NFL_TEAMS[g.away]);
  return nflDecide(base, home, away);
}

export function ruleInputs(g: NflGame, totals: Record<string, number>) {
  const aw = totals[g.away], hw = totals[g.home];
  const r = (n: number) => Math.round(n * 10000) / 10000;
  return {
    season: g.season, week: g.week, gameId: g.gameId, location: g.location,
    awayWinTotal: aw ?? null, homeWinTotal: hw ?? null,
    awayRating: aw == null ? null : r(nflRating(aw, g.season)), homeRating: hw == null ? null : r(nflRating(hw, g.season)),
    hfa: NFL_R3.hfa, threshold: NFL_R3.threshold,
  };
}

export const tracked = (g: NflGame) => g.gameType === "REG" && g.week >= 1 && g.week <= NFL_R3.maxWeek;

// ── Runtime ─────────────────────────────────────────────────────────────────

export interface NflFetchers { games: (now: number) => Promise<NflGame[]> }
let gamesCache: { ts: number; games: NflGame[] } | null = null;
const defaultFetchers: NflFetchers = {
  async games(now) {
    if (gamesCache && now - gamesCache.ts < 6 * HOUR) return gamesCache.games;
    const { data } = await axios.get(GAMES_CSV, { timeout: 20000, responseType: "text" });
    gamesCache = { ts: now, games: nflGamesFromCsv(String(data)) };
    return gamesCache.games;
  },
};

let lastTick: string | null = null;
let lastError: string | null = null;
let lastEvaluations: any[] = [];
export function resetNflCaptureState() { gamesCache = null; lastTick = null; lastError = null; lastEvaluations = []; }

const SNAPSHOT_LABEL = { nfl_close: "close (as tested)", nfl_early: "decision-time (untested timing)" } as const;

export async function nflLeadTick(query: Query = db.query, now = Date.now(), fetchers: NflFetchers = defaultFetchers) {
  lastTick = new Date(now).toISOString();
  const games = (await fetchers.games(now)).filter(tracked)
    .filter(g => { const k = kickoff(g); return k != null && k > now && k <= now + 6 * HOUR; });
  const saved: string[] = [];
  const evaluations: any[] = [];
  if (!games.length) { lastEvaluations = []; return { saved, evaluations }; }
  const totalsStore = new WinTotalsStore(query);
  const store = new LeadRecordStore(query);
  const { rows } = await query(
    `SELECT plan_key, event_id, captured_at, commence_time, home_team, away_team, is_close, bookmakers
     FROM odds_api_snapshots WHERE sport='nfl' AND commence_time > $1 AND commence_time <= $2 ORDER BY captured_at`,
    [new Date(now - HOUR).toISOString(), new Date(now + 8 * HOUR).toISOString()]);
  const snaps: NflSnapRow[] = rows.map(r => ({ eventId: r.event_id, planKey: r.plan_key, capturedAt: new Date(r.captured_at).getTime(),
    commenceTime: new Date(r.commence_time).getTime(), homeTeam: r.home_team, awayTeam: r.away_team, isClose: !!r.is_close,
    bookmakers: typeof r.bookmakers === "string" ? JSON.parse(r.bookmakers) : r.bookmakers ?? [] }));

  const seasons = new Map<number, WinTotals | null>();
  for (const g of games) {
    if (!seasons.has(g.season)) seasons.set(g.season, await totalsStore.get(g.season));
    const wt = seasons.get(g.season);
    if (!wt) { lastError = `no locked win totals for ${g.season}`; evaluations.push({ gameId: g.gameId, action: "no win totals" }); continue; }
    const mine = snaps.filter(s => rowMatchesGame(s, g));
    const nk = kickoff(g)!;
    const odds = mine.length ? mine[mine.length - 1].commenceTime : NaN;
    const start = Number.isFinite(odds) ? Math.min(nk, odds) : nk;
    const early = mine.filter(s => s.planKey.startsWith("nfl:early:")).pop();
    const close = mine.filter(s => s.isClose).pop();
    const ev: any = { gameId: g.gameId, week: g.week, away: g.away, home: g.home, start: new Date(start).toISOString(),
      oddsApiEventId: mine[0]?.eventId ?? null };

    for (const [snapshot, row, missingAfter, missingReason] of [
      ["nfl_early", early, start - 25 * MIN, "no early snapshot"],
      ["nfl_close", close, start - 4.5 * MIN, "no close snapshot"],
    ] as const) {
      const id = leadRecordId(NFL_R3.id, NFL_R3.version, "nfl", `nfl:${g.gameId}`, snapshot);
      if (await store.get(id)) { ev[snapshot] = "saved earlier"; continue; }
      if (!row && now < missingAfter) { ev[snapshot] = "waiting for snapshot"; continue; }
      const d = row ? decideGame(g, wt.totals, row) : null;
      const input: LeadRecordInput = {
        lead: NFL_R3.id, ruleVersion: NFL_R3.version, eventKey: `nfl:${g.gameId}`,
        ids: { gameId: g.gameId, oddsApiEventId: row?.eventId ?? mine[0]?.eventId ?? null },
        awayTeam: NFL_TEAMS[g.away], homeTeam: NFL_TEAMS[g.home], startAt: new Date(start).toISOString(), snapshot,
        decision: d ? d.decision : "PASS", reason: d ? (d.decision === "BET" ? null : d.reason) : missingReason,
        side: d?.decision === "BET" ? d.side : null, line: d?.decision === "BET" ? d.spreadHome : null,
        price: d?.decision === "BET" ? d.price : null,
        // Home handicaps as posted, plus the away side, for every book in the snapshot (sharp books included).
        books: row ? quotesFromOddsApi(row.bookmakers, "spreads", NFL_TEAMS[g.home]) : [],
        quotedAt: row ? new Date(row.capturedAt).toISOString() : null,
        inputs: {
          ...ruleInputs(g, wt.totals), timing: SNAPSHOT_LABEL[snapshot], lineConvention: "line = points the home team is favoured by",
          gap: d && "gap" in d ? d.gap : null, consensus: d?.consensus ?? null,
          awayBooks: row ? quotesFromOddsApi(row.bookmakers, "spreads", NFL_TEAMS[g.away]) : [],
          winTotalsSource: wt.source, winTotalsSourceDate: wt.sourceDate, planKey: row?.planKey ?? null,
        },
        source: SOURCE,
      };
      const rec = buildLeadRecord(input, Date.now());
      if (!rec) { ev[snapshot] = "started"; continue; }
      const res = await store.put(rec);
      ev[snapshot] = res.status === "saved" ? `saved ${rec.decision}` : res.status;
      if (res.status === "saved") saved.push(`${snapshot}:${g.gameId}:${rec.decision}`);
    }
    evaluations.push(ev);
  }
  lastEvaluations = evaluations;
  return { saved, evaluations };
}

export function startLeadCaptureNfl() {
  if (!leadTrackingNflEnabled()) {
    console.log("[lead-tracking] NFL capture off (set LEAD_TRACKING_NFL=true)");
    return;
  }
  (async () => {
    for (const sql of snapshotDDL) await db.query(sql);
    const run = () => nflLeadTick().catch(() => { lastError = "tick failed"; });
    setTimeout(run, 50_000);
    setInterval(run, MIN);
    console.log("[lead-tracking] NFL capture started");
  })().catch(() => console.warn("[lead-tracking] NFL setup failed"));
}

export function registerNflLeadRoutes(app: Express, fetchers: NflFetchers = defaultFetchers) {
  // Status: on/off, last run, today's evaluations.
  app.get("/api/lead-tracking/nfl/status", requireOwner, async (_req: Request, res: Response) => {
    res.json({ lead: NFL_R3.id, ruleVersion: NFL_R3.version, label: "Tracking – not verified",
      enabled: leadTrackingNflEnabled(), lastTick, lastError, evaluations: lastEvaluations });
  });

  // Locked win totals for a season, with the nfelo file alongside for cross-checking.
  app.get("/api/lead-tracking/nfl/win-totals", requireOwner, async (req: Request, res: Response) => {
    const season = Number(req.query.season);
    if (!Number.isInteger(season)) return res.status(400).json({ error: "season is required" });
    let nfelo: any = null;
    try {
      const { data } = await axios.get(NFELO_CSV, { timeout: 15000, responseType: "text" });
      nfelo = nfeloTotals(String(data), season);
    } catch { nfelo = { error: "nfelo file unavailable" }; }
    let locked: WinTotals | null = null;
    if (process.env.DATABASE_URL) { try { locked = await new WinTotalsStore(db.query).get(season); } catch { /* table missing */ } }
    const differences = locked && nfelo?.totals
      ? CODES.filter(c => nfelo.totals[c] !== undefined && nfelo.totals[c] !== locked!.totals[c])
        .map(c => ({ team: c, locked: locked!.totals[c], nfelo: nfelo.totals[c] }))
      : null;
    res.json({ season, locked, nfelo, differences });
  });

  // Lock a season's 32 win totals. One time only, before the first Week 1 kickoff.
  app.post("/api/lead-tracking/nfl/win-totals", requireOwner, async (req: Request, res: Response) => {
    if (!process.env.DATABASE_URL) return res.status(503).json({ error: "database not configured" });
    let input: WinTotalsInput;
    try { input = validateWinTotals(req.body); } catch (e: any) {
      return res.status(400).json({ error: e instanceof WinTotalsError ? e.message : "invalid entry" });
    }
    try {
      const fk = firstKickoff(await fetchers.games(Date.now()), input.season);
      if (fk == null) return res.status(409).json({ error: `the ${input.season} schedule is not in the nflverse file yet` });
      const r = await new WinTotalsStore(db.query).lock(input, fk);
      if (r.status === "too_late") return res.status(409).json({ error: "Week 1 has started; win totals can no longer be entered" });
      if (r.status === "exists") return res.status(409).json({ error: "win totals for this season are already locked", winTotals: r.winTotals });
      res.status(201).json(r);
    } catch {
      res.status(500).json({ error: "could not save win totals" });
    }
  });
}
