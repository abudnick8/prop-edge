/**
 * MLB capture for the series low-score Under lead (Clubhouse IQ Lead Tracking Plan, step T3).
 *
 * Off by default. Turns on only when LEAD_TRACKING_MLB=true and ODDS_API_KEY and DATABASE_URL are set.
 *
 * Series, scores and game status come from the MLB Stats API (statsapi.mlb.com). Totals prices come
 * from The Odds API (totals only, 1 credit per call, all games in one call) and are stored in
 * odds_api_snapshots like every other snapshot. Decisions are saved once, before first pitch, in the
 * insert-only lead_tracking_records table (step T2).
 *
 * Snapshots for a qualifying game:
 *   mlb_morning      previous series game finished on an earlier day. One call per day at
 *                    10:00 am ET (or 30 min before the earliest qualifying start). If too few books post
 *                    a total, one retry at 1:00 pm ET (or 30 min before start), then the final answer.
 *   mlb_after_game1  previous game was earlier the same day (doubleheader game 2, or after a
 *                    resumption). First try 15 min after the game is first seen qualifying, up to 3
 *                    tries, last one 15 min before start.
 *   mlb_close        only for saved BETs, 5–8 min before start, for closing line value. Reuses the
 *                    regular close snapshot when there is one.
 *
 * Credit guard: a tracker-only monthly limit (LEAD_TRACKING_MONTHLY_CREDITS, default 60, max 100),
 * plus the app-wide cap and a reserve of 100 credits on The Odds API's own remaining count.
 */
import type { Express, Request, Response } from "express";
import axios from "axios";
import { db } from "./db";
import { requireOwner } from "./middleware";
import {
  MLB_L03, mlbGamesFromSchedule, mlbEvaluate, mlbDecide, quotesFromOddsApi,
  type MlbGame, type MlbDecision,
} from "../shared/lead-rules";
import { buildLeadRecord, leadRecordId, LeadRecordStore, type LeadRecordInput } from "./lead-records";
import {
  callOddsApi, usedThisMonth, monthlyCap, reportedRemaining, budgetAllows, etDay, monthKey, snapshotDDL,
  type ApiEvent,
} from "./odds-snapshots";

type Query = (sql: string, args?: any[]) => Promise<{ rows: any[] }>;

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ODDS_API = "https://api.the-odds-api.com/v4";
const MLB_API = "https://statsapi.mlb.com/api/v1";
const SOURCE = "The Odds API; MLB Stats API";

export const LEAD_KEY_PREFIX = "lead:";
export const DEFAULT_LEAD_CREDITS = 60;
export const MAX_LEAD_CREDITS = 100;
export const LEAD_REMAINING_RESERVE = 100;
export const G2_MAX_ATTEMPTS = 3;

export function leadTrackingMlbEnabled(): boolean {
  return process.env.LEAD_TRACKING_MLB === "true" && !!process.env.ODDS_API_KEY && !!process.env.DATABASE_URL;
}
export function leadMonthlyCredits(): number {
  const n = Number(process.env.LEAD_TRACKING_MONTHLY_CREDITS);
  return Number.isInteger(n) && n > 0 && n <= MAX_LEAD_CREDITS ? n : DEFAULT_LEAD_CREDITS;
}

// ── Pure helpers ────────────────────────────────────────────────────────────

/** Epoch ms for a wall-clock time in America/New_York on a YYYY-MM-DD day (handles daylight time). */
export function etClock(day: string, hour: number, minute = 0): number {
  const [y, m, d] = day.split("-").map(Number);
  for (const off of [4, 5]) {
    const t = Date.UTC(y, m - 1, d, hour + off, minute);
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date(t));
    const get = (k: string) => Number(parts.find(p => p.type === k)?.value);
    if (get("year") === y && get("month") === m && get("day") === d && get("hour") === hour && get("minute") === minute) return t;
  }
  throw new Error(`no ET time ${day} ${hour}:${minute}`);
}

/** Budget for one tracker call: tracker limit, app-wide cap, and a 100-credit reserve on the API's own count. */
export function leadBudgetAllows(cost: number, leadUsed: number, leadCap: number, totalUsed: number,
  totalCap: number, remaining: number | null): boolean {
  if (leadUsed + cost > leadCap) return false;
  if (!budgetAllows(cost, totalUsed, totalCap, remaining)) return false;
  if (remaining != null && remaining - cost < LEAD_REMAINING_RESERVE) return false;
  return true;
}

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** The Odds API's full team name ends with MLB's club name ("Arizona Diamondbacks" / "Diamondbacks"). */
export function teamMatches(oddsName: string, clubName: string): boolean {
  const o = norm(oddsName), c = norm(clubName);
  return !!c && (o === c || o.endsWith(" " + c));
}

