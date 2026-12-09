/**
 * NHL capture for the opening-line move model (Clubhouse IQ NHL Opening-Line Tracking Plan, steps N2–N3).
 *
 * Off by default. Turns on only when LEAD_TRACKING_NHL=true and DATABASE_URL is set.
 * Tracking only: "Tracking – not verified". Not a Best Bet and never linked to Best Bets.
 *
 * - Schedule, scores and back-to-backs: the free NHL API (api-web.nhle.com), no key.
 * - Prices: DraftKings moneylines from ESPN's free public odds feed, no key. No Odds API calls, 0 credits.
 * - History for team ratings and Elo: a committed seed (Elo state at 2026-07-31 and ESPN DraftKings closes
 *   from November 2025) plus finished games synced daily into lead_nhl_games.
 * - Capture: 7:00 pm Central the evening before each game day, a retry at 10:00 pm, and at 9:00 am Central
 *   on game day any game still without a DraftKings line is saved as "No bet – no line". Each game gets
 *   one insert-only record (snapshot nhl_t24) saved before puck drop.
 */
import type { Express, Request, Response } from "express";
import axios from "axios";
import { db } from "./db";
import { requireOwner } from "./middleware";
import { NHL_F5, nhlDecide, noVigHome, teamFromEspn, teamFromNhlApi, addDays, type EloSeed, type NhlHistGame, type NhlTarget } from "../shared/nhl-rule";
import { americanOrNull } from "../shared/lead-rules";
import { buildLeadRecord, leadRecordId, LeadRecordStore, type LeadRecordInput } from "./lead-records";
import { etDay } from "./odds-snapshots";
import seedJson from "./data/nhl-f5-seed.json";

type Query = (sql: string, args?: any[]) => Promise<{ rows: any[] }>;

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NHL_API = "https://api-web.nhle.com/v1";
const ESPN_SB = "https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard";
const ESPN_ODDS = (id: string) => `https://sports.core.api.espn.com/v2/sports/hockey/leagues/nhl/events/${id}/competitions/${id}/odds`;
export const SNAPSHOT = "nhl_t24";
const SOURCE = "NHL API (schedule, scores); ESPN public odds feed (DraftKings moneyline)";
export const TIMING = "about 24 hours before (untested timing)";

export const NHL_TEAMS: Readonly<Record<string, string>> = Object.freeze({
  ANA: "Anaheim Ducks", ARI: "Utah Mammoth", BOS: "Boston Bruins", BUF: "Buffalo Sabres", CAR: "Carolina Hurricanes",
  CBJ: "Columbus Blue Jackets", CGY: "Calgary Flames", CHI: "Chicago Blackhawks", COL: "Colorado Avalanche",
  DAL: "Dallas Stars", DET: "Detroit Red Wings", EDM: "Edmonton Oilers", FLA: "Florida Panthers", LAK: "Los Angeles Kings",
  MIN: "Minnesota Wild", MTL: "Montreal Canadiens", NJD: "New Jersey Devils", NSH: "Nashville Predators",
  NYI: "New York Islanders", NYR: "New York Rangers", OTT: "Ottawa Senators", PHI: "Philadelphia Flyers",
  PIT: "Pittsburgh Penguins", SEA: "Seattle Kraken", SJS: "San Jose Sharks", STL: "St. Louis Blues",
  TBL: "Tampa Bay Lightning", TOR: "Toronto Maple Leafs", VAN: "Vancouver Canucks", VGK: "Vegas Golden Knights",
  WPG: "Winnipeg Jets", WSH: "Washington Capitals",
});
const teamName = (c: string) => NHL_TEAMS[c] ?? c;

export function leadTrackingNhlEnabled(): boolean {
  return process.env.LEAD_TRACKING_NHL === "true" && !!process.env.DATABASE_URL;
}

// ── Seed ────────────────────────────────────────────────────────────────────

const seed = seedJson as unknown as { eloAsOf: string; elo: Record<string, [number, number]>; games: any[][] };
export const ELO_SEED: EloSeed = Object.freeze({ asOf: seed.eloAsOf, ratings: seed.elo }) as EloSeed;
export const SEED_GAMES: NhlHistGame[] = seed.games.map(g => ({
  date: g[0], season: g[1], post: !!g[2], home: g[3], away: g[4], hs: g[5], as: g[6], pc: noVigHome(g[7], g[8]),
}));
export const SEED_THROUGH = SEED_GAMES.reduce((m, g) => (g.date > m ? g.date : m), "");

