/**
 * Insert-only pregame records for the two tracked leads (Clubhouse IQ Lead Tracking Plan, step T2).
 *
 * Leads: MLB, NFL and the NHL opening-line move model (moneyline, no line).
 * Each record is one lead's reading of one game at one snapshot time, saved before the game starts
 * under a permanent ID. Records are never updated or deleted, and the database rejects both.
 * Grades are stored separately in a later step, so a result can never overwrite the original.
 *
 * Nothing calls this yet; capture is wired in steps T3 (MLB) and T4 (NFL).
 */
import { createHash } from "node:crypto";
import { MLB_L03, NFL_R3, americanOrNull } from "../shared/lead-rules";
import { NHL_F5 } from "../shared/nhl-rule";

type Query = (sql: string, params?: any[]) => Promise<{ rows: any[] }>;

export const LEADS = Object.freeze({
  [MLB_L03.id]: { version: MLB_L03.version, sport: "mlb", market: "total", snapshots: ["mlb_morning", "mlb_after_game1", "mlb_close"] },
  [NFL_R3.id]: { version: NFL_R3.version, sport: "nfl", market: "spread", snapshots: ["nfl_early", "nfl_close"] },
  [NHL_F5.id]: { version: NHL_F5.version, sport: "nhl", market: "moneyline", snapshots: ["nhl_t24"] },
} as const);
export type LeadId = keyof typeof LEADS;
export const DECISIONS = Object.freeze(["BET", "PASS", "NO_BET"] as const);
export type Decision = (typeof DECISIONS)[number];

export const TICKET_SPLIT_REASON = "no permitted source";
const MAX_INPUTS_BYTES = 20_000;

/**
 * Permanent ID: one per lead, rule version, game and snapshot. The side is left out on purpose,
 * so one snapshot can never hold two different sides for the same game.
 */
export function leadRecordId(lead: string, ruleVersion: number, sport: string, eventKey: string, snapshot: string): string {
  return "lead_" + createHash("sha256").update(JSON.stringify([lead, ruleVersion, sport, eventKey, snapshot])).digest("hex");
}

export interface BookLine { book: string; line: number | null; price: number | null }

export interface LeadRecordInput {
  lead: string;
  ruleVersion: number;
  /** Canonical game key, e.g. "mlb:gamePk:824862" or "nfl:2027_01_SF_LA". */
  eventKey: string;
  /** Other identifiers for the same game (Odds API event id, MLB gamePk, nflverse game_id). */
  ids?: Record<string, string | number | null>;
  awayTeam: string;
  homeTeam: string;
  startAt: string;
  snapshot: string;
  decision: Decision;
  /** Required for PASS and NO_BET, e.g. "Under price -123 is worse than -120". */
  reason?: string | null;
  /** "under" for MLB; "home" | "away" for NFL and NHL. Null when no side applies (e.g. not enough books). */
  side?: string | null;
  /** The chosen line: MLB total, NFL home spread (points home is favoured by). */
  line?: number | null;
  price?: number | null;
  /** Every book's quote in the snapshot, including non-retail books such as Pinnacle and Circa. */
  books?: BookLine[];
  /** When the price snapshot was taken (Odds API capture time), if different from now. */
  quotedAt?: string | null;
  /** What triggered the rule: previous game and score (MLB), win totals, ratings and gap (NFL). */
  inputs?: Record<string, unknown>;
  source?: string;
}

export interface LeadRecord {
  id: string; lead: string; ruleVersion: number; label: "Tracking – not verified";
  sport: string; market: string; eventKey: string; ids: Record<string, string | number | null>;
  awayTeam: string; homeTeam: string; startAt: string; gameDay: string;
  snapshot: string; decision: Decision; reason: string | null;
  side: string | null; line: number | null; price: number | null; books: BookLine[];
  ticketSplit: null; ticketSplitReason: typeof TICKET_SPLIT_REASON;
  quotedAt: string | null; capturedAt: string; inputs: Record<string, unknown>; source: string | null;
}

const finiteOrNull = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : null);
const text = (s: unknown, max = 200) => (typeof s === "string" && s.trim() && s.length <= max ? s.trim() : null);