/** One MLB game plus what the tracker needs beyond the rules engine. */
export interface MlbTarget extends MlbGame {
  awayClub: string; homeClub: string; awayName: string; homeName: string; abstractCode: string;
}

/** Flatten a schedule response (hydrate=linescore,team), keeping team names and the abstract status. */
export function mlbTargetsFromSchedule(resp: any): MlbTarget[] {
  const base = mlbGamesFromSchedule(resp);
  const raw = new Map<string, any>();
  for (const d of Array.isArray(resp?.dates) ? resp.dates : [])
    for (const g of Array.isArray(d?.games) ? d.games : []) raw.set(`${d.date}|${g.gamePk}`, g);
  return base.map(g => {
    const r = raw.get(`${g.date}|${g.gamePk}`) ?? {};
    const a = r.teams?.away?.team ?? {}, h = r.teams?.home?.team ?? {};
    return {
      ...g, awayClub: a.clubName ?? a.teamName ?? a.name ?? "", homeClub: h.clubName ?? h.teamName ?? h.name ?? "",
      awayName: a.name ?? a.clubName ?? "", homeName: h.name ?? h.clubName ?? "", abstractCode: r.status?.abstractGameCode ?? "",
    };
  });
}

/** Traditional doubleheader game 2: MLB's listed time is a placeholder, so the Odds API time is used. */
const placeholderTime = (g: MlbGame) => g.doubleHeader === "Y" && (g.gameNumber ?? 1) === 2;
const gameDay = (g: MlbGame) => g.officialDate ?? g.date;

/**
 * Pair today's MLB games with Odds API events: same teams in the same orientation on the same ET day.
 * Doubleheaders pair in order when both sides list the same number of games; otherwise by nearest
 * start (a placeholder game 2 takes an event starting at least 2 h after game 1).
 */
export function matchEvents(games: MlbTarget[], events: ApiEvent[]): Map<number, ApiEvent> {
  const out = new Map<number, ApiEvent>();
  const groups = new Map<string, MlbTarget[]>();
  for (const g of games) {
    const k = `${gameDay(g)}|${g.awayId}|${g.homeId}`;
    groups.set(k, [...(groups.get(k) ?? []), g]);
  }
  for (const group of Array.from(groups.values())) {
    const ms = group.filter((g, i) => group.findIndex(x => x.gamePk === g.gamePk) === i)
      .sort((a, b) => (a.gameNumber ?? 1) - (b.gameNumber ?? 1) || Date.parse(a.gameDate) - Date.parse(b.gameDate));
    const first = ms[0];
    const evs = events.filter(e => teamMatches(e.away_team, first.awayClub) && teamMatches(e.home_team, first.homeClub)
      && etDay(Date.parse(e.commence_time)) === gameDay(first))
      .sort((a, b) => Date.parse(a.commence_time) - Date.parse(b.commence_time));
    if (!evs.length) continue;
    if (evs.length === ms.length) { ms.forEach((g, i) => out.set(g.gamePk, evs[i])); continue; }
    const used = new Set<string>();
    for (const g of ms) {
      let best: ApiEvent | null = null, bestGap = Infinity;
      for (const e of evs) {
        if (used.has(e.id)) continue;
        const t = Date.parse(e.commence_time);
        // Placeholder game 2: the earliest listing at least 2 h after game 1's start (within 12 h).
        const after = t - (Date.parse(first.gameDate) + 2 * HOUR);
        const gap = placeholderTime(g) ? (after >= 0 && after <= 10 * HOUR ? after : Infinity)
          : Math.abs(t - Date.parse(g.gameDate)) <= 3 * HOUR ? Math.abs(t - Date.parse(g.gameDate)) : Infinity;
        if (gap < bestGap) { best = e; bestGap = gap; }
      }
      if (best) { out.set(g.gamePk, best); used.add(best.id); }
    }
  }
  return out;
}

