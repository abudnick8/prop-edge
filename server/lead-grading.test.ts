import test from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { MLB_L03, NFL_R3, type MlbGame } from "../shared/lead-rules";
import { buildLeadRecord, type LeadRecordInput, type LeadRecord } from "./lead-records";
import {
  gradeMlb, gradeNfl, nflResultsFromCsv, clvFor, wording, leadSummary, completedSeasons, gradeTick, trackerSummary,
  GradeStore, HOLD_TEXT, LABEL, BACKTEST, type StoredGrade,
} from "./lead-grading";

const HOUR = 3600_000;
const future = () => new Date(Date.now() + HOUR).toISOString();
type Rec = LeadRecord & { savedAt?: string };

/** Build through the real validator, then move the start where the test needs it. */
function rec(x: Partial<LeadRecordInput>, startAt?: string, savedAt?: string): Rec {
  const r = buildLeadRecord({
    lead: MLB_L03.id, ruleVersion: 1, eventKey: "mlb:gamePk:900001", ids: { gamePk: 900001 },
    awayTeam: "Minnesota Twins", homeTeam: "Baltimore Orioles", startAt: future(), snapshot: "mlb_morning",
    decision: "BET", side: "under", line: 8.5, price: -112, source: "test", ...x,
  })!;
  const start = startAt ?? r.startAt;
  return { ...r, startAt: start, gameDay: new Date(start).toLocaleDateString("en-CA", { timeZone: "America/Chicago" }), savedAt };
}
const nfl = (x: Partial<LeadRecordInput>, startAt?: string) => rec({
  lead: NFL_R3.id, eventKey: "nfl:2026_01_NYJ_CHI", ids: { gameId: "2026_01_NYJ_CHI" }, awayTeam: "New York Jets",
  homeTeam: "Chicago Bears", snapshot: "nfl_close", side: "home", line: 3.5, price: -110, inputs: { season: 2026, week: 1 }, ...x,
}, startAt);
const game = (over: Partial<MlbGame>): MlbGame => ({
  gamePk: 900001, date: "2027-04-10", gameDate: "2027-04-10T17:05:00Z", gameType: "R", statusCode: "F",
  awayId: 1, homeId: 2, venueId: 3, awayScore: 3, homeScore: 2, innings: 9, ...over,
});

// ── MLB grading ─────────────────────────────────────────────────────────────

test("MLB Under: win, loss and push against the saved total and price", () => {
  const r = rec({});
  assert.deepEqual(gradeMlb(r, [game({})], Date.now())!.grade, { outcome: "WIN", units: 0.8929 });
  assert.deepEqual(gradeMlb(r, [game({ awayScore: 6, homeScore: 3 })], Date.now())!.grade, { outcome: "LOSS", units: -1 });
  const push = rec({ line: 8 });
  assert.equal(gradeMlb(push, [game({ awayScore: 5, homeScore: 3 })], Date.now())!.grade.outcome, "PUSH");
});

test("MLB: a game under 9 innings is void, a postponed game is void after a day, an unfinished game waits", () => {
  const r = rec({});
  assert.equal(gradeMlb(r, [game({ innings: 6 })], Date.now())!.grade.outcome, "VOID");
  const ppd = [game({ statusCode: "DR", awayScore: null, homeScore: null })];
  assert.equal(gradeMlb(r, ppd, Date.parse(r.startAt) + HOUR), null, "too soon to call it void");
  assert.deepEqual(gradeMlb(r, ppd, Date.parse(r.startAt) + 25 * HOUR)!.grade, { outcome: "VOID", units: 0 });
  assert.equal(gradeMlb(r, [game({ statusCode: "I", innings: 5 })], Date.now()), null, "in progress");
  // A suspended game that finished on a later date is graded from the completed appearance.
  const resumed = [game({ statusCode: "T", awayScore: 1, homeScore: 1, innings: 5 }), game({ date: "2027-04-11", awayScore: 6, homeScore: 4, innings: 9 })];
  assert.equal(gradeMlb(r, resumed, Date.now())!.grade.outcome, "LOSS");
  assert.equal(gradeMlb(rec({ decision: "PASS", reason: "not enough books", side: null, line: null, price: null }), [game({})], Date.now()), null);
});