export class LeadRecordError extends Error {}

/**
 * Validate and normalise a record. Throws LeadRecordError on bad input, and returns null when the game
 * has already started (a late reading is never saved as pregame). Missing prices stay null.
 */
export function buildLeadRecord(x: LeadRecordInput, now: number = Date.now()): LeadRecord | null {
  const spec = (LEADS as Record<string, { version: number; sport: string; market: string; snapshots: readonly string[] }>)[x.lead];
  if (!spec) throw new LeadRecordError("unknown lead");
  if (x.ruleVersion !== spec.version) throw new LeadRecordError(`rule version ${x.ruleVersion} is not the frozen version ${spec.version}`);
  if (!spec.snapshots.includes(x.snapshot)) throw new LeadRecordError(`snapshot ${x.snapshot} not allowed for ${x.lead}`);
  if (!(DECISIONS as readonly string[]).includes(x.decision)) throw new LeadRecordError("decision must be BET, PASS or NO_BET");
  const eventKey = text(x.eventKey);
  const awayTeam = text(x.awayTeam, 80), homeTeam = text(x.homeTeam, 80);
  if (!eventKey || !awayTeam || !homeTeam) throw new LeadRecordError("event key and both teams are required");
  const start = Date.parse(x.startAt);
  if (!Number.isFinite(start)) throw new LeadRecordError("start time is required");
  if (start <= now) return null;

  const line = finiteOrNull(x.line);
  const price = x.price == null ? null : americanOrNull(x.price);
  if (x.price != null && price === null) throw new LeadRecordError("price must be a valid American price or null");
  const side = text(x.side, 10);
  const reason = text(x.reason, 300);
  if (x.decision === "BET") {
    // A moneyline has no line; every other market needs one.
    if ((spec.market !== "moneyline" && line === null) || price === null || !side) throw new LeadRecordError("a BET needs a line, a price and a side");
    const okSide = spec.sport === "mlb" ? side === "under" : side === "home" || side === "away";
    if (!okSide) throw new LeadRecordError(`side ${side} is not valid for ${x.lead}`);
  } else if (!reason) {
    throw new LeadRecordError("a PASS or NO_BET needs a reason");
  }

  const books: BookLine[] = (Array.isArray(x.books) ? x.books : []).flatMap(b => {
    const book = text(b?.book, 40);
    return book ? [{ book, line: finiteOrNull(b.line), price: b.price == null ? null : americanOrNull(b.price) }] : [];
  });
  const inputs = x.inputs && typeof x.inputs === "object" && !Array.isArray(x.inputs) ? x.inputs : {};
  if (JSON.stringify(inputs).length > MAX_INPUTS_BYTES) throw new LeadRecordError("inputs too large");
  const ids: Record<string, string | number | null> = {};
  for (const [k, v] of Object.entries(x.ids ?? {})) if (typeof v === "string" || typeof v === "number" || v === null) ids[k] = v;
  const quoted = x.quotedAt ? Date.parse(x.quotedAt) : NaN;
  if (Number.isFinite(quoted) && quoted >= start) throw new LeadRecordError("quote was taken after the start");

  return {
    id: leadRecordId(x.lead, x.ruleVersion, spec.sport, eventKey, x.snapshot),
    lead: x.lead, ruleVersion: x.ruleVersion, label: "Tracking – not verified",
    sport: spec.sport, market: spec.market, eventKey, ids, awayTeam, homeTeam,
    startAt: new Date(start).toISOString(),
    gameDay: new Date(start).toLocaleDateString("en-CA", { timeZone: "America/Chicago" }),
    snapshot: x.snapshot, decision: x.decision, reason,
    side, line, price, books,
    ticketSplit: null, ticketSplitReason: TICKET_SPLIT_REASON,
    quotedAt: Number.isFinite(quoted) ? new Date(quoted).toISOString() : null,
    capturedAt: new Date(now).toISOString(), inputs, source: text(x.source, 120),
  };
}

