import test from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import {
  etClock, leadBudgetAllows, teamMatches, matchEvents, startFor, morningTimes, g2AttemptDue, inCloseWindow,
  mlbTargetsFromSchedule, leadTick, resetLeadCaptureState, type MlbTarget,
} from "./lead-capture-mlb";
import { etDay, snapshotDDL } from "./odds-snapshots";
import { MLB_L03 } from "../shared/lead-rules";
import { LeadRecordStore } from "./lead-records";

const MIN = 60_000, HOUR = 60 * MIN;

// ── Pure helpers ────────────────────────────────────────────────────────────

test("ET clock times follow daylight time", () => {
  assert.equal(new Date(etClock("2027-07-01", 10)).toISOString(), "2027-07-01T14:00:00.000Z");
  assert.equal(new Date(etClock("2027-03-25", 13)).toISOString(), "2027-03-25T17:00:00.000Z");
  assert.equal(new Date(etClock("2027-01-15", 10)).toISOString(), "2027-01-15T15:00:00.000Z");
  assert.equal(new Date(etClock("2027-11-07", 10)).toISOString(), "2027-11-07T15:00:00.000Z", "day daylight time ends");
});

test("tracker budget: own limit, app cap, and a 100-credit reserve", () => {
  assert.equal(leadBudgetAllows(1, 0, 60, 0, 450, null), true);
  assert.equal(leadBudgetAllows(1, 60, 60, 0, 450, null), false, "tracker limit");
  assert.equal(leadBudgetAllows(1, 10, 60, 450, 450, null), false, "app-wide cap");
  assert.equal(leadBudgetAllows(1, 10, 60, 100, 450, 100), false, "keeps 100 remaining");
  assert.equal(leadBudgetAllows(1, 10, 60, 100, 450, 101), true);
});

test("team names: Odds API full name ends with the MLB club name", () => {
  assert.ok(teamMatches("Arizona Diamondbacks", "Diamondbacks"));
  assert.ok(teamMatches("Athletics", "Athletics"));
  assert.ok(teamMatches("Oakland Athletics", "Athletics"));
  assert.ok(teamMatches("Boston Red Sox", "Red Sox"));
  assert.ok(!teamMatches("Chicago White Sox", "Red Sox"));
  assert.ok(!teamMatches("Chicago Cubs", "White Sox"));
  assert.ok(!teamMatches("Chicago Cubs", ""));
});

const tgt = (over: Partial<MlbTarget>): MlbTarget => ({
  gamePk: 1, date: "2027-06-01", officialDate: "2027-06-01", gameDate: "2027-06-01T23:05:00Z", gameType: "R",
  seriesGameNumber: 2, gameNumber: 1, doubleHeader: "N", statusCode: "S", awayId: 147, homeId: 111, venueId: 3,
  awayClub: "Yankees", homeClub: "Red Sox", awayName: "New York Yankees", homeName: "Boston Red Sox", abstractCode: "P", ...over,
});
const ev = (id: string, t: string, away = "New York Yankees", home = "Boston Red Sox") => ({ id, commence_time: t, away_team: away, home_team: home });

test("matching: same orientation and ET day; doubleheaders pair in order", () => {
  const g1 = tgt({ gamePk: 1, gameNumber: 1, doubleHeader: "Y", gameDate: "2027-06-01T17:05:00Z" });
  const g2 = tgt({ gamePk: 2, gameNumber: 2, doubleHeader: "Y", gameDate: "2027-06-01T17:05:00Z" });
  const m = matchEvents([g2, g1], [ev("b", "2027-06-01T21:10:00Z"), ev("a", "2027-06-01T17:05:00Z"),
    ev("x", "2027-06-01T17:05:00Z", "Boston Red Sox", "New York Yankees"), ev("y", "2027-06-02T17:05:00Z")]);
  assert.equal(m.get(1)?.id, "a");
  assert.equal(m.get(2)?.id, "b");
  assert.equal(startFor(g2, m.get(2)), Date.parse("2027-06-01T21:10:00Z"), "placeholder game-2 time uses the Odds API");
  assert.equal(startFor(g1, ev("a", "2027-06-01T17:10:00Z")), Date.parse("2027-06-01T17:05:00Z"), "earlier of the two");
});

