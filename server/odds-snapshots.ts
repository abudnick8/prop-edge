/**
 * Timestamped price snapshots from The Odds API (free Starter plan, 500 credits/month).
 *
 * Why: the app needs its own record of sharp-book (Pinnacle, Circa) and retail prices
 * over time to measure line movement and closing line value (CLV). The Odds API terms
 * allow storing the data indefinitely and showing it in a commercial app
 * (https://the-odds-api.com/terms-and-conditions.html).
 *
 * Cost: 1 credit per market per region per call. Up to 10 named bookmakers count as one
 * region, and the /events endpoint is free (https://the-odds-api.com/liveapi/guides/v4/).
 *
 * Schedule (per sport, America/New_York days):
 *   NFL  – one "early" snapshot 30 min to 4 h before the first game of the day, plus a frozen
 *          close 5–10 min before every distinct kickoff time. Markets: h2h, spreads, totals.
 *   NBA  – main close: spreads, totals; optional h2h with confirmed quota headroom.
 *   NHL  – same as NBA. h2h, totals.
 *   MLB  – same as NBA. h2h, totals.
 *
 * Budget guards: a monthly cap (default 450 credits), and the API's own
 * x-requests-remaining header (stop when fewer than 50 would remain). Each planned
 * snapshot is claimed in Postgres before the request so a restart can't spend twice.
 */
import type { Express, Request, Response } from "express";
import axios from "axios";
import { db } from "./db";
import {afterSnapshots,registerPregame,setupPregame} from "./pregame-paper";
import { requireOwner } from "./middleware";
import { anV2Games } from "./an-board";
import { scoreGame, matchAnGame, anSplits, crossCheckAn, type Snap, type GameScore, type AnCheck } from "./sharp-score";

export type SnapSport = "nfl" | "nba" | "nhl" | "mlb";
type Query = (sql: string, args?: any[]) => Promise<{ rows: any[] }>;

const MIN = 60_000;
const HOUR = 60 * MIN;
const API = "https://api.the-odds-api.com/v4";

// 9 bookmakers (≤ 10) = one region for credit purposes.
export const SNAPSHOT_BOOKMAKERS = [
  "pinnacle", "circasports", "lowvig", "betonlineag",
  "draftkings", "fanduel", "betmgm", "williamhill_us", "betrivers",
];
export const SHARP_BOOKS = new Set(["pinnacle", "circasports"]);

interface SportPlan { key: string; markets: string[]; early: boolean; closes: "every-start" | "main-start" }
export const SPORT_PLANS: Record<SnapSport, SportPlan> = {
  nfl: { key: "americanfootball_nfl", markets: ["h2h", "spreads", "totals"], early: true, closes: "every-start" },
  nba: { key: "basketball_nba", markets: ["spreads", "totals"], early: false, closes: "main-start" },
  nhl: { key: "icehockey_nhl", markets: ["h2h", "totals"], early: false, closes: "main-start" },
  mlb: { key: "baseball_mlb", markets: ["h2h", "totals"], early: false, closes: "main-start" },
};

export const DEFAULT_MONTHLY_CAP = 450;
export const MIN_REMAINING_RESERVE = 50;

export interface ApiEvent { id: string; commence_time: string; home_team: string; away_team: string }
export interface DueSnapshot { planKey: string; kind: "early" | "close"; sport: SnapSport; targetStart: string | null }

/** YYYY-MM-DD in America/New_York. */
export function etDay(ms: number): string {
  return new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}
/** Calendar month used for the cap (UTC, YYYY-MM). */
export function monthKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 7);
}

/**
 * Which snapshots are due right now for one sport. Pure, so it can be tested.
 * `taken` holds plan keys already claimed.
 */