/** Scheduled start used for timing and for the save deadline. */
export function startFor(g: MlbGame, ev: ApiEvent | undefined): number | null {
  const mlb = Date.parse(g.gameDate), odds = ev ? Date.parse(ev.commence_time) : NaN;
  if (placeholderTime(g)) return Number.isFinite(odds) ? odds : null;
  if (Number.isFinite(mlb) && Number.isFinite(odds)) return Math.min(mlb, odds);
  return Number.isFinite(mlb) ? mlb : Number.isFinite(odds) ? odds : null;
}

/** When the morning snapshot and its single retry are due for a game on `day`. */
export function morningTimes(day: string, start: number) {
  const morning = Math.min(etClock(day, 10), start - 30 * MIN);
  const retryClock = etClock(day, 13);
  const retry = Math.min(retryClock, start - 30 * MIN);
  return { morning, retry, retryLabel: retry === retryClock ? "1:00 pm ET" : "30 min before start" };
}

/** When the n-th (1-based) after-game-1 attempt is due. The last allowed time is 15 min before start. */
export function g2AttemptDue(firstSeen: number, start: number, n: number): number {
  return Math.min(firstSeen + 15 * MIN * n, start - 15 * MIN);
}

export const inCloseWindow = (now: number, start: number) => now >= start - 8 * MIN && now <= start - 5 * MIN;

// ── Runtime ─────────────────────────────────────────────────────────────────

export interface Fetchers {
  schedule: (now: number) => Promise<any>;
  events: (now: number) => Promise<ApiEvent[]>;
}

let scheduleCache: { ts: number; key: string; data: any } | null = null;
let eventsCache: { ts: number; events: ApiEvent[] } | null = null;

const defaultFetchers: Fetchers = {
  async schedule(now) {
    const end = etDay(now), start = etDay(now - 2 * DAY);
    const key = `${start}|${end}`;
    if (scheduleCache && scheduleCache.key === key && now - scheduleCache.ts < 3 * MIN) return scheduleCache.data;
    const { data } = await axios.get(`${MLB_API}/schedule`, {
      params: { sportId: 1, startDate: start, endDate: end, gameType: "R", hydrate: "linescore,team" }, timeout: 12000,
    });
    scheduleCache = { ts: now, key, data };
    return data;
  },
  async events(now) {
    if (eventsCache && now - eventsCache.ts < 10 * MIN) return eventsCache.events;
    // /events is free (no credits).
    const { data } = await axios.get(`${ODDS_API}/sports/baseball_mlb/events`, {
      params: { apiKey: process.env.ODDS_API_KEY, dateFormat: "iso" }, timeout: 12000,
    });
    eventsCache = { ts: now, events: Array.isArray(data) ? data : [] };
    return eventsCache.events;
  },
};

const firstSeenQualified = new Map<number, number>();
let lastTick: string | null = null;
let lastError: string | null = null;
let lastEvaluations: any[] = [];

/** Test hook: forget in-memory state between runs. */
export function resetLeadCaptureState() {
  firstSeenQualified.clear(); scheduleCache = null; eventsCache = null;
  lastTick = null; lastError = null; lastEvaluations = [];
}

export async function leadCreditsThisMonth(query: Query, now: number): Promise<number> {
  const { rows } = await query(
    "SELECT COALESCE(SUM(credits),0)::int AS used FROM odds_api_calls WHERE month=$1 AND plan_key LIKE 'lead:%'", [monthKey(now)]);
  return Number(rows[0]?.used ?? 0);
}

interface SnapRow { planKey: string; capturedAt: number; isClose: boolean; bookmakers: any[] }

async function rowsFor(query: Query, eventIds: string[]): Promise<Map<string, SnapRow[]>> {
  const out = new Map<string, SnapRow[]>();
  if (!eventIds.length) return out;
  const { rows } = await query(
    `SELECT plan_key, event_id, captured_at, is_close, bookmakers FROM odds_api_snapshots
     WHERE sport='mlb' AND event_id = ANY($1) ORDER BY captured_at`, [eventIds]);
  for (const r of rows) {
    const list = out.get(r.event_id) ?? [];
    list.push({ planKey: r.plan_key, capturedAt: new Date(r.captured_at).getTime(), isClose: !!r.is_close,
      bookmakers: typeof r.bookmakers === "string" ? JSON.parse(r.bookmakers) : r.bookmakers ?? [] });
    out.set(r.event_id, list);
  }
  return out;
}

