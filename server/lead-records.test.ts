import test from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { MLB_L03, NFL_R3 } from "../shared/lead-rules";
import { buildLeadRecord, leadRecordId, LeadRecordError, LeadRecordStore, TICKET_SPLIT_REASON, type LeadRecordInput } from "./lead-records";

const inHour = () => new Date(Date.now() + 3600_000).toISOString();
const mlb = (over: Partial<LeadRecordInput> = {}): LeadRecordInput => ({
  lead: MLB_L03.id, ruleVersion: MLB_L03.version, eventKey: "mlb:gamePk:900001", ids: { gamePk: 900001, oddsApi: "abc" },
  awayTeam: "Minnesota Twins", homeTeam: "Baltimore Orioles", startAt: inHour(), snapshot: "mlb_morning",
  decision: "BET", side: "under", line: 7.5, price: -105,
  books: [{ book: "draftkings", line: 7.5, price: -105 }, { book: "pinnacle", line: 7.5, price: -102 }, { book: "fanduel", line: 7.5, price: null }],
  inputs: { prev: { gamePk: 900000, awayScore: 1, homeScore: 2, dayGap: 2 } }, source: "The Odds API", ...over,
});

// ── Building records (no database) ─────────────────────────────────────────

test("a record carries the label, permanent ID, and a blank ticket split with its reason", () => {
  const r = buildLeadRecord(mlb())!;
  assert.match(r.id, /^lead_[a-f0-9]{64}$/);
  assert.equal(r.id, leadRecordId(MLB_L03.id, 1, "mlb", "mlb:gamePk:900001", "mlb_morning"));
  assert.equal(r.label, "Tracking – not verified");
  assert.equal(r.ticketSplit, null);
  assert.equal(r.ticketSplitReason, TICKET_SPLIT_REASON);
  assert.equal(r.market, "total");
  assert.deepEqual(r.books[2], { book: "fanduel", line: 7.5, price: null }, "a missing book price stays null");
});

test("the ID depends on game and snapshot, not on the decision, side, line or price", () => {
  const a = buildLeadRecord(mlb())!;
  assert.equal(buildLeadRecord(mlb({ decision: "PASS", reason: "Under price -123 is worse than -120", price: -123 }))!.id, a.id);
  assert.notEqual(buildLeadRecord(mlb({ snapshot: "mlb_close" }))!.id, a.id);
  assert.notEqual(buildLeadRecord(mlb({ eventKey: "mlb:gamePk:900002" }))!.id, a.id);
});

test("a game that has started is never saved as pregame", () => {
  assert.equal(buildLeadRecord(mlb({ startAt: new Date(Date.now() - 1000).toISOString() })), null);
  const start = Date.now() + 60_000;
  assert.equal(buildLeadRecord(mlb({ startAt: new Date(start).toISOString() }), start), null, "exact start boundary");
  assert.throws(() => buildLeadRecord(mlb({ quotedAt: new Date(Date.now() + 7200_000).toISOString() })), LeadRecordError);
});

test("a BET must have a real line, price and side; prices are never defaulted", () => {
  assert.throws(() => buildLeadRecord(mlb({ price: null })), /needs a line, a price and a side/);
  assert.throws(() => buildLeadRecord(mlb({ price: -99 })), /valid American price/);
  assert.throws(() => buildLeadRecord(mlb({ side: "over" })), /not valid/);
  const pass = buildLeadRecord(mlb({ decision: "PASS", reason: "not enough books", side: null, line: null, price: null }))!;
  assert.equal(pass.price, null);
  assert.throws(() => buildLeadRecord(mlb({ decision: "PASS", reason: "" })), /needs a reason/);
});

test("only the frozen rule version and the lead's own snapshots are accepted", () => {
  assert.throws(() => buildLeadRecord(mlb({ ruleVersion: 2 })), /frozen version/);
  assert.throws(() => buildLeadRecord(mlb({ snapshot: "nfl_close" })), /not allowed/);
  assert.throws(() => buildLeadRecord(mlb({ lead: "made_up" })), /unknown lead/);
  const nfl = buildLeadRecord({ ...mlb(), lead: NFL_R3.id, ruleVersion: NFL_R3.version, eventKey: "nfl:2027_01_SF_LA",
    snapshot: "nfl_close", side: "home", line: 3.5, price: -115, inputs: { awayWinTotal: 9.5, homeWinTotal: 11.5, gap: 2.41 } })!;
  assert.equal(nfl.market, "spread");
  assert.throws(() => buildLeadRecord({ ...mlb(), lead: NFL_R3.id, ruleVersion: 1, snapshot: "nfl_close", side: "under" }), /not valid/);
});

// ── Postgres (runs when TEST_DATABASE_URL is set) ───────────────────────────

const url = process.env.TEST_DATABASE_URL;
test("Postgres: insert-only, before start, first record wins", { skip: !url && "set TEST_DATABASE_URL to run" }, async () => {
  const pool = new Pool({ connectionString: url });
  const q = (sql: string, p?: any[]) => pool.query(sql, p);
  try {
    await q("DROP TABLE IF EXISTS lead_tracking_records");
    const store = new LeadRecordStore(q);
    const first = buildLeadRecord(mlb())!;
    assert.equal((await store.put(first)).status, "saved");

    // A second reading of the same game and snapshot cannot replace the first.
    const second = buildLeadRecord(mlb({ decision: "PASS", reason: "changed my mind", price: -130 }))!;
    const again = await store.put(second);
    assert.equal(again.status, "exists");
    assert.equal(again.status === "exists" && again.record.price, -105);
    assert.equal(again.status === "exists" && again.record.decision, "BET");

    // UPDATE, DELETE and TRUNCATE are refused by the database itself.
    await assert.rejects(q("UPDATE lead_tracking_records SET decision = 'PASS'"), /insert-only/);
    await assert.rejects(q("DELETE FROM lead_tracking_records"), /insert-only/);
    await assert.rejects(q("TRUNCATE lead_tracking_records"), /insert-only/);

    // The database refuses a row saved at or after the start, even if the app clock is wrong.
    await assert.rejects(q(`INSERT INTO lead_tracking_records (id, lead, rule_version, sport, event_key, snapshot, decision, game_day, start_at, record)
      VALUES ($1, 'x', 1, 'mlb', 'k', 's', 'BET', '2026-01-01', now() - interval '1 minute', '{}')`, ["lead_" + "a".repeat(64)]), /check/i);

    // A start a moment away is refused once the database clock passes it.
    const soon = buildLeadRecord(mlb({ eventKey: "mlb:gamePk:900003", startAt: new Date(Date.now() + 1200).toISOString() }))!;
    await new Promise(r => setTimeout(r, 1500));
    assert.equal((await store.put(soon)).status, "too_late");
    assert.equal(await store.get(soon.id), null);

    const got = await store.get(first.id) as any;
    assert.equal(got.price, -105);
    assert.ok(Date.parse(got.savedAt) < Date.parse(got.startAt), "database save time is before start");
    assert.equal((await store.list(MLB_L03.id, first.gameDay)).length, 1);
    assert.equal((await store.list(NFL_R3.id)).length, 0);
    assert.equal(await store.get("bp_bad"), null);

    // Re-running the table setup on a later boot is harmless.
    const again2 = new LeadRecordStore(q);
    assert.equal((await again2.list(MLB_L03.id)).length, 1);
  } finally {
    await pool.query("DROP TABLE IF EXISTS lead_tracking_records").catch(() => {});
    await pool.end();
  }
});