export function dueSnapshots(sport: SnapSport, events: ApiEvent[], now: number, taken: Set<string>): DueSnapshot[] {
  const plan = SPORT_PLANS[sport];
  const byDay = new Map<string, Map<number, number>>(); // day -> start ms -> count
  for (const e of events) {
    const t = Date.parse(e?.commence_time);
    // Keep games that already started today so the day's main start time can't shift
    // to a later start (which would spend a second close on the same day).
    if (!Number.isFinite(t) || t < now - 24 * HOUR) continue;
    const day = etDay(t);
    const starts = byDay.get(day) ?? new Map<number, number>();
    starts.set(t, (starts.get(t) ?? 0) + 1);
    byDay.set(day, starts);
  }
  const due: DueSnapshot[] = [];
  const inClose = (t: number) => now >= t - 10 * MIN && now <= t - 5 * MIN;
  for (const [day, starts] of Array.from(byDay.entries())) {
    const sorted = Array.from(starts.keys()).sort((a, b) => a - b);
    if (plan.early) {
      const first = sorted[0];
      const key = `${sport}:early:${day}`;
      if (now >= first - 4 * HOUR && now <= first - 30 * MIN && !taken.has(key)) {
        due.push({ planKey: key, kind: "early", sport, targetStart: new Date(first).toISOString() });
      }
    }
    let targets = sorted;
    if (plan.closes === "main-start") {
      // Start time with the most games; ties go to the earlier start.
      let best = sorted[0];
      for (const t of sorted) if ((starts.get(t) ?? 0) > (starts.get(best) ?? 0)) best = t;
      targets = [best];
    }
    for (const t of targets) {
      const iso = new Date(t).toISOString();
      const key = plan.closes === "main-start" ? `${sport}:close:${day}` : `${sport}:close:${iso}`;
      if (inClose(t) && !taken.has(key)) due.push({ planKey: key, kind: "close", sport, targetStart: iso });
    }
  }
  // At most one call per sport per tick: a close beats an early snapshot (it covers every event).
  due.sort((a, b) => (a.kind === "close" ? 0 : 1) - (b.kind === "close" ? 0 : 1));
  return due.slice(0, 1);
}

/** Credits a call will use: markets × 1 region. */
export function creditCost(sport: SnapSport): number {
  return SPORT_PLANS[sport].markets.length;
}

export function budgetAllows(cost: number, usedThisMonth: number, cap: number, reportedRemaining: number | null): boolean {
  if (usedThisMonth + cost > cap) return false;
  if (reportedRemaining != null && reportedRemaining - cost < MIN_REMAINING_RESERVE) return false;
  return true;
}

export interface SnapshotRow {
  eventId: string; commenceTime: string; homeTeam: string; awayTeam: string;
  minutesToStart: number; isClose: boolean; bookmakers: any[];
}

/** Keep only the fields we need; reject malformed events and prices. */
export function normalizeOdds(data: any, receivedMs: number): SnapshotRow[] {
  if (!Array.isArray(data)) return [];
  const rows: SnapshotRow[] = [];
  for (const e of data) {
    const t = Date.parse(e?.commence_time);
    if (!e?.id || !Number.isFinite(t) || !e.home_team || !e.away_team) continue;
    const bookmakers = (Array.isArray(e.bookmakers) ? e.bookmakers : []).map((b: any) => ({
      key: String(b?.key ?? ""),
      lastUpdate: b?.last_update ?? null,
      markets: (Array.isArray(b?.markets) ? b.markets : []).map((m: any) => ({
        key: String(m?.key ?? ""),
        lastUpdate: m?.last_update ?? null,
        outcomes: (Array.isArray(m?.outcomes) ? m.outcomes : [])
          .filter((o: any) => o && typeof o.name === "string" && Number.isFinite(o.price) && Math.abs(o.price) >= 100)
          .map((o: any) => (o.point == null ? { name: o.name, price: o.price } : { name: o.name, price: o.price, point: o.point })),
      })).filter((m: any) => m.key && m.outcomes.length >= 2),
    })).filter((b: any) => b.key && b.markets.length);
    const msToStart = t - receivedMs;
    if (msToStart <= 0) continue; // never store an in-game price as pregame
    // Same bounds as the database CHECK, on exact milliseconds (not the rounded minutes),
    // so a capture right at 5 or 10 minutes can't be flagged as a close and then rejected.
    const isClose = msToStart >= 5 * MIN && msToStart <= 10 * MIN;
    const minutesToStart = Math.round((msToStart / MIN) * 10) / 10;
    rows.push({
      eventId: String(e.id), commenceTime: new Date(t).toISOString(), homeTeam: e.home_team, awayTeam: e.away_team,
      minutesToStart, isClose, bookmakers,
    });
  }
  return rows;
}