async function takenKeys(query: Query, now: number): Promise<Set<string>> {
  const { rows } = await query("SELECT plan_key FROM odds_api_calls WHERE plan_key LIKE 'lead:%' AND claimed_at > $1",
    [new Date(now - 3 * DAY).toISOString()]);
  return new Set(rows.map(r => r.plan_key));
}

interface Work {
  g: MlbTarget; ev?: ApiEvent; start: number | null; evaluation: MlbDecision;
  snapshot: "mlb_morning" | "mlb_after_game1" | null; action?: string;
}

function recordInput(w: Work, snapshot: string, d: { decision: "BET" | "PASS" | "NO_BET"; reason?: string },
  extra: Partial<LeadRecordInput> = {}, row?: SnapRow): LeadRecordInput {
  const ev = w.evaluation;
  return {
    lead: MLB_L03.id, ruleVersion: MLB_L03.version, eventKey: `mlb:gamePk:${w.g.gamePk}`,
    ids: { gamePk: w.g.gamePk, oddsApiEventId: w.ev?.id ?? null },
    awayTeam: w.g.awayName || w.g.awayClub, homeTeam: w.g.homeName || w.g.homeClub,
    startAt: new Date(w.start!).toISOString(), snapshot, decision: d.decision, reason: d.reason ?? null,
    books: row ? quotesFromOddsApi(row.bookmakers, "totals", "Under") : [],
    quotedAt: row ? new Date(row.capturedAt).toISOString() : null,
    inputs: {
      prev: "prev" in ev ? ev.prev ?? null : null, seriesGameNumber: w.g.seriesGameNumber ?? null,
      doubleHeader: w.g.doubleHeader ?? null, gameNumber: w.g.gameNumber ?? null, venueId: w.g.venueId ?? null,
      ...(extra.inputs ?? {}),
    },
    source: SOURCE, ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== "inputs")),
  };
}

/** Decide from one snapshot row: BET, PASS on price, or "no line" when too few books posted. */
function decideRow(row: SnapRow | undefined) {
  if (!row) return { ok: false as const };
  const d = mlbDecide(quotesFromOddsApi(row.bookmakers, "totals", "Under"));
  if (d.decision === "PASS" && d.reason === "not enough books") return { ok: false as const, consensus: d.consensus };
  return { ok: true as const, d };
}