test("matching: only game 1 listed yet, so a placeholder game 2 stays unmatched", () => {
  const g1 = tgt({ gamePk: 1, gameNumber: 1, doubleHeader: "Y", gameDate: "2027-06-01T17:05:00Z" });
  const g2 = tgt({ gamePk: 2, gameNumber: 2, doubleHeader: "Y", gameDate: "2027-06-01T17:05:00Z" });
  const m = matchEvents([g1, g2], [ev("a", "2027-06-01T17:05:00Z")]);
  assert.equal(m.get(1)?.id, "a");
  assert.equal(m.has(2), false);
  assert.equal(startFor(g2, undefined), null);
});

test("matching: after game 1 ends and drops off the odds list, game 2 still pairs", () => {
  const g1 = tgt({ gamePk: 1, gameNumber: 1, doubleHeader: "Y", gameDate: "2027-06-01T17:05:00Z", statusCode: "F" });
  const g2 = tgt({ gamePk: 2, gameNumber: 2, doubleHeader: "Y", gameDate: "2027-06-01T17:05:00Z" });
  const m = matchEvents([g1, g2], [ev("b", "2027-06-01T21:40:00Z")]);
  assert.equal(m.get(2)?.id, "b");
  assert.equal(m.has(1), false);
});

test("matching: a late ET game stays on its MLB day", () => {
  const g = tgt({ gameDate: "2027-06-02T02:10:00Z", awayClub: "Dodgers", homeClub: "Giants" });
  const m = matchEvents([g], [ev("a", "2027-06-02T02:10:00Z", "Los Angeles Dodgers", "San Francisco Giants")]);
  assert.equal(m.get(1)?.id, "a");
});

test("due times: morning 10 am ET, retry 1 pm ET, earlier for early starts; game-2 tries every 15 min", () => {
  const late = Date.parse("2027-06-01T23:05:00Z");
  const t = morningTimes("2027-06-01", late);
  assert.equal(new Date(t.morning).toISOString(), "2027-06-01T14:00:00.000Z");
  assert.equal(new Date(t.retry).toISOString(), "2027-06-01T17:00:00.000Z");
  assert.equal(t.retryLabel, "1:00 pm ET");
  const early = Date.parse("2027-06-01T14:10:00Z");
  const e = morningTimes("2027-06-01", early);
  assert.equal(e.morning, early - 30 * MIN);
  assert.equal(e.retryLabel, "30 min before start");
  assert.equal(g2AttemptDue(0, 10 * HOUR, 1), 15 * MIN);
  assert.equal(g2AttemptDue(0, 40 * MIN, 2), 25 * MIN, "capped at 15 min before start");
  assert.ok(inCloseWindow(100 * MIN - 6 * MIN, 100 * MIN));
  assert.ok(!inCloseWindow(100 * MIN - 9 * MIN, 100 * MIN));
});

test("schedule flattening keeps club names and the abstract status", () => {
  const ts = mlbTargetsFromSchedule({ dates: [{ date: "2027-06-01", games: [{ gamePk: 5, gameDate: "2027-06-01T23:05:00Z", gameType: "R",
    status: { statusCode: "S", abstractGameCode: "P" }, venue: { id: 3 },
    teams: { away: { team: { id: 109, name: "Arizona Diamondbacks", clubName: "Diamondbacks", teamName: "D-backs" } },
      home: { team: { id: 133, name: "Athletics", clubName: "Athletics" } } } }] }] });
  assert.equal(ts[0].awayClub, "Diamondbacks");
  assert.equal(ts[0].homeName, "Athletics");
  assert.equal(ts[0].abstractCode, "P");
});

// ── Integration with a real Postgres (skipped without TEST_DATABASE_URL) ────

const dbUrl = process.env.TEST_DATABASE_URL;

