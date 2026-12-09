/**
 * Grading, closing-line value, stop-rule status and the owner tracker summary for the two tracked
 * leads (Clubhouse IQ Lead Tracking Plan, steps T5 and T6).
 *
 * Grades are written once, after the game is final, into an insert-only table that points at the
 * original pregame record. A grade can never overwrite or change the saved bet.
 *
 * Finals: MLB Stats API (runs and innings) and the free nflverse games file (home minus away).
 * Runs only when LEAD_TRACKING_MLB or LEAD_TRACKING_NFL is "true" and DATABASE_URL is set.
 */
import type { Express, Request, Response } from "express";
import axios from "axios";
import { db } from "./db";
import { requireOwner } from "./middleware";
import {
  MLB_L03, NFL_R3, STOP_RULES, mlbGamesFromSchedule, mlbIsFinal, mlbGradeUnder, mlbClv, nflGradeSpread, nflClv,
  summarize, stopStatus, type Grade, type MlbGame, type TrackedBet,
} from "../shared/lead-rules";
import { LeadRecordStore, type LeadRecord } from "./lead-records";
import { parseCsv } from "./lead-capture-nfl";

type Query = (sql: string, args?: any[]) => Promise<{ rows: any[] }>;
type Rec = LeadRecord & { savedAt?: string };

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const MLB_API = "https://statsapi.mlb.com/api/v1";
const GAMES_CSV = "https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv";
const MINUS = "\u2212";

export const LABEL = "Tracking – not verified";
export const HOLD_TEXT = "Hold. This lead was tested as bet-and-hold, so there is no sell or switch signal.";

/** Snapshots whose BETs make up the headline record, and the secondary (untested-timing) record. */
export const HEADLINE = { [MLB_L03.id]: ["mlb_morning", "mlb_after_game1"], [NFL_R3.id]: ["nfl_close"] } as Record<string, string[]>;
export const SECONDARY = { [MLB_L03.id]: [] as string[], [NFL_R3.id]: ["nfl_early"] } as Record<string, string[]>;

export function gradingEnabled(): boolean {
  return (process.env.LEAD_TRACKING_MLB === "true" || process.env.LEAD_TRACKING_NFL === "true") && !!process.env.DATABASE_URL;
}

// ── Storage ─────────────────────────────────────────────────────────────────

export const gradesDDL = [
  `CREATE TABLE IF NOT EXISTS lead_tracking_grades (
    record_id text PRIMARY KEY REFERENCES lead_tracking_records(id),
    lead text NOT NULL, outcome text NOT NULL CHECK (outcome IN ('WIN','LOSS','PUSH','VOID')),
    units numeric NOT NULL, final jsonb NOT NULL, source text NOT NULL,
    start_at timestamptz NOT NULL, graded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (graded_at > start_at))`,
  `CREATE OR REPLACE FUNCTION lead_tracking_grades_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'lead_tracking_grades is insert-only'; END $$`,
  `DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'lead_tracking_grades_no_change') THEN
      CREATE TRIGGER lead_tracking_grades_no_change BEFORE UPDATE OR DELETE ON lead_tracking_grades
        FOR EACH ROW EXECUTE FUNCTION lead_tracking_grades_immutable();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'lead_tracking_grades_no_truncate') THEN
      CREATE TRIGGER lead_tracking_grades_no_truncate BEFORE TRUNCATE ON lead_tracking_grades
        FOR EACH STATEMENT EXECUTE FUNCTION lead_tracking_grades_immutable();
    END IF;
  END $$`,
];

export interface StoredGrade { recordId: string; outcome: Grade["outcome"]; units: number; final: any; source: string; gradedAt: string }