export const leadRecordsDDL = [
  `CREATE TABLE IF NOT EXISTS lead_tracking_records (
    id text PRIMARY KEY CHECK (id ~ '^lead_[a-f0-9]{64}$'),
    lead text NOT NULL, rule_version int NOT NULL, sport text NOT NULL, event_key text NOT NULL,
    snapshot text NOT NULL, decision text NOT NULL CHECK (decision IN ('BET','PASS','NO_BET')),
    game_day date NOT NULL, start_at timestamptz NOT NULL,
    captured_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    record jsonb NOT NULL,
    UNIQUE (lead, rule_version, event_key, snapshot),
    CHECK (captured_at < start_at))`,
  `CREATE INDEX IF NOT EXISTS lead_tracking_records_lead_day ON lead_tracking_records(lead, game_day)`,
  `CREATE OR REPLACE FUNCTION lead_tracking_records_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'lead_tracking_records is insert-only'; END $$`,
  `DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'lead_tracking_records_no_change') THEN
      CREATE TRIGGER lead_tracking_records_no_change BEFORE UPDATE OR DELETE ON lead_tracking_records
        FOR EACH ROW EXECUTE FUNCTION lead_tracking_records_immutable();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'lead_tracking_records_no_truncate') THEN
      CREATE TRIGGER lead_tracking_records_no_truncate BEFORE TRUNCATE ON lead_tracking_records
        FOR EACH STATEMENT EXECUTE FUNCTION lead_tracking_records_immutable();
    END IF;
  END $$`,
];

export type PutResult =
  | { status: "saved"; record: LeadRecord }
  | { status: "exists"; record: LeadRecord }
  | { status: "too_late" };

/** Postgres-backed, insert-only store. Creates its table on first use. */
export class LeadRecordStore {
  private ready: Promise<void> | null = null;
  constructor(private query: Query) {}

  private ensure() {
    if (!this.ready) {
      this.ready = (async () => { for (const sql of leadRecordsDDL) await this.query(sql); })();
      this.ready.catch(() => { this.ready = null; });
    }
    return this.ready;
  }

  /**
   * Save once. The insert only happens while the database clock is before the scheduled start;
   * an existing ID returns the original untouched.
   */
  async put(rec: LeadRecord): Promise<PutResult> {
    await this.ensure();
    if (Date.parse(rec.startAt) <= Date.now()) return { status: "too_late" };
    const r = await this.query(
      `INSERT INTO lead_tracking_records (id, lead, rule_version, sport, event_key, snapshot, decision, game_day, start_at, record)
       SELECT $1, $2, $3, $4, $5, $6, $7, $8::date, $9::timestamptz, $10::jsonb
       WHERE clock_timestamp() < $9::timestamptz
       ON CONFLICT DO NOTHING RETURNING id`,
      [rec.id, rec.lead, rec.ruleVersion, rec.sport, rec.eventKey, rec.snapshot, rec.decision, rec.gameDay, rec.startAt, JSON.stringify(rec)]);
    if (r.rows.length) return { status: "saved", record: rec };
    const existing = await this.get(rec.id);
    return existing ? { status: "exists", record: existing } : { status: "too_late" };
  }

  async get(id: string): Promise<LeadRecord | null> {
    if (!/^lead_[a-f0-9]{64}$/.test(id)) return null;
    await this.ensure();
    const r = await this.query("SELECT record, captured_at FROM lead_tracking_records WHERE id = $1", [id]);
    return r.rows[0] ? withDbTime(r.rows[0]) : null;
  }

  /** Records for one lead, optionally limited to a Central-time game day, oldest start first. */
  async list(lead: string, day?: string): Promise<LeadRecord[]> {
    if (!(lead in LEADS)) return [];
    if (day !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(day)) return [];
    await this.ensure();
    const r = await this.query(
      `SELECT record, captured_at FROM lead_tracking_records WHERE lead = $1 AND ($2::date IS NULL OR game_day = $2::date)
       ORDER BY start_at, event_key, snapshot`, [lead, day ?? null]);
    return r.rows.map(withDbTime);
  }
}

/** The database clock is the authority on when a record was saved. */
function withDbTime(row: any): LeadRecord & { savedAt: string } {
  return { ...row.record, savedAt: new Date(row.captured_at).toISOString() };
}