// ── Feeds ───────────────────────────────────────────────────────────────────

export interface NhlApiGame {
  id: number; season: number; gameType: number; date: string; startAt: string; state: string; schedule: string;
  home: string; away: string; hs: number | null; as: number | null; lastPeriodType: string | null;
}
export interface EspnEvent { espnId: string; home: string; away: string; start: string }
export interface DkLine { home: number | null; away: number | null; openHome: number | null; openAway: number | null; closeHome: number | null; closeAway: number | null }

export function nhlGamesFromScore(resp: any): NhlApiGame[] {
  return (Array.isArray(resp?.games) ? resp.games : []).map((g: any) => ({
    id: Number(g.id), season: Math.floor(Number(g.season) / 10000), gameType: Number(g.gameType), date: String(g.gameDate),
    startAt: String(g.startTimeUTC), state: String(g.gameState ?? ""), schedule: String(g.gameScheduleState ?? ""),
    home: teamFromNhlApi(String(g.homeTeam?.abbrev ?? "")), away: teamFromNhlApi(String(g.awayTeam?.abbrev ?? "")),
    hs: Number.isInteger(g.homeTeam?.score) ? g.homeTeam.score : null, as: Number.isInteger(g.awayTeam?.score) ? g.awayTeam.score : null,
    lastPeriodType: g.gameOutcome?.lastPeriodType ?? null,
  }));
}
export const isFinal = (g: NhlApiGame) => (g.state === "OFF" || g.state === "FINAL") && g.hs != null && g.as != null && g.hs !== g.as;
export const notPlayed = (g: NhlApiGame) => g.schedule === "PPD" || g.schedule === "CNCL" || g.state === "PPD" || g.state === "CNCL";
const tracked = (g: NhlApiGame) => g.gameType === 2 || g.gameType === 3;

export function espnEventsFromScoreboard(resp: any): EspnEvent[] {
  return (Array.isArray(resp?.events) ? resp.events : []).flatMap((e: any) => {
    const c = e?.competitions?.[0]; const t: Record<string, any> = {};
    for (const x of Array.isArray(c?.competitors) ? c.competitors : []) t[x.homeAway] = x;
    if (!t.home || !t.away) return [];
    return [{ espnId: String(e.id), home: teamFromEspn(String(t.home.team?.abbreviation ?? "")), away: teamFromEspn(String(t.away.team?.abbreviation ?? "")), start: String(e.date) }];
  });
}

/** DraftKings current, open and close moneylines from ESPN's core odds response. */
export function dkFromEspnOdds(resp: any): DkLine | null {
  const it = (Array.isArray(resp?.items) ? resp.items : []).find((i: any) => i?.provider?.name === "DraftKings");
  if (!it) return null;
  const side = (k: "home" | "away") => it[`${k}TeamOdds`] ?? {};
  const am = (v: any) => americanOrNull(typeof v === "string" ? v.replace("+", "") : v);
  return {
    home: am(side("home").moneyLine), away: am(side("away").moneyLine),
    openHome: am(side("home").open?.moneyLine?.american), openAway: am(side("away").open?.moneyLine?.american),
    closeHome: am(side("home").close?.moneyLine?.american), closeAway: am(side("away").close?.moneyLine?.american),
  };
}

export interface NhlFetchers {
  score: (day: string) => Promise<NhlApiGame[]>;
  espnEvents: (day: string) => Promise<EspnEvent[]>;
  dk: (espnId: string) => Promise<DkLine | null>;
}
export const defaultNhlFetchers: NhlFetchers = {
  async score(day) { const { data } = await axios.get(`${NHL_API}/score/${day}`, { timeout: 15000 }); return nhlGamesFromScore(data); },
  async espnEvents(day) { const { data } = await axios.get(ESPN_SB, { params: { dates: day.replace(/-/g, "") }, timeout: 15000 }); return espnEventsFromScoreboard(data); },
  async dk(id) { const { data } = await axios.get(ESPN_ODDS(id), { timeout: 15000 }); return dkFromEspnOdds(data); },
};