export class GradeStore {
  private ready: Promise<void> | null = null;
  constructor(private query: Query) {}
  private ensure() {
    if (!this.ready) {
      this.ready = (async () => {
        await new LeadRecordStore(this.query).list(MLB_L03.id); // creates lead_tracking_records first (FK)
        for (const sql of gradesDDL) await this.query(sql);
      })();
      this.ready.catch(() => { this.ready = null; });
    }
    return this.ready;
  }
  /** Save once; a second grade for the same record is ignored. */
  async put(rec: Rec, g: Grade, final: any, source: string): Promise<boolean> {
    await this.ensure();
    const r = await this.query(
      `INSERT INTO lead_tracking_grades (record_id, lead, outcome, units, final, source, start_at)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7) ON CONFLICT DO NOTHING RETURNING record_id`,
      [rec.id, rec.lead, g.outcome, g.units, JSON.stringify(final), source, rec.startAt]);
    return r.rows.length > 0;
  }
  async all(lead: string): Promise<Map<string, StoredGrade>> {
    await this.ensure();
    const { rows } = await this.query("SELECT * FROM lead_tracking_grades WHERE lead = $1", [lead]);
    return new Map(rows.map(r => [r.record_id, { recordId: r.record_id, outcome: r.outcome, units: Number(r.units),
      final: typeof r.final === "string" ? JSON.parse(r.final) : r.final, source: r.source, gradedAt: new Date(r.graded_at).toISOString() }]));
  }
}

// ── Pure grading ────────────────────────────────────────────────────────────

/** MLB postponed (D*) and cancelled (C*) status codes: the bet is void, as at the books. */
export const MLB_NOT_PLAYED = /^[DC]/;

/** Grade an MLB Under from every schedule appearance of its gamePk (a suspended game can appear twice). */
export function gradeMlb(rec: Rec, appearances: MlbGame[], now: number): { grade: Grade; final: any } | null {
  if (rec.decision !== "BET" || rec.line == null || rec.price == null) return null;
  const finals = appearances.filter(mlbIsFinal).sort((a, b) => a.date.localeCompare(b.date));
  const f = finals[finals.length - 1];
  if (f) {
    const grade = mlbGradeUnder(f, rec.line, rec.price);
    if (!grade) return null;
    return { grade, final: { awayScore: f.awayScore, homeScore: f.homeScore, innings: f.innings ?? null, date: f.date, statusCode: f.statusCode } };
  }
  const latest = [...appearances].sort((a, b) => a.date.localeCompare(b.date))[appearances.length - 1];
  if (latest && MLB_NOT_PLAYED.test(latest.statusCode) && now > Date.parse(rec.startAt) + DAY)
    return { grade: { outcome: "VOID", units: 0 }, final: { statusCode: latest.statusCode, note: "postponed or cancelled" } };
  return null;
}

export interface NflResult { gameId: string; awayScore: number; homeScore: number; result: number }

export function nflResultsFromCsv(text: string): Map<string, NflResult> {
  const out = new Map<string, NflResult>();
  for (const r of parseCsv(text)) {
    const a = r.away_score === "" ? NaN : Number(r.away_score), h = r.home_score === "" ? NaN : Number(r.home_score);
    if (r.game_id && Number.isInteger(a) && Number.isInteger(h)) out.set(r.game_id, { gameId: r.game_id, awayScore: a, homeScore: h, result: h - a });
  }
  return out;
}

export function gradeNfl(rec: Rec, res: NflResult | undefined): { grade: Grade; final: any } | null {
  if (rec.decision !== "BET" || rec.line == null || rec.price == null || !res) return null;
  if (rec.side !== "home" && rec.side !== "away") return null;
  return { grade: nflGradeSpread(rec.side, rec.line, res.result, rec.price), final: res };
}

/** Line and price at a close record: the saved bet if it was a BET, else the consensus it was read from. */
function closeLine(rec: Rec | undefined): { line: number; price: number } | null {
  if (!rec) return null;
  const c: any = (rec.inputs as any)?.consensus;
  const line = rec.line ?? (c?.ok ? c.line : null);
  const price = rec.price ?? (c?.ok ? c.price : null);
  return typeof line === "number" && typeof price === "number" ? { line, price } : null;
}