export async function leadTick(query: Query = db.query, now = Date.now(), fetchers: Fetchers = defaultFetchers) {
  lastTick = new Date(now).toISOString();
  const store = new LeadRecordStore(query);
  const today = etDay(now);
  const all = mlbTargetsFromSchedule(await fetchers.schedule(now));
  const todays = all.filter(g => gameDay(g) === today && g.gameType === "R")
    .filter((g, i, a) => a.findIndex(x => x.gamePk === g.gamePk) === i);
  let events: ApiEvent[] = [];
  try { events = await fetchers.events(now); } catch { lastError = "odds events unavailable"; }
  const matched = matchEvents(todays, events);

  const work: Work[] = todays.map(g => {
    const ev = matched.get(g.gamePk);
    const evaluation = mlbEvaluate(g, all);
    const snapshot = evaluation.status === "QUALIFIES" ? (evaluation.prev.dayGap === 0 ? "mlb_after_game1" : "mlb_morning") : null;
    if (snapshot === "mlb_after_game1" && !firstSeenQualified.has(g.gamePk)) firstSeenQualified.set(g.gamePk, now);
    return { g, ev, start: startFor(g, ev), evaluation, snapshot };
  });

  const saved: string[] = [];
  const blocked = new Set<string>();
  const pregame = (w: Work) => w.g.abstractCode === "P" && w.start != null && w.start > now;
  const save = async (input: LeadRecordInput) => {
    const rec = buildLeadRecord(input, Date.now());
    if (!rec) return;
    const r = await store.put(rec);
    if (r.status === "saved") saved.push(`${rec.snapshot}:${input.ids?.gamePk}:${rec.decision}`);
  };
  const existing = async (w: Work, snapshot: string) =>
    store.get(leadRecordId(MLB_L03.id, MLB_L03.version, "mlb", `mlb:gamePk:${w.g.gamePk}`, snapshot));

  for (let pass = 0; pass < 4; pass++) {
    const taken = await takenKeys(query, now);
    const rows = await rowsFor(query, work.flatMap(w => (w.ev ? [w.ev.id] : [])));
    const wanted: { key: string; kind: string; targetStart: string | null }[] = [];
    const want = (key: string, kind: string, targetStart: number | null) => {
      if (!taken.has(key) && !blocked.has(key) && !wanted.some(x => x.key === key))
        wanted.push({ key, kind, targetStart: targetStart == null ? null : new Date(targetStart).toISOString() });
    };

    for (const w of work) {
      if (!pregame(w)) { w.action = "not pregame"; continue; }
      const start = w.start!;
      const day = gameDay(w.g);
      const evRows = (w.ev && rows.get(w.ev.id)) || [];

      // NO_BET with a known previous game: saved at the morning time for the audit trail (no credits).
      if (w.evaluation.status === "NO_BET") {
        if (w.evaluation.prev && now >= morningTimes(day, start).morning && !(await existing(w, "mlb_morning")))
          await save(recordInput(w, "mlb_morning", { decision: "NO_BET", reason: w.evaluation.reason }));
        w.action = "no bet";
        continue;
      }
      if (w.evaluation.status === "WAIT") { w.action = "waiting for earlier game"; continue; }

      const snap = w.snapshot!;
      const mine = await existing(w, snap);
      if (!mine) {
        if (snap === "mlb_morning") {
          const t = morningTimes(day, start);
          const mKey = `lead:mlb:morning:${day}`, rKey = `lead:mlb:retry:${day}`;
          if (now < t.morning) { w.action = "morning not due"; continue; }
          if (!w.ev) {
            if (now >= start - 20 * MIN) await save(recordInput(w, snap, { decision: "PASS", reason: "game not listed by The Odds API" }));
            w.action = "no odds event"; continue;
          }
          const rRow = evRows.filter(r => r.planKey === rKey).pop();
          const mRow = evRows.filter(r => r.planKey === mKey).pop();
          const latest = rRow ?? mRow;
          const res = decideRow(latest);
          if (res.ok) {
            const d = res.d;
            await save(recordInput(w, snap, d.decision === "BET"
              ? { decision: "BET" } : { decision: "PASS", reason: d.reason },
            d.decision === "BET" ? { side: "under", line: d.total, price: d.price, inputs: { consensus: d.consensus } }
              : { inputs: { consensus: d.consensus } }, latest));
            w.action = "saved"; continue;
          }
          if (!taken.has(mKey)) {
            if (blocked.has(mKey) && now >= start - 20 * MIN) {
              await save(recordInput(w, snap, { decision: "PASS", reason: "no odds snapshot (credit limit)" }));
              w.action = "saved"; continue;
            }
            want(mKey, "lead_morning", start); w.action = "morning call"; continue;
          }
          if (!taken.has(rKey) && !blocked.has(rKey)) {
            if (now < t.retry) { w.action = "retry not due"; continue; }
            want(rKey, "lead_retry", start); w.action = "retry call"; continue;
          }
          await save(recordInput(w, snap, { decision: "PASS", reason: `no total posted by ${t.retryLabel}` },
            { inputs: { consensus: res.consensus ?? null } }, latest));
          w.action = "saved"; continue;
        }

        // After game 1 (doubleheader game 2 or after a resumption).
        if (!w.ev) { w.action = "no odds event"; continue; }
        const firstSeen = firstSeenQualified.get(w.g.gamePk) ?? now;
        const fresh = evRows.filter(r => r.capturedAt >= firstSeen);
        const latest = fresh[fresh.length - 1];
        const res = decideRow(latest);
        if (res.ok) {
          const d = res.d;
          await save(recordInput(w, snap, d.decision === "BET" ? { decision: "BET" } : { decision: "PASS", reason: d.reason },
            d.decision === "BET" ? { side: "under", line: d.total, price: d.price, inputs: { consensus: d.consensus } }
              : { inputs: { consensus: d.consensus } }, latest));
          w.action = "saved"; continue;
        }
        const tries = Array.from({ length: G2_MAX_ATTEMPTS }, (_, i) => `lead:mlb:g2:${w.g.gamePk}:${i + 1}`);
        const n = tries.filter(k => taken.has(k)).length;
        const nextKey = tries[n];
        const finalAt = start - 15 * MIN;
        if (n < G2_MAX_ATTEMPTS && !blocked.has(nextKey) && now >= g2AttemptDue(firstSeen, start, n + 1)) {
          want(nextKey, "lead_g2", start); w.action = `after-game-1 try ${n + 1}`; continue;
        }
        if (n >= G2_MAX_ATTEMPTS || (now >= finalAt && (n > 0 || blocked.has(nextKey)))) {
          await save(recordInput(w, snap, { decision: "PASS", reason: "no total before start" },
            { inputs: { consensus: res.consensus ?? null } }, latest));
          w.action = "saved"; continue;
        }
        w.action = "after-game-1 waiting"; continue;
      }

      // Close for a saved BET.
      if (mine.decision !== "BET") { w.action = `saved ${mine.decision}`; continue; }
      const closeStart = Date.parse(mine.startAt);
      if (!inCloseWindow(now, closeStart)) { w.action = "bet saved; close not due"; continue; }
      if (await existing(w, "mlb_close")) { w.action = "close saved"; continue; }
      const closeRow = evRows.filter(r => r.isClose).pop();
      const cKey = `lead:mlb:close:${new Date(closeStart).toISOString()}`;
      const cw = { ...w, start: closeStart };
      if (closeRow) {
        const d = mlbDecide(quotesFromOddsApi(closeRow.bookmakers, "totals", "Under"));
        await save(recordInput(cw, "mlb_close", d.decision === "BET" ? { decision: "BET" }
          : { decision: "PASS", reason: d.reason === "not enough books" ? "not enough books at close" : d.reason },
        d.decision === "BET" ? { side: "under", line: d.total, price: d.price, inputs: { consensus: d.consensus } }
          : { inputs: { consensus: d.consensus ?? null } }, closeRow));
        w.action = "close saved"; continue;
      }
      if (!taken.has(cKey) && !blocked.has(cKey)) { want(cKey, "lead_close", closeStart); w.action = "close call"; continue; }
      await save(recordInput(cw, "mlb_close", { decision: "PASS", reason: "no close snapshot" }));
      w.action = "close saved";
    }

    if (!wanted.length) break;
    const call = wanted[0];
    const result = await callOddsApi(query, { planKey: call.key, sport: "mlb", kind: call.kind, targetStart: call.targetStart, markets: ["totals"] },
      now, async cost => leadBudgetAllows(cost, await leadCreditsThisMonth(query, now), leadMonthlyCredits(),
        await usedThisMonth(query, now), monthlyCap(), reportedRemaining()));
    console.log(`[lead-tracking] ${call.key} -> ${result}`);
    if (result === "budget") blocked.add(call.key);
    if (result === "error") lastError = `odds call failed (${call.kind})`;
  }

  lastEvaluations = work.map(w => ({
    gamePk: w.g.gamePk, away: w.g.awayClub, home: w.g.homeClub, start: w.start ? new Date(w.start).toISOString() : null,
    oddsApiEventId: w.ev?.id ?? null, status: w.evaluation.status,
    reason: "reason" in w.evaluation ? w.evaluation.reason : null, snapshot: w.snapshot, action: w.action ?? null,
  }));
  return { saved, evaluations: lastEvaluations, blocked: Array.from(blocked) };
}