// ── History table ───────────────────────────────────────────────────────────

export const nhlHistoryDDL = [
  `CREATE TABLE IF NOT EXISTS lead_nhl_games (
    nhl_id bigint PRIMARY KEY, game_day date NOT NULL, season int NOT NULL, post boolean NOT NULL,
    home text NOT NULL, away text NOT NULL, hs int NOT NULL, as_ int NOT NULL, last_period text,
    espn_id text, close_home int, close_away int, source text NOT NULL,
    synced_at timestamptz NOT NULL DEFAULT clock_timestamp())`,
  `CREATE INDEX IF NOT EXISTS lead_nhl_games_day ON lead_nhl_games(game_day)`,
];

export class NhlHistoryStore {
  private ready: Promise<void> | null = null;
  constructor(private query: Query) {}
  private ensure() {
    if (!this.ready) {
      this.ready = (async () => { for (const sql of nhlHistoryDDL) await this.query(sql); })();
      this.ready.catch(() => { this.ready = null; });
    }
    return this.ready;
  }
  async insert(g: NhlApiGame, espnId: string | null, close: { home: number | null; away: number | null }) {
    await this.ensure();
    await this.query(
      `INSERT INTO lead_nhl_games (nhl_id, game_day, season, post, home, away, hs, as_, last_period, espn_id, close_home, close_away, source)
       VALUES ($1,$2::date,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT DO NOTHING`,
      [g.id, g.date, g.season, g.gameType === 3, g.home, g.away, g.hs, g.as, g.lastPeriodType, espnId, close.home, close.away, SOURCE]);
  }
  async ids(from: string): Promise<Set<number>> {
    await this.ensure();
    const { rows } = await this.query("SELECT nhl_id FROM lead_nhl_games WHERE game_day >= $1::date", [from]);
    return new Set(rows.map(r => Number(r.nhl_id)));
  }
  /** Seed games plus synced games after the seed. */
  async history(): Promise<NhlHistGame[]> {
    await this.ensure();
    const { rows } = await this.query(
      "SELECT to_char(game_day,'YYYY-MM-DD') AS d, season, post, home, away, hs, as_, close_home, close_away FROM lead_nhl_games WHERE game_day > $1::date ORDER BY game_day, nhl_id",
      [SEED_THROUGH]);
    return [...SEED_GAMES, ...rows.map(r => ({ date: r.d, season: Number(r.season), post: !!r.post, home: r.home, away: r.away,
      hs: Number(r.hs), as: Number(r.as_), pc: noVigHome(r.close_home, r.close_away) }))];
  }
}

/** Days already confirmed complete in this process. */
const completeDays = new Set<string>();

const matchEspn = (events: EspnEvent[], g: NhlApiGame) => events.find(e => e.home === g.home && e.away === g.away) ?? null;

/**
 * Sync finished games day by day from the day after the seed through yesterday (ET). A final game is
 * stored once its DraftKings close is found, or without a close after 3 days. A day is complete when
 * every regular-season and playoff game is stored or was postponed. Returns the last complete day.
 */
export async function syncNhlHistory(query: Query, now: number, f: NhlFetchers, maxDays = 10): Promise<{ through: string; added: number }> {
  const store = new NhlHistoryStore(query);
  const yesterday = addDays(etDay(now), -1);
  let day = addDays(SEED_THROUGH, 1), through = SEED_THROUGH, added = 0, fetched = 0;
  const have = await store.ids(day);
  while (day <= yesterday) {
    if (completeDays.has(day)) { through = day; day = addDays(day, 1); continue; }
    if (fetched++ >= maxDays) break;
    const games = (await f.score(day)).filter(tracked);
    let complete = true, events: EspnEvent[] | null = null;
    for (const g of games) {
      if (have.has(g.id) || notPlayed(g)) continue;
      if (!isFinal(g)) { complete = false; continue; }
      events ??= await f.espnEvents(day).catch(() => [] as EspnEvent[]);
      const ev = matchEspn(events, g);
      const dk = ev ? await f.dk(ev.espnId).catch(() => null) : null;
      const close = { home: dk?.closeHome ?? null, away: dk?.closeAway ?? null };
      if ((close.home == null || close.away == null) && now < Date.parse(day + "T12:00:00Z") + 3 * DAY) { complete = false; continue; }
      await store.insert(g, ev?.espnId ?? null, close); have.add(g.id); added++;
    }
    if (!complete) break;
    completeDays.add(day); through = day; day = addDays(day, 1);
  }
  return { through, added };
}