export const SAVED_GAMES_SQL = `SELECT sport, event_id, away_team, home_team, commence_time,
    COUNT(*)::int AS snapshots, BOOL_OR(is_close) AS has_close,
    MIN(captured_at) AS first_captured, MAX(captured_at) AS last_captured
  FROM odds_api_snapshots
  WHERE commence_time >= $1 AND ($2::text IS NULL OR sport = $2)
  GROUP BY sport, event_id, away_team, home_team, commence_time
  ORDER BY commence_time DESC, sport, away_team
  LIMIT $3`;

/** Saved games with their Odds API game IDs and a link to each game's snapshots. */
export async function savedGames(query: Query, now: number, opts: { sport?: string | null; days?: number; limit?: number } = {}) {
  const days = Number.isInteger(opts.days) && opts.days! > 0 && opts.days! <= 60 ? opts.days! : 3;
  const limit = Number.isInteger(opts.limit) && opts.limit! > 0 && opts.limit! <= 500 ? opts.limit! : 100;
  const sport = opts.sport && opts.sport in SPORT_PLANS ? opts.sport : null;
  const { rows } = await query(SAVED_GAMES_SQL, [new Date(now - days * 24 * HOUR).toISOString(), sport, limit]);
  return rows.map(r => ({
    sport: r.sport, eventId: r.event_id, game: `${r.away_team} at ${r.home_team}`,
    awayTeam: r.away_team, homeTeam: r.home_team, commenceTime: new Date(r.commence_time).toISOString(),
    snapshots: Number(r.snapshots), hasClose: r.has_close === true,
    firstCaptured: r.first_captured ? new Date(r.first_captured).toISOString() : null,
    lastCaptured: r.last_captured ? new Date(r.last_captured).toISOString() : null,
    snapshotsUrl: `/api/odds-snapshots/${r.sport}/${encodeURIComponent(r.event_id)}`,
  }));
}

/** Max Action Network scoreboard pulls per status page load (4 sports × 2 days). */
export const MAX_AN_PULLS = 8;

type SavedGame = Awaited<ReturnType<typeof savedGames>>[number];

/**
 * Sharp Score for each saved game, from its stored snapshots plus Action Network's current
 * splits (read live, not stored). `fetchAn` is injectable for tests.
 */