function schedule(games: any[]) {
  const byDate = new Map<string, any[]>();
  for (const g of games) byDate.set(g.officialDate, [...(byDate.get(g.officialDate) ?? []), g]);
  return { dates: Array.from(byDate.entries()).map(([date, gs]) => ({ date, games: gs })) };
}
const team = (id: number, name: string, clubName: string) => ({ id, name, clubName });
const NYY = team(147, "New York Yankees", "Yankees"), BOS = team(111, "Boston Red Sox", "Red Sox");
const LAD = team(119, "Los Angeles Dodgers", "Dodgers"), SF = team(137, "San Francisco Giants", "Giants");
const CHC = team(112, "Chicago Cubs", "Cubs"), MIL = team(158, "Milwaukee Brewers", "Brewers");
function game(pk: number, day: string, at: number, away: any, home: any, over: any = {}) {
  return { gamePk: pk, officialDate: day, gameDate: new Date(at).toISOString(), gameType: "R", seriesGameNumber: 2, gameNumber: 1,
    doubleHeader: "N", status: { statusCode: "S", abstractGameCode: "P" }, venue: { id: home.id },
    teams: { away: { team: away }, home: { team: home } }, ...over };
}
const final = (pk: number, day: string, away: any, home: any, a: number, h: number, over: any = {}) =>
  game(pk, day, Date.parse(day + "T23:00:00Z"), away, home, { seriesGameNumber: 1, status: { statusCode: "F", abstractGameCode: "F" },
    teams: { away: { team: away, score: a }, home: { team: home, score: h } }, linescore: { currentInning: 9 }, ...over });
const books = (line: number, price: number, keys = ["draftkings", "fanduel", "betmgm", "pinnacle"]) => keys.map(key => ({
  key, markets: [{ key: "totals", outcomes: [{ name: "Over", price: -110, point: line }, { name: "Under", price, point: line }] }] }));