// ── Capture ─────────────────────────────────────────────────────────────────

let lastTick: string | null = null;
let lastError: string | null = null;
let lastRuns: Record<string, string> = {};
let lastEvaluations: any[] = [];
export function resetNhlCaptureState() { completeDays.clear(); lastTick = null; lastError = null; lastRuns = {}; lastEvaluations = []; }

/** Central-time hour and day for a timestamp. */
export function ctClock(ms: number): { day: string; hour: number } {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(ms));
  const v = (t: string) => p.find(x => x.type === t)!.value;
  return { day: `${v("year")}-${v("month")}-${v("day")}`, hour: Number(v("hour")) };
}

/** Which capture step applies now: main or retry for tomorrow's games (ET date), or the 9:00 am cutoff for today's. */
export function capturePhase(now: number): { kind: "main" | "retry" | "cutoff"; target: string } | null {
  const { day, hour } = ctClock(now);
  if (hour === 19) return { kind: "main", target: addDays(day, 1) };
  if (hour === 22) return { kind: "retry", target: addDays(day, 1) };
  if (hour === 9) return { kind: "cutoff", target: day };
  return null;
}

export async function captureNhlDay(query: Query, now: number, target: string, kind: "main" | "retry" | "cutoff", f: NhlFetchers = defaultNhlFetchers) {
  const store = new LeadRecordStore(query);
  const games = (await f.score(target)).filter(g => tracked(g) && !notPlayed(g) && (g.state === "FUT" || g.state === "PRE"));
  const evaluations: any[] = [];
  const saved: string[] = [];
  if (!games.length) return { saved, evaluations };
  const pending = [];
  for (const g of games) {
    const id = leadRecordId(NHL_F5.id, NHL_F5.version, "nhl", `nhl:${g.id}`, SNAPSHOT);
    if (await store.get(id)) evaluations.push({ gameId: g.id, action: "saved earlier" });
    else if (Date.parse(g.startAt) > now) pending.push(g);
  }
  if (!pending.length) return { saved, evaluations };

  const base = (g: NhlApiGame): Omit<LeadRecordInput, "decision"> => ({
    lead: NHL_F5.id, ruleVersion: NHL_F5.version, eventKey: `nhl:${g.id}`, ids: { nhlGameId: g.id },
    awayTeam: teamName(g.away), homeTeam: teamName(g.home), startAt: g.startAt, snapshot: SNAPSHOT, source: SOURCE,
  });
  const put = async (input: LeadRecordInput, g: NhlApiGame) => {
    const rec = buildLeadRecord(input, Date.now());
    if (!rec) { evaluations.push({ gameId: g.id, action: "started" }); return; }
    const res = await store.put(rec);
    evaluations.push({ gameId: g.id, action: res.status === "saved" ? `saved ${rec.decision}` : res.status });
    if (res.status === "saved") saved.push(`${g.id}:${rec.decision}`);
  };

  // Inputs: history through the day before yesterday, yesterday's schedule for back-to-backs.
  const sync = await syncNhlHistory(query, now, f);
  const historyReady = sync.through >= addDays(target, -NHL_F5.lagDays);
  const prevDay = (await f.score(addDays(target, -1))).filter(g => tracked(g) && !notPlayed(g));
  const events = await f.espnEvents(target).catch(() => [] as EspnEvent[]);
  const hist = historyReady ? await new NhlHistoryStore(query).history() : [];

  for (const g of pending) {
    const ev = matchEspn(events, g);
    const dk = ev ? await f.dk(ev.espnId).catch(() => null) : null;
    const hasLine = dk?.home != null && dk?.away != null;
    if (kind === "cutoff") {
      // 9:00 am Central: anything still unsaved is recorded as no bet, never filled in later.
      await put({ ...base(g), ids: { nhlGameId: g.id, espnId: ev?.espnId ?? null }, decision: "NO_BET",
        reason: !historyReady ? "model inputs unavailable by 9:00 am Central" : "no DraftKings line by 9:00 am Central",
        inputs: { timing: TIMING, gameDay: target, cutoff: true } }, g);
      continue;
    }
    if (!hasLine) { evaluations.push({ gameId: g.id, action: "waiting for DraftKings line" }); continue; }
    if (!historyReady) { evaluations.push({ gameId: g.id, action: `history through ${sync.through}` }); continue; }
    const seasonDays = [...hist.filter(h => h.season === g.season).map(h => h.date),
      ...prevDay.filter(x => x.season === g.season).map(x => x.date), target];
    const t: NhlTarget = {
      date: target, season: g.season, post: g.gameType === 3, home: g.home, away: g.away,
      seasonStart: seasonDays.sort()[0],
      homeB2b: prevDay.some(x => x.home === g.home || x.away === g.home),
      awayB2b: prevDay.some(x => x.home === g.away || x.away === g.away),
    };
    const d = nhlDecide(ELO_SEED, hist, t, dk!.home, dk!.away);
    if (d.decision === "PASS") { evaluations.push({ gameId: g.id, action: d.reason }); continue; }
    const r = (n: number | null, k = 6) => (n == null ? null : Math.round(n * 10 ** k) / 10 ** k);
    await put({
      ...base(g), ids: { nhlGameId: g.id, espnId: ev!.espnId },
      decision: d.decision, reason: d.decision === "BET" ? null : d.reason,
      side: d.decision === "BET" ? d.side : null, line: null, price: d.decision === "BET" ? d.price : null,
      books: [{ book: "draftkings", line: null, price: dk!.home }],
      quotedAt: new Date(now).toISOString(),
      inputs: {
        timing: TIMING, capture: kind, gameDay: target, season: g.season, sideConvention: "books[0] is the home price",
        draftkings: { home: dk!.home, away: dk!.away, openHome: dk!.openHome, openAway: dk!.openAway },
        noVigHome: r(d.po), predictedMove: r(d.pred, 4), threshold: r(NHL_F5.threshold, 4),
        marketRatingHome: r(d.features.mrProb), eloHome: r(d.features.eloProb), features: d.features.named,
        homeB2b: t.homeB2b, awayB2b: t.awayB2b, seasonStart: t.seasonStart, historyThrough: sync.through,
      },
    }, g);
  }
  return { saved, evaluations };
}