/** MLB: runs and probability points against the mlb_close record. NFL: early-read points against nfl_close. */
export function clvFor(bet: Rec, close: Rec | undefined): { clv: number; clvPp?: number } | null {
  const c = closeLine(close);
  if (!c || bet.decision !== "BET" || bet.line == null || bet.price == null) return null;
  if (bet.lead === MLB_L03.id) {
    const v = mlbClv({ total: bet.line, price: bet.price }, { total: c.line, price: c.price });
    return { clv: v.runs, clvPp: v.pp };
  }
  if (bet.side !== "home" && bet.side !== "away") return null;
  return { clv: nflClv(bet.side, bet.line, c.line) };
}

// ── Wording ─────────────────────────────────────────────────────────────────

const signed = (n: number) => (n === 0 ? "PK" : n > 0 ? `+${n}` : `${MINUS}${Math.abs(n)}`);
const price = (n: number) => (n > 0 ? `+${n}` : `${MINUS}${Math.abs(n)}`);
const nickname = (team: string) => team.trim().split(/\s+/).pop() ?? team;
export function etTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" })
    .replace(/\s?AM$/, " am").replace(/\s?PM$/, " pm") + " ET";
}
/** Reasons are saved in sentence case already; only the minus sign is made typographic. */
const sentence = (s: string) => s.replace(/(^|\s)-(\d)/g, `$1${MINUS}$2`);

/** The plain-language line shown for one saved record. */
export function wording(rec: Rec): string {
  const saved = rec.savedAt ?? rec.capturedAt;
  if (rec.lead === MLB_L03.id) {
    const tag = rec.snapshot === "mlb_close" ? "CLOSE RECORD" : null;
    if (rec.decision === "BET") {
      if (tag) return `${tag}: Under ${rec.line} at ${price(rec.price!)}.`;
      return `BET: Under ${rec.line} at ${price(rec.price!)}. Take ${price(MLB_L03.priceCap)} or better. Saved ${etTime(saved)}.`;
    }
    const reason = rec.reason ?? "";
    if (rec.decision === "PASS") return `${tag ?? "PASS"}: ${tag ? "pass, " : ""}${sentence(reason)}.`;
    return `NO BET: ${sentence(reason)}.`;
  }
  const early = rec.snapshot === "nfl_early";
  if (rec.decision === "BET") {
    const team = rec.side === "home" ? rec.homeTeam : rec.awayTeam;
    const handicap = rec.side === "home" ? -rec.line! : rec.line!;
    return `BET (${early ? "early read, untested timing" : "close, as tested"}): ${nickname(team)} ${signed(handicap)} at ${price(rec.price!)}.`;
  }
  const gap = /gap (-?[\d.]+) under 2/.exec(rec.reason ?? "");
  const head = early ? "EARLY READ" : "CLOSE RECORD";
  if (rec.decision === "NO_BET" && gap) return `${head}: no bet. The gap is ${Math.abs(Number(gap[1])).toFixed(1)} points, under 2.`;
  return `${head}: ${rec.decision === "PASS" ? "pass" : "no bet"}, ${sentence(rec.reason ?? "")}.`;
}

// ── Summary for the owner card ──────────────────────────────────────────────