export async function withSharpScores(query: Query, games: SavedGame[],
  fetchAn: (league: string, date: string) => Promise<any[]> = (l, d) => anV2Games(l, { date: d })) {
  if (!games.length) return [];
  const { rows } = await query(
    "SELECT sport,event_id,captured_at,is_close,bookmakers FROM odds_api_snapshots WHERE (sport,event_id) IN (SELECT * FROM UNNEST($1::text[],$2::text[])) ORDER BY captured_at",
    [games.map(g => g.sport), games.map(g => g.eventId)]);
  const snaps = new Map<string, Snap[]>();
  for (const r of rows) {
    const k = `${r.sport}|${r.event_id}`;
    const list = snaps.get(k) ?? [];
    list.push({ capturedAt: new Date(r.captured_at).toISOString(), isClose: r.is_close === true, bookmakers: r.bookmakers ?? [] });
    snaps.set(k, list);
  }
  // Action Network is free (no credits), but keep pulls small: one per sport per ET day,
  // at most MAX_AN_PULLS per page load, on top of an-board's 3-minute response cache.
  // Nothing here calls The Odds API; scores use only stored snapshots.
  const anCache = new Map<string, Promise<any[]>>();
  const an = (league: string, date: string) => {
    const k = `${league}|${date}`;
    if (!anCache.has(k)) {
      if (anCache.size >= MAX_AN_PULLS) return Promise.resolve([] as any[]);
      anCache.set(k, fetchAn(league, date).catch(() => []));
    }
    return anCache.get(k)!;
  };
  const out: (SavedGame & { sharpScore: GameScore | null; splitsSource: string | null; actionNetworkCheck: AnCheck })[] = [];
  for (const g of games) {
    const list = snaps.get(`${g.sport}|${g.eventId}`) ?? [];
    const date = etDay(Date.parse(g.commenceTime)).replace(/-/g, "");
    const match = matchAnGame(await an(g.sport, date), g.awayTeam, g.homeTeam, g.commenceTime);
    const check = crossCheckAn(g.sport as any, match, g.awayTeam, g.homeTeam, list);
    // Splits feed the score only when Action Network's line agrees with our own snapshot
    // and the splits pass the sanity check; otherwise G and R are left out.
    const usable = check.status === "agrees";
    const splits = match && usable ? anSplits(match, g.awayTeam, g.homeTeam) : undefined;
    const key: Record<string, "spreads" | "totals" | "h2h"> = { spread: "spreads", total: "totals", moneyline: "h2h" };
    if (splits) for (const sc of check.splits) if (!sc.ok) delete splits[key[sc.market]];
    out.push({ ...g, sharpScore: list.length ? scoreGame(g.sport as any, g.awayTeam, g.homeTeam, list, splits) : null,
      splitsSource: splits ? "Action Network (current, not frozen)" : null, actionNetworkCheck: check });
  }
  return out;
}

export const snapshotDDL = [
  `CREATE TABLE IF NOT EXISTS odds_api_calls (
    plan_key text PRIMARY KEY, sport text NOT NULL, kind text NOT NULL, target_start timestamptz,
    claimed_at timestamptz NOT NULL DEFAULT clock_timestamp(), month text NOT NULL,
    credits int NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'claimed',
    http_status int, requests_remaining int, requests_used int, events int)`,
  `CREATE INDEX IF NOT EXISTS odds_api_calls_month ON odds_api_calls(month)`,
  `CREATE TABLE IF NOT EXISTS odds_api_snapshots (
    id bigserial PRIMARY KEY, plan_key text NOT NULL REFERENCES odds_api_calls(plan_key),
    sport text NOT NULL, event_id text NOT NULL, commence_time timestamptz NOT NULL,
    home_team text NOT NULL, away_team text NOT NULL,
    captured_at timestamptz NOT NULL, minutes_to_start numeric NOT NULL, is_close boolean NOT NULL,
    bookmakers jsonb NOT NULL,
    UNIQUE(plan_key, event_id),
    CHECK (captured_at < commence_time),
    CHECK (NOT is_close OR captured_at BETWEEN commence_time - interval '10 minutes' AND commence_time - interval '5 minutes'))`,
  `CREATE INDEX IF NOT EXISTS odds_api_snapshots_event ON odds_api_snapshots(sport, event_id, captured_at)`,
];

// ── Runtime ─────────────────────────────────────────────────────────────────
const eventsCache = new Map<SnapSport, { ts: number; events: ApiEvent[] }>();
let lastRemaining: number | null = null;
let lastError: string | null = null;
let lastTick: string | null = null;

export function snapshotsEnabled(): boolean {
  return !!process.env.ODDS_API_KEY && !!process.env.DATABASE_URL && process.env.ODDS_SNAPSHOTS_ENABLED !== "false";
}
export function monthlyCap(): number {
  const n = Number(process.env.ODDS_SNAPSHOTS_MONTHLY_CAP);
  return Number.isInteger(n) && n > 0 && n <= 500 ? n : DEFAULT_MONTHLY_CAP;
}

async function getEvents(sport: SnapSport, now: number): Promise<ApiEvent[]> {
  const c = eventsCache.get(sport);
  if (c && now - c.ts < HOUR) return c.events;
  // /events is free (no credits).
  const { data } = await axios.get(`${API}/sports/${SPORT_PLANS[sport].key}/events`, {
    params: { apiKey: process.env.ODDS_API_KEY, dateFormat: "iso" }, timeout: 12000,
  });
  const events: ApiEvent[] = Array.isArray(data) ? data : [];
  eventsCache.set(sport, { ts: now, events });
  return events;
}