test("end to end: morning BET, retry PASS, no-bet audit, and close reuse", { skip: !dbUrl }, async () => {
  const pool = new Pool({ connectionString: dbUrl });
  const query = (s: string, a?: any[]) => pool.query(s, a);
  const schema = `lead_t3_${process.pid}`;
  await pool.query(`CREATE SCHEMA ${schema}`);
  const axios = (await import("axios")).default as any;
  const orig = axios.get;
  const envKeys = ["ODDS_API_KEY", "LEAD_TRACKING_MONTHLY_CREDITS"];
  const env = Object.fromEntries(envKeys.map(k => [k, process.env[k]]));
  process.env.ODDS_API_KEY = "test";
  const c = await pool.connect(); // one client so search_path sticks
  try {
    await c.query(`SET search_path TO ${schema}`);
    const q = (s: string, a?: any[]) => c.query(s, a);
    for (const sql of snapshotDDL) await q(sql);
    resetLeadCaptureState();

    const now = Date.now();
    const day = etDay(now + 20 * MIN);
    const yday = new Date(Date.parse(day + "T12:00:00Z") - 24 * HOUR).toISOString().slice(0, 10);
    const startA = now + 20 * MIN, startB = now + 21 * MIN, startC = now + 22 * MIN;
    const sched = schedule([
      final(100, yday, NYY, BOS, 1, 2), game(101, day, startA, NYY, BOS),    // qualifies, books post → BET
      final(200, yday, LAD, SF, 2, 0), game(201, day, startB, LAD, SF),      // qualifies, too few books → retry → PASS
      final(300, yday, CHC, MIL, 5, 1), game(301, day, startC, CHC, MIL),    // previous game 5-1 → NO_BET
    ]);
    const evs = [ev("evA", new Date(startA).toISOString()), ev("evB", new Date(startB).toISOString(), "Los Angeles Dodgers", "San Francisco Giants"),
      ev("evC", new Date(startC).toISOString(), "Chicago Cubs", "Milwaukee Brewers")];
    const calls: any[] = [];
    axios.get = async (_url: string, cfg: any) => {
      calls.push(cfg.params);
      return { status: 200, headers: { "x-requests-remaining": "400", "x-requests-used": "100", "x-requests-last": "1" },
        data: [
          { ...evs[0], bookmakers: books(8.5, -105) },
          { ...evs[1], bookmakers: books(7.5, -110, ["draftkings", "pinnacle"]) },
          { ...evs[2], bookmakers: books(9, -110) },
        ] };
    };
    const fetchers = { schedule: async () => sched, events: async () => evs };
    const r = await leadTick(q, Date.now(), fetchers);
    assert.equal(calls.length, 2, "one morning call, one retry call");
    assert.equal(calls[0].markets, "totals");
    assert.deepEqual(r.saved.sort(), ["mlb_morning:101:BET", "mlb_morning:201:PASS", "mlb_morning:301:NO_BET"]);

    const store = new LeadRecordStore(q);
    const recs = await store.list(MLB_L03.id);
    const a = recs.find(x => x.eventKey === "mlb:gamePk:101")!;
    assert.equal(a.side, "under"); assert.equal(a.line, 8.5); assert.equal(a.price, -105);
    assert.equal(a.ids.oddsApiEventId, "evA");
    assert.ok(a.books.some(b => b.book === "pinnacle"), "sharp books kept for reference");
    assert.equal((a.inputs as any).prev.gamePk, 100);
    assert.ok(a.quotedAt && Date.parse(a.quotedAt) < Date.parse(a.startAt));
    const b = recs.find(x => x.eventKey === "mlb:gamePk:201")!;
    assert.match(b.reason!, /^no total posted by (1:00 pm ET|30 min before start)$/);
    assert.equal(recs.find(x => x.eventKey === "mlb:gamePk:301")!.reason, "previous game 5-1");

    // Second tick: nothing new is spent or saved.
    const r2 = await leadTick(q, Date.now(), fetchers);
    assert.equal(calls.length, 2);
    assert.deepEqual(r2.saved, []);
    const { rows } = await q("SELECT COALESCE(SUM(credits),0)::int AS n FROM odds_api_calls WHERE plan_key LIKE 'lead:%'");
    assert.equal(rows[0].n, 2);

    // Close: the BET is inside its close window and a regular close row exists → reused, no credit.
    const closeNow = Date.now();
    const startClose = closeNow + 6.5 * MIN;
    resetLeadCaptureState();
    const pk = 401, cday = etDay(startClose);
    const cyday = new Date(Date.parse(cday + "T12:00:00Z") - 24 * HOUR).toISOString().slice(0, 10);
    const sched2 = schedule([final(400, cyday, NYY, BOS, 0, 1), game(pk, cday, startClose, NYY, BOS)]);
    const evClose = ev("evD", new Date(startClose).toISOString());
    // A BET saved earlier in the morning:
    const { buildLeadRecord } = await import("./lead-records");
    await store.put(buildLeadRecord({ lead: MLB_L03.id, ruleVersion: 1, eventKey: `mlb:gamePk:${pk}`, ids: { gamePk: pk, oddsApiEventId: "evD" },
      awayTeam: "New York Yankees", homeTeam: "Boston Red Sox", startAt: new Date(startClose).toISOString(), snapshot: "mlb_morning",
      decision: "BET", side: "under", line: 8, price: -110, source: "test" })!);
    await q("INSERT INTO odds_api_calls (plan_key,sport,kind,month,credits) VALUES ('mlb:close:x','mlb','close','x',2)");
    await q(`INSERT INTO odds_api_snapshots (plan_key,sport,event_id,commence_time,home_team,away_team,captured_at,minutes_to_start,is_close,bookmakers)
      VALUES ('mlb:close:x','mlb','evD',$1,'Boston Red Sox','New York Yankees',$2,6,true,$3::jsonb)`,
      [new Date(startClose).toISOString(), new Date(closeNow).toISOString(), JSON.stringify(books(7.5, -115))]);
    const r3 = await leadTick(q, closeNow, { schedule: async () => sched2, events: async () => [evClose] });
    assert.deepEqual(r3.saved, [`mlb_close:${pk}:BET`]);
    assert.equal(calls.length, 2, "close reused the regular snapshot");
    const close = (await store.list(MLB_L03.id)).find(x => x.eventKey === `mlb:gamePk:${pk}` && x.snapshot === "mlb_close")!;
    assert.equal(close.line, 7.5); assert.equal(close.price, -115);

    // Doubleheader game 2: game 1 finished 0-1 today; first try 15 min after it is first seen qualifying.
    resetLeadCaptureState();
    const seen = Date.now() - 16 * MIN;
    const s6 = Date.now() + 40 * MIN, d6 = etDay(s6);
    const dh = schedule([
      final(600, d6, CHC, MIL, 0, 1, { doubleHeader: "Y", gameNumber: 1, seriesGameNumber: 2,
        gameDate: new Date(s6 - 4 * HOUR).toISOString() }),
      game(601, d6, s6 - 4 * HOUR, CHC, MIL, { doubleHeader: "Y", gameNumber: 2, seriesGameNumber: 3 }),
    ]);
    const dhEvs = [ev("evG2", new Date(s6).toISOString(), "Chicago Cubs", "Milwaukee Brewers")];
    axios.get = async (_url: string, cfg: any) => {
      calls.push(cfg.params);
      return { status: 200, headers: { "x-requests-remaining": "390", "x-requests-last": "1" },
        data: [{ ...dhEvs[0], bookmakers: books(7, -108) }] };
    };
    const g2a = await leadTick(q, seen, { schedule: async () => dh, events: async () => dhEvs });
    assert.equal(calls.length, 2, "not due yet");
    assert.equal(g2a.evaluations.find((e: any) => e.gamePk === 601)?.snapshot, "mlb_after_game1");
    const g2b = await leadTick(q, Date.now(), { schedule: async () => dh, events: async () => dhEvs });
    assert.equal(calls.length, 3);
    assert.deepEqual(g2b.saved, ["mlb_after_game1:601:BET"]);
    const g2rec = (await store.list(MLB_L03.id)).find(x => x.eventKey === "mlb:gamePk:601")!;
    assert.equal(g2rec.startAt, new Date(s6).toISOString(), "placeholder game-2 time replaced by the Odds API time");
    assert.equal(g2rec.line, 7);

    // Credit limit: with the tracker limit used up, no call is made.
    process.env.LEAD_TRACKING_MONTHLY_CREDITS = "3";
    // Free up today's morning keys (credits stay counted) so a new morning call would be wanted.
    await q("DELETE FROM odds_api_snapshots WHERE plan_key LIKE 'lead:%'");
    await q("UPDATE odds_api_calls SET plan_key = plan_key || ':earlier' WHERE plan_key LIKE 'lead:%'");
    resetLeadCaptureState();
    const later = Date.now();
    const s5 = later + 20 * MIN, d5 = etDay(s5);
    const y5 = new Date(Date.parse(d5 + "T12:00:00Z") - 24 * HOUR).toISOString().slice(0, 10);
    const r4 = await leadTick(q, later, { schedule: async () => schedule([final(500, y5, LAD, SF, 1, 1), game(501, d5, s5, LAD, SF)]),
      events: async () => [ev("evE", new Date(s5).toISOString(), "Los Angeles Dodgers", "San Francisco Giants")] });
    assert.equal(calls.length, 3, "no call over the tracker limit");
    assert.deepEqual(r4.blocked, [`lead:mlb:morning:${d5}`]);
    // 20 min before start and still blocked: the PASS is written so the day's count stays complete.
    assert.deepEqual(r4.saved, ["mlb_morning:501:PASS"]);
    const blockedRec = (await store.list(MLB_L03.id)).find(x => x.eventKey === "mlb:gamePk:501")!;
    assert.equal(blockedRec.reason, "no odds snapshot (credit limit)");
  } finally {
    c.release();
    axios.get = orig;
    for (const k of envKeys) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
    await pool.query(`DROP SCHEMA ${schema} CASCADE`).catch(() => {});
    await pool.end();
  }
});