export const BACKTEST = {
  [MLB_L03.id]: {
    title: "Backtest, not saved before the game",
    rows: [
      { period: "2018, 2020–26", line: "Close, actual prices", record: "496-380-31", winRate: "56.6%", roi: "+8.3%" },
      { period: "Same, price −120 or better", line: "Close, actual prices", record: "473-361-30", winRate: "56.7%", roi: "+8.7%" },
      { period: "2025–26 (hold-out)", line: "Close, actual prices", record: "138-108-4", winRate: "56.1%", roi: "+7.6%" },
      { period: "2012–17 (never used to choose the rule)", line: "Opening total at −110", record: "463-381-36", winRate: "54.9%", roi: "+4.7%" },
      { period: "2012–17 (never used to choose the rule)", line: "Close", record: "450-389-41", winRate: "53.6%", roi: "+2.4%" },
    ],
    cautions: [
      "2016 and 2017 lost at both the open and the close.",
      "The 10:00 am ET bet time was never backtested. Only the opening and closing totals were.",
      "The −120 cap was chosen from closing prices in the same data, so its benefit is unproven.",
      "The backtest counted rain-shortened games as complete, while sportsbooks void them.",
    ],
  },
  [NFL_R3.id]: {
    title: "Backtest, not saved before the game",
    rows: [
      { period: "2007–23", line: "Close, actual prices", record: "416-343-15", winRate: "54.8%", roi: "+6.5%" },
      { period: "2024–25 (hold-out)", line: "Close, actual prices", record: "55-42-1", winRate: "56.7%", roi: "+8.2%" },
      { period: "2026", line: "Close, actual prices", record: "23-26-4", winRate: "46.9%", roi: "−10.7%" },
    ],
    cautions: [
      "The 2026 result changes with the win-totals source, which is why the source is frozen.",
      "Most of the backtest return came from underdogs; favorites lost money.",
      "The result does not survive correction for the roughly 170 variants tested.",
      "7 of 20 seasons lost. Single seasons ranged from about −19% to +42%.",
    ],
  },
} as const;

export const COMMON_CAUTIONS = [
  "Neither lead is a proven edge. Both backtests won 55% to 57%, not the 70% to 80% goal.",
  "A realistic forward return, if the lead is real, is +3% to +5%. Zero or a loss is just as consistent with the evidence.",
  "Not a Best Bet. Moving it toward Best Bets or real stakes needs a new written plan and your approval.",
];

/** Which seasons are over for the stop rule's season-end checks. */
export function completedSeasons(lead: string, now: number): number[] {
  const y = new Date(now).getUTCFullYear();
  const cutoff = (s: number) => Date.parse(lead === MLB_L03.id ? `${s}-10-01T12:00:00Z` : `${s}-11-01T12:00:00Z`);
  return [y - 3, y - 2, y - 1, y].filter(s => s >= 2027 && now > cutoff(s));
}

const seasonOf = (r: Rec) => (r.lead === NFL_R3.id && typeof (r.inputs as any)?.season === "number"
  ? (r.inputs as any).season : Number(r.gameDay.slice(0, 4)));
const round = (n: number | null, d = 3) => (n == null ? null : Math.round(n * 10 ** d) / 10 ** d);