export async function usedThisMonth(query: Query, now: number): Promise<number> {
  const { rows } = await query("SELECT COALESCE(SUM(credits),0)::int AS used FROM odds_api_calls WHERE month=$1", [monthKey(now)]);
  return Number(rows[0]?.used ?? 0);
}

export function nbaHeadroom(used:number,cap:number,remaining:number|null) {
  return remaining!==null && budgetAllows(3,used,Math.min(450,cap),remaining);
}
// A bonus h2h window gets lower priority than every regular call. Leave space
// for three other daily slates plus the NFL's multi-start days.
export function earlyNBA(events:ApiEvent[],now:number,taken:Set<string>,used:number,remaining:number|null){
  const d=new Date(now),days=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate()-d.getUTCDate()+1;
  const reserve=days*12+12;
  const day=etDay(now),key="nba:ml-early:"+day;
  const first=Math.min(...events.map(e=>Date.parse(e.commence_time)).filter(t=>Number.isFinite(t)&&etDay(t)===day));
  if(taken.has(key)||!(first-now>=110*MIN&&first-now<=120*MIN)||remaining==null||
     !budgetAllows(1+reserve,used,Math.min(monthlyCap(),450),remaining))return null;
  return {planKey:key,sport:"nba" as const,kind:"early" as const,targetStart:new Date(first).toISOString(),markets:["h2h"]};
}
export async function runSnapshot(query: Query, due: DueSnapshot, now: number): Promise<string> {
  let markets=SPORT_PLANS[due.sport].markets;
  if(due.sport==="nba" && process.env.ML_TRIAL_ENABLED!=="false" && lastRemaining!==null &&
    nbaHeadroom(await usedThisMonth(query,now),monthlyCap(),lastRemaining))markets=[...markets,"h2h"];
  return callOddsApi(query, { ...due, markets }, now,
    async cost => budgetAllows(cost, await usedThisMonth(query, now), monthlyCap(), lastRemaining));
}

/** Last x-requests-remaining reported by The Odds API (null until the first call). */
export function reportedRemaining(): number | null { return lastRemaining; }

/**
 * One claimed, budget-checked Odds API call whose rows are stored in odds_api_snapshots.
 * `allow` decides whether the call may spend `cost` credits; the claim is only made if it says yes.
 */