export function startLeadCaptureMlb() {
  if (!leadTrackingMlbEnabled()) {
    console.log("[lead-tracking] MLB capture off (set LEAD_TRACKING_MLB=true)");
    return;
  }
  (async () => {
    for (const sql of snapshotDDL) await db.query(sql);
    const run = () => leadTick().catch(() => { lastError = "tick failed"; });
    setTimeout(run, 45_000);
    setInterval(run, MIN);
    console.log("[lead-tracking] MLB capture started");
  })().catch(() => console.warn("[lead-tracking] setup failed"));
}

export function registerLeadTrackingRoutes(app: Express) {
  app.get("/api/lead-tracking/status", requireOwner, async (_req: Request, res: Response) => {
    const now = Date.now();
    const base = {
      lead: MLB_L03.id, ruleVersion: MLB_L03.version, label: "Tracking – not verified",
      enabled: leadTrackingMlbEnabled(), monthlyCredits: leadMonthlyCredits(), lastTick, lastError, evaluations: lastEvaluations,
    };
    if (!leadTrackingMlbEnabled()) return res.json(base);
    try {
      const store = new LeadRecordStore(db.query);
      const day = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
      res.json({ ...base, month: monthKey(now), creditsThisMonth: await leadCreditsThisMonth(db.query, now),
        records: await store.list(MLB_L03.id, day) });
    } catch {
      res.status(500).json({ ...base, error: "status unavailable" });
    }
  });
}