export function leadSummary(lead: string, records: Rec[], grades: Map<string, StoredGrade>, now: number, today: string) {
  const SNAP_ORDER = ["mlb_morning", "mlb_after_game1", "mlb_close", "nfl_early", "nfl_close"];
  const byStart = [...records].sort((a, b) => a.startAt.localeCompare(b.startAt) || a.eventKey.localeCompare(b.eventKey)
    || SNAP_ORDER.indexOf(a.snapshot) - SNAP_ORDER.indexOf(b.snapshot));
  const closeOf = (r: Rec) => records.find(x => x.eventKey === r.eventKey && x.snapshot === (lead === MLB_L03.id ? "mlb_close" : "nfl_close"));
  const bets = (snaps: string[]) => byStart.filter(r => snaps.includes(r.snapshot) && r.decision === "BET");
  const headline = bets(HEADLINE[lead]);
  const secondary = bets(SECONDARY[lead]);
  const gradeOf = (r: Rec): Grade | null => { const g = grades.get(r.id); return g ? { outcome: g.outcome, units: g.units } : null; };

  // CLV: MLB tracked bets against their close; NFL early reads against the close.
  const clvBets = lead === MLB_L03.id ? headline : secondary;
  const clvs = clvBets.map(r => ({ r, v: clvFor(r, closeOf(r)) }));
  const withClv = clvs.filter(x => x.v);
  const avgClv = withClv.length ? withClv.reduce((s, x) => s + x.v!.clv, 0) / withClv.length : null;
  const avgPp = lead === MLB_L03.id && withClv.length ? withClv.reduce((s, x) => s + (x.v!.clvPp ?? 0), 0) / withClv.length : null;

  // Stop-rule input in time order: headline bets carry grades; for NFL, early reads carry the CLV.
  const tracked: Array<TrackedBet & { at: string }> = lead === MLB_L03.id
    ? headline.map(r => { const v = clvFor(r, closeOf(r)); return { at: r.startAt, season: seasonOf(r), grade: gradeOf(r), clv: v?.clv ?? null, clvPp: v?.clvPp ?? null }; })
    : [...headline.map(r => ({ at: r.startAt, season: seasonOf(r), grade: gradeOf(r), clv: null })),
      ...secondary.map(r => ({ at: r.startAt + "~", season: seasonOf(r), grade: null, clv: clvFor(r, closeOf(r))?.clv ?? null }))]
      .sort((a, b) => a.at.localeCompare(b.at));
  const stop = stopStatus(lead, tracked, completedSeasons(lead, now));
  const rule = STOP_RULES[lead as keyof typeof STOP_RULES];

  const rec = summarize(headline.map(gradeOf).filter((g): g is Grade => !!g));
  const sec = summarize(secondary.map(gradeOf).filter((g): g is Grade => !!g));
  const todays = byStart.filter(r => r.gameDay === today).map(r => ({
    id: r.id, snapshot: r.snapshot, decision: r.decision, awayTeam: r.awayTeam, homeTeam: r.homeTeam,
    startAt: r.startAt, savedAt: r.savedAt ?? r.capturedAt, line: r.line, price: r.price, side: r.side,
    wording: wording(r), hold: r.decision === "BET" && r.snapshot !== "mlb_close" ? HOLD_TEXT : null,
    grade: grades.get(r.id) ?? null,
  }));
  const clvBetsWithValue = withClv.length;
  return {
    lead, label: LABEL, sport: lead === MLB_L03.id ? "mlb" : "nfl",
    name: lead === MLB_L03.id ? "MLB low-scoring series Under" : "NFL early-season win totals vs the spread",
    today: todays,
    record: { ...rec, roi: round(rec.roi, 4), winPct: round(rec.winPct, 4), pending: headline.filter(r => !grades.has(r.id)).length,
      basis: lead === MLB_L03.id ? "Saved morning (or after game 1) line" : "Close, as tested" },
    secondaryRecord: lead === NFL_R3.id ? { ...sec, roi: round(sec.roi, 4), winPct: round(sec.winPct, 4), basis: "Early read, untested timing" } : null,
    clv: { average: round(avgClv), averagePp: round(avgPp, 2), bets: clvBetsWithValue,
      unit: lead === MLB_L03.id ? "runs" : "points", benchmark: lead === MLB_L03.id ? "Backtest open-to-close: +0.11 runs. No benchmark for a 10:00 am bet." : null },
    checkpoint: { decided: stop.decided, at: rule.roiCheckAt, remaining: stop.betsToNextCheck, clvWindow: rule.clvWindow },
    stop: { pause: stop.pause, reasons: stop.reasons, checks: stop.checks },
    backtest: BACKTEST[lead as keyof typeof BACKTEST],
    cautions: COMMON_CAUTIONS,
  };
}

// ── Runtime ─────────────────────────────────────────────────────────────────