// ── NFL grading ─────────────────────────────────────────────────────────────

test("NFL spread: spec cases from the 2026 frozen bets, plus a push and an away bet", () => {
  const csv = "game_id,season,away_team,home_team,away_score,home_score\n2026_01_NYJ_CHI,2026,NYJ,CHI,13,24\n2026_01_SF_LA,2026,SF,LA,30,10\n2026_02_A_B,2026,A,B,17,20\n2026_09_X_Y,2026,X,Y,,\n";
  const res = nflResultsFromCsv(csv);
  assert.equal(res.size, 3, "unplayed games are skipped");
  assert.equal(res.get("2026_01_NYJ_CHI")!.result, 11);
  assert.deepEqual(gradeNfl(nfl({}), res.get("2026_01_NYJ_CHI"))!.grade, { outcome: "WIN", units: 0.9091 });
  const rams = nfl({ eventKey: "nfl:2026_01_SF_LA", ids: { gameId: "2026_01_SF_LA" }, line: 3.5, price: -115 });
  assert.equal(res.get("2026_01_SF_LA")!.result, -20);
  assert.deepEqual(gradeNfl(rams, res.get("2026_01_SF_LA"))!.grade, { outcome: "LOSS", units: -1 });
  assert.equal(gradeNfl(nfl({ line: 3 }), res.get("2026_02_A_B"))!.grade.outcome, "PUSH");
  assert.equal(gradeNfl(nfl({ side: "away", line: 3.5 }), res.get("2026_02_A_B"))!.grade.outcome, "WIN", "away +3.5, lost by 3");
  assert.equal(gradeNfl(nfl({}), undefined), null);
});

// ── CLV ─────────────────────────────────────────────────────────────────────

test("closing-line value: MLB runs and probability points, NFL early read vs close", () => {
  const bet = rec({ line: 8.5, price: -110 });
  const close = rec({ snapshot: "mlb_close", decision: "PASS", reason: "not enough books", side: null, line: null, price: null,
    inputs: { consensus: { ok: true, line: 8, price: -110 } } });
  assert.deepEqual(clvFor(bet, close), { clv: 0.5, clvPp: 4.5 });
  assert.equal(clvFor(bet, undefined), null);
  const early = nfl({ snapshot: "nfl_early", line: 2.5 });
  assert.deepEqual(clvFor(early, nfl({ line: 3.5 })), { clv: 1 }, "home took −2.5, closed −3.5");
  assert.deepEqual(clvFor(nfl({ snapshot: "nfl_early", side: "away", line: 3.5 }), nfl({ side: "away", line: 2.5 })), { clv: 1 });
});

// ── Wording ─────────────────────────────────────────────────────────────────

test("wording says bet, pass or no bet in plain terms", () => {
  const saved = "2027-04-10T14:00:00Z"; // 10:00 am ET
  assert.equal(wording({ ...rec({}), savedAt: saved }), "BET: Under 8.5 at −112. Take −120 or better. Saved 10:00 am ET.");
  assert.equal(wording(rec({ decision: "PASS", reason: "Under price -123 is worse than -120", price: -123 })),
    "PASS: Under price −123 is worse than −120.");
  assert.equal(wording(rec({ decision: "NO_BET", reason: "previous game 5-1", side: null, line: null, price: null })), "NO BET: previous game 5-1.");
  assert.equal(wording(nfl({ snapshot: "nfl_early" })), "BET (early read, untested timing): Bears −3.5 at −110.");
  assert.equal(wording(nfl({})), "BET (close, as tested): Bears −3.5 at −110.");
  assert.equal(wording(nfl({ side: "away", line: -2 })), "BET (close, as tested): Jets −2 at −110.");
  assert.equal(wording(nfl({ decision: "NO_BET", reason: "gap 1.4 under 2", side: null, line: null, price: null })),
    "CLOSE RECORD: no bet. The gap is 1.4 points, under 2.");
  assert.equal(wording(rec({ snapshot: "mlb_close", decision: "PASS", reason: "not enough books", side: null, line: null, price: null })),
    "CLOSE RECORD: pass, not enough books.");
});