export async function callOddsApi(query: Query,
  due: { planKey: string; sport: SnapSport; kind: string; targetStart: string | null; markets: string[] },
  now: number, allow: (cost: number) => Promise<boolean>,
  tapeSink?:(row:SnapshotRow,received:number)=>Promise<boolean>): Promise<string> {
  if((due.kind==="tape")!==!!tapeSink)return "error";
  const cost = due.markets.length;
  if (!(await allow(cost))) return "budget";
  // Claim first so a restart or overlapping tick can't spend credits twice.
  const claim = await query(
    `INSERT INTO odds_api_calls (plan_key,sport,kind,target_start,month,credits) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT DO NOTHING RETURNING plan_key`,
    [due.planKey, due.sport, due.kind, due.targetStart, monthKey(now), cost]);
  if (!claim.rows.length) return "taken";
  try {
    const resp = await axios.get(`${API}/sports/${SPORT_PLANS[due.sport].key}/odds`, {
      params: {
        apiKey: process.env.ODDS_API_KEY, bookmakers: SNAPSHOT_BOOKMAKERS.join(","),
        markets: due.markets.join(","), oddsFormat: "american", dateFormat: "iso",
      },
      timeout: 15000, validateStatus: () => true,
    });
    const received = Date.now();
    const remaining = Number(resp.headers?.["x-requests-remaining"]);
    const used = Number(resp.headers?.["x-requests-used"]);
    const last = Number(resp.headers?.["x-requests-last"]);
    if (Number.isFinite(remaining)) lastRemaining = remaining;
    if (resp.status !== 200) {
      lastError = `HTTP ${resp.status} for ${due.sport}`;
      await query("UPDATE odds_api_calls SET status='error', http_status=$2, credits=$3 WHERE plan_key=$1",
        [due.planKey, resp.status, Number.isFinite(last) ? last : 0]);
      return "error";
    }
    const rows = normalizeOdds(resp.data, received);
    let stored = 0;
    for (const r of rows) {
      // One bad row must not lose the rest of a call that already spent credits.
      try {
      if(tapeSink){
        if(await tapeSink(r,received))stored++;
        continue;
      }
      await query(
        `INSERT INTO odds_api_snapshots (plan_key,sport,event_id,commence_time,home_team,away_team,captured_at,minutes_to_start,is_close,bookmakers)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) ON CONFLICT DO NOTHING`,
        [due.planKey, due.sport, r.eventId, r.commenceTime, r.homeTeam, r.awayTeam, new Date(received).toISOString(),
          r.minutesToStart, r.isClose, JSON.stringify(r.bookmakers)]);
        stored++;
      } catch {
        lastError = `snapshot row rejected for ${due.sport}`;
      }
    }
    await query(
      "UPDATE odds_api_calls SET status='ok', http_status=200, credits=$2, requests_remaining=$3, requests_used=$4, events=$5 WHERE plan_key=$1",
      [due.planKey, Number.isFinite(last) ? last : cost, Number.isFinite(remaining) ? remaining : null,
        Number.isFinite(used) ? used : null, stored]);
    if (stored === rows.length) lastError = null;
    return "ok";
  } catch (e: any) {
    // Never log the request URL: it contains the key.
    lastError = `request failed for ${due.sport}`;
    await query("UPDATE odds_api_calls SET status='error' WHERE plan_key=$1", [due.planKey]).catch(() => {});
    return "error";
  }
}

async function takenKeys(query: Query, now: number): Promise<Set<string>> {
  const { rows } = await query("SELECT plan_key FROM odds_api_calls WHERE claimed_at > $1", [new Date(now - 3 * 24 * HOUR).toISOString()]);
  return new Set(rows.map(r => r.plan_key));
}

export async function tick(query: Query = db.query, now = Date.now()) {
  lastTick = new Date(now).toISOString();
  const taken = await takenKeys(query, now);
  const nflCloses:string[]=[],huntPlans:string[]=[];
  for (const sport of Object.keys(SPORT_PLANS) as SnapSport[]) {
    try {
      const events = await getEvents(sport, now);
      for (const due of dueSnapshots(sport, events, now, taken)) {
        const result = await runSnapshot(query, due, now);
        if(result==="ok")huntPlans.push(due.planKey);
        if(result==="ok"&&sport==="nfl"&&due.kind==="close")nflCloses.push(due.planKey);
        console.log(`[odds-snapshots] ${due.planKey} -> ${result}`);
      }
    } catch {
      lastError = `events unavailable for ${sport}`;
    }
  }
  if(process.env.ML_TRIAL_ENABLED!=="false"&&lastRemaining!==null){
    const due=earlyNBA(eventsCache.get("nba")?.events??[],now,taken,await usedThisMonth(query,now),lastRemaining);
    if(due&&await callOddsApi(query,due,now,async()=>!!earlyNBA(eventsCache.get("nba")?.events??[],now,taken,await usedThisMonth(query,now),lastRemaining))==="ok")huntPlans.push(due.planKey);
  }
  await afterSnapshots(query,now,taken,eventsCache,nflCloses,huntPlans).catch(()=>console.warn("[pregame] tick unavailable"));
}
// Read the existing free schedule cache only. MLB is capture-only; the
// pregame-v1 prediction and grading jobs must not see baseball fixtures.
function cachedSchedule<T extends SnapSport>(now:number,leagues:readonly T[]){
  return leagues.flatMap(sport=>{
    const source=eventsCache.get(sport);
    if(!source||now-source.ts>HOUR)return [];
    return source.events.filter(e=>e.away_team&&e.home_team&&Date.parse(e.commence_time)>now).map(e=>({
      sport,away:e.away_team,home:e.home_team,start:e.commence_time,event:e.id
    }));
  });
}
export function splitSchedule(now:number){
  return cachedSchedule(now,["nba","nfl","mlb"] as const);
}
export function trialSchedule(now:number){
  return cachedSchedule(now,["nba","nfl","nhl"] as const);
}