export interface GradeFetchers {
  mlb: (gamePks: number[]) => Promise<MlbGame[]>;
  nfl: () => Promise<Map<string, NflResult>>;
}
let nflCache: { ts: number; data: Map<string, NflResult> } | null = null;
const defaultFetchers: GradeFetchers = {
  async mlb(pks) {
    if (!pks.length) return [];
    const { data } = await axios.get(`${MLB_API}/schedule`, { params: { sportId: 1, gamePks: pks.join(","), hydrate: "linescore" }, timeout: 15000 });
    return mlbGamesFromSchedule(data);
  },
  async nfl() {
    if (nflCache && Date.now() - nflCache.ts < 2 * HOUR) return nflCache.data;
    const { data } = await axios.get(GAMES_CSV, { timeout: 20000, responseType: "text" });
    nflCache = { ts: Date.now(), data: nflResultsFromCsv(String(data)) };
    return nflCache.data;
  },
};

let lastRun: string | null = null;
let lastError: string | null = null;

/** Grade every BET (headline and secondary) whose game started at least 3 hours ago and has no grade yet. */
export async function gradeTick(query: Query = db.query, now = Date.now(), fetchers: GradeFetchers = defaultFetchers) {
  lastRun = new Date(now).toISOString();
  const records = new LeadRecordStore(query);
  const store = new GradeStore(query);
  const graded: string[] = [];
  for (const lead of [MLB_L03.id, NFL_R3.id]) {
    const all = await records.list(lead);
    const done = await store.all(lead);
    const due = all.filter(r => r.decision === "BET" && [...HEADLINE[lead], ...SECONDARY[lead]].includes(r.snapshot)
      && !done.has(r.id) && Date.parse(r.startAt) < now - 3 * HOUR && Date.parse(r.startAt) > now - 30 * DAY);
    if (!due.length) continue;
    try {
      if (lead === MLB_L03.id) {
        const pks = Array.from(new Set(due.map(r => Number(r.ids.gamePk)).filter(Number.isInteger)));
        const games = await fetchers.mlb(pks);
        for (const r of due) {
          const g = gradeMlb(r, games.filter(x => x.gamePk === Number(r.ids.gamePk)), now);
          if (g && await store.put(r, g.grade, g.final, "MLB Stats API")) graded.push(`${r.snapshot}:${r.eventKey}:${g.grade.outcome}`);
        }
      } else {
        const results = await fetchers.nfl();
        for (const r of due) {
          const g = gradeNfl(r, results.get(String(r.ids.gameId)));
          if (g && await store.put(r, g.grade, g.final, "nflverse games.csv")) graded.push(`${r.snapshot}:${r.eventKey}:${g.grade.outcome}`);
        }
      }
    } catch {
      lastError = `finals unavailable for ${lead}`;
    }
  }
  return { graded };
}

export async function trackerSummary(query: Query, now = Date.now()) {
  const records = new LeadRecordStore(query);
  const store = new GradeStore(query);
  const today = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const leads = [];
  for (const lead of [MLB_L03.id, NFL_R3.id]) leads.push(leadSummary(lead, await records.list(lead), await store.all(lead), now, today));
  return { label: LABEL, today, leads };
}

export function startLeadGrading() {
  if (!gradingEnabled()) return;
  const run = () => gradeTick().catch(() => { lastError = "grading failed"; });
  setTimeout(run, 90_000);
  setInterval(run, 15 * MIN);
  console.log("[lead-tracking] grading started");
}

export function registerLeadGradingRoutes(app: Express) {
  app.get("/api/lead-tracking/summary", requireOwner, async (_req: Request, res: Response) => {
    const now = Date.now();
    const empty = { label: LABEL, enabled: gradingEnabled(), lastRun, lastError,
      mlbEnabled: process.env.LEAD_TRACKING_MLB === "true", nflEnabled: process.env.LEAD_TRACKING_NFL === "true" };
    if (!process.env.DATABASE_URL) {
      const today = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
      return res.json({ ...empty, today, leads: [MLB_L03.id, NFL_R3.id].map(l => leadSummary(l, [], new Map(), now, today)) });
    }
    try {
      res.json({ ...empty, ...(await trackerSummary(db.query, now)) });
    } catch {
      res.status(500).json({ ...empty, error: "summary unavailable" });
    }
  });
}