// ── Summary and stop rule ───────────────────────────────────────────────────

const g = (r: Rec, outcome: StoredGrade["outcome"], units: number): [string, StoredGrade] =>
  [r.id, { recordId: r.id, outcome, units, final: {}, source: "t", gradedAt: "" }];

test("summary: label, today's wording with hold text, headline record, NFL second record, backtest box", () => {
  // Keep the two scheduled starts on the same Central day even at 11 pm.
  const now = Date.parse("2027-09-12T17:00:00Z");
  const today = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const startToday = new Date(now + HOUR).toISOString();
  const close = nfl({}, startToday), early = nfl({ snapshot: "nfl_early", line: 2.5 }, startToday);
  const old = nfl({ eventKey: "nfl:2026_01_SF_LA", ids: { gameId: "2026_01_SF_LA" } }, "2026-09-13T20:25:00Z");
  const oldEarly = nfl({ eventKey: "nfl:2026_01_SF_LA", ids: { gameId: "2026_01_SF_LA" }, snapshot: "nfl_early" }, "2026-09-13T20:25:00Z");
  const s = leadSummary(NFL_R3.id, [close, early, old, oldEarly], new Map([g(old, "LOSS", -1), g(oldEarly, "WIN", 0.9091)]), now, today);
  assert.equal(s.label, LABEL);
  assert.equal(s.today.length, 2);
  assert.ok(s.today.every(t => t.hold === HOLD_TEXT));
  assert.deepEqual([s.record.w, s.record.l, s.record.pending], [0, 1, 1]);
  assert.deepEqual([s.secondaryRecord!.w, s.secondaryRecord!.l], [1, 0]);
  assert.equal(s.clv.bets, 2, "both early reads have a close");
  assert.equal(s.checkpoint.remaining, 149);
  assert.equal(s.stop.pause, false);
  assert.equal(s.backtest.title, "Backtest, not saved before the game");
  assert.equal(s.backtest, BACKTEST[NFL_R3.id]);
  assert.ok(s.cautions.some(c => /Not a Best Bet/.test(c)));
});

test("stop rule: 150 decided NFL close bets losing more than 5% pauses the lead", () => {
  const recs: Rec[] = [], grades = new Map<string, StoredGrade>();
  for (let i = 0; i < 150; i++) {
    const r = nfl({ eventKey: `nfl:2027_${i}`, ids: { gameId: `2027_${i}` }, inputs: { season: 2027 } }, new Date(Date.parse("2027-09-10T00:00:00Z") + i * HOUR).toISOString());
    recs.push(r); grades.set(...g(r, i % 2 ? "WIN" : "LOSS", i % 2 ? 0.8 : -1));
  }
  const s = leadSummary(NFL_R3.id, recs, grades, Date.parse("2027-12-01T00:00:00Z"), "2027-12-01");
  assert.equal(s.record.decided, 150);
  assert.equal(s.stop.pause, true);
  assert.match(s.stop.reasons[0], /^return -10\.0% at 150 decided bets$/);
});

test("season-end checks start with 2027 and only after the season is over", () => {
  assert.deepEqual(completedSeasons(MLB_L03.id, Date.parse("2027-09-30T00:00:00Z")), []);
  assert.deepEqual(completedSeasons(MLB_L03.id, Date.parse("2027-10-02T00:00:00Z")), [2027]);
  assert.deepEqual(completedSeasons(NFL_R3.id, Date.parse("2028-10-02T00:00:00Z")), [2027]);
});