export async function nhlLeadTick(query: Query = db.query, now = Date.now(), f: NhlFetchers = defaultNhlFetchers) {
  lastTick = new Date(now).toISOString();
  const phase = capturePhase(now);
  if (!phase) {
    // Off-window: keep history current (at most every 30 minutes).
    if (!lastRuns.sync || now - Date.parse(lastRuns.sync) > 30 * MIN) {
      lastRuns.sync = new Date(now).toISOString();
      await syncNhlHistory(query, now, f).catch(() => { lastError = "history sync failed"; });
    }
    return null;
  }
  const key = `${phase.target}:${phase.kind}`;
  if (lastRuns[key] === "done") return null;
  if (lastRuns[key] && now - Date.parse(lastRuns[key]) < 10 * MIN) return null;
  lastRuns[key] = new Date(now).toISOString();
  try {
    const out = await captureNhlDay(query, now, phase.target, phase.kind, f);
    lastRuns[key] = "done";
    lastEvaluations = out.evaluations;
    return out;
  } catch {
    lastError = `capture failed for ${key}`;
    return null;
  }
}

export function startLeadCaptureNhl() {
  if (!leadTrackingNhlEnabled()) {
    console.log("[lead-tracking] NHL capture off (set LEAD_TRACKING_NHL=true)");
    return;
  }
  const run = () => nhlLeadTick().catch(() => { lastError = "tick failed"; });
  setTimeout(run, 70_000);
  setInterval(run, MIN);
  console.log("[lead-tracking] NHL capture started");
}

export function registerNhlLeadRoutes(app: Express) {
  app.get("/api/lead-tracking/nhl/status", requireOwner, (_req: Request, res: Response) => {
    res.json({ lead: NHL_F5.id, ruleVersion: NHL_F5.version, label: "Tracking – not verified", enabled: leadTrackingNhlEnabled(),
      timing: TIMING, seedThrough: SEED_THROUGH, lastTick, lastError, lastRuns, evaluations: lastEvaluations });
  });
}