export function startOddsSnapshots() {
  if (!snapshotsEnabled()) {
    if(process.env.DATABASE_URL)setupPregame(true);
    console.log("[odds-snapshots] disabled (needs ODDS_API_KEY and DATABASE_URL)");
    return;
  }
  (async () => {
    for (const sql of snapshotDDL) await db.query(sql);
    setupPregame(false);
    const run = () => tick().catch(() => { lastError = "tick failed"; });
    setTimeout(run, 30_000);
    setInterval(run, MIN);
    console.log("[odds-snapshots] scheduler started");
  })().catch(() => console.warn("[odds-snapshots] setup failed"));
}

export function registerOddsSnapshotRoutes(app: Express) {
  registerPregame(app);
  // Owner-only until the Sharp Score (PR B) is reviewed.
  app.get("/api/odds-snapshots/status", requireOwner, async (_req: Request, res: Response) => {
    const now = Date.now();
    const base = { enabled: snapshotsEnabled(), monthlyCap: monthlyCap(), bookmakers: SNAPSHOT_BOOKMAKERS,
      plans: SPORT_PLANS, lastTick, lastError, reportedRemaining: lastRemaining };
    if (!snapshotsEnabled()) return res.json(base);
    try {
      const used = await usedThisMonth(db.query, now);
      const { rows: calls } = await db.query(
        "SELECT plan_key,sport,kind,target_start,claimed_at,credits,status,http_status,requests_remaining,events FROM odds_api_calls ORDER BY claimed_at DESC LIMIT 25");
      const games = await withSharpScores(db.query, await savedGames(db.query, now, { days: 3, limit: 100 }));
      res.json({ ...base, month: monthKey(now), usedThisMonth: used, recentCalls: calls, savedGames: games });
    } catch {
      res.status(500).json({ ...base, error: "status unavailable" });
    }
  });

  // Game ID lookup: ?sport=nfl&days=7&team=seahawks
  app.get("/api/odds-snapshots/games", requireOwner, async (req: Request, res: Response) => {
    if (!snapshotsEnabled()) return res.json({ games: [] });
    const sport = req.query.sport ? String(req.query.sport).toLowerCase() : null;
    if (sport && !(sport in SPORT_PLANS)) return res.status(400).json({ error: "unknown sport" });
    const days = req.query.days ? Number(req.query.days) : undefined;
    const team = req.query.team ? String(req.query.team).toLowerCase().slice(0, 40) : "";
    try {
      let games = await savedGames(db.query, Date.now(), { sport, days, limit: 500 });
      if (team) games = games.filter(g => g.game.toLowerCase().includes(team));
      res.json({ sport: sport ?? "all", games });
    } catch {
      res.status(500).json({ error: "games unavailable" });
    }
  });

  app.get("/api/odds-snapshots/:sport/:eventId", requireOwner, async (req: Request, res: Response) => {
    const sport = String(req.params.sport).toLowerCase();
    if (!(sport in SPORT_PLANS)) return res.status(400).json({ error: "unknown sport" });
    try {
      const { rows } = await db.query(
        "SELECT plan_key,event_id,commence_time,home_team,away_team,captured_at,minutes_to_start,is_close,bookmakers FROM odds_api_snapshots WHERE sport=$1 AND event_id=$2 ORDER BY captured_at",
        [sport, String(req.params.eventId)]);
      res.json({ sport, eventId: req.params.eventId, snapshots: rows });
    } catch {
      res.status(500).json({ error: "snapshots unavailable" });
    }
  });
}