// ── Postgres (runs when TEST_DATABASE_URL is set) ───────────────────────────

const url = process.env.TEST_DATABASE_URL;
test("Postgres: grade once after the game, grades are insert-only, summary reads them", { skip: !url && "set TEST_DATABASE_URL to run" }, async () => {
  const pool = new Pool({ connectionString: url, max: 1 });
  const client = await pool.connect();
  const schema = `lead_grade_${process.pid}`;
  const q = (sql: string, p?: any[]) => client.query(sql, p);
  try {
    await q(`CREATE SCHEMA ${schema}`);
    await q(`SET search_path TO ${schema}`);
    const store = new GradeStore(q);
    await store.all(MLB_L03.id); // creates both tables

    const now = Date.now();
    const start = new Date(now - 5 * HOUR).toISOString();
    const mlbBet = rec({}, start);
    const nflBet = nfl({}, start);
    const fresh = rec({ eventKey: "mlb:gamePk:900009", ids: { gamePk: 900009 } }, new Date(now - HOUR).toISOString());
    for (const r of [mlbBet, nflBet, fresh])
      await q(`INSERT INTO lead_tracking_records (id, lead, rule_version, sport, event_key, snapshot, decision, game_day, start_at, captured_at, record)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8::date,$9::timestamptz,$9::timestamptz - interval '4 hours',$10::jsonb)`,
        [r.id, r.lead, r.ruleVersion, r.sport, r.eventKey, r.snapshot, r.decision, r.gameDay, r.startAt, JSON.stringify(r)]);

    let mlbCalls: number[][] = [];
    const fetchers = {
      mlb: async (pks: number[]) => { mlbCalls.push(pks); return [game({ gamePk: 900001, awayScore: 2, homeScore: 1 })]; },
      nfl: async () => new Map([["2026_01_NYJ_CHI", { gameId: "2026_01_NYJ_CHI", awayScore: 13, homeScore: 24, result: 11 }]]),
    };
    const first = await gradeTick(q, now, fetchers);
    assert.equal(first.graded.length, 2);
    assert.deepEqual(mlbCalls, [[900001]], "a game that started under 3 hours ago is not looked up yet");
    mlbCalls = [];
    assert.deepEqual((await gradeTick(q, now, fetchers)).graded, [], "nothing is graded twice");
    assert.deepEqual(mlbCalls, [], "graded games are not fetched again");

    // A second grade for the same record is ignored; the stored grade cannot be changed or removed.
    assert.equal(await store.put(mlbBet, { outcome: "LOSS", units: -1 }, {}, "x"), false);
    await assert.rejects(q("UPDATE lead_tracking_grades SET outcome = 'LOSS'"), /insert-only/);
    await assert.rejects(q("DELETE FROM lead_tracking_grades"), /insert-only/);
    await assert.rejects(q("TRUNCATE lead_tracking_grades"), /insert-only/);
    const stored = (await store.all(MLB_L03.id)).get(mlbBet.id)!;
    assert.equal(stored.outcome, "WIN");
    assert.equal(stored.source, "MLB Stats API");
    assert.deepEqual(stored.final, { awayScore: 2, homeScore: 1, innings: 9, date: "2027-04-10", statusCode: "F" });

    const summary = await trackerSummary(q, now);
    const m = summary.leads.find(l => l.lead === MLB_L03.id)!;
    assert.deepEqual([m.record.w, m.record.l, m.record.pending], [1, 0, 1]);
    const n = summary.leads.find(l => l.lead === NFL_R3.id)!;
    assert.deepEqual([n.record.w, n.record.units], [1, 0.9091]);
  } finally {
    await q(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
    client.release();
    await pool.end();
  }
});
