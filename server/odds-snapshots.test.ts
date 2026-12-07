import { test } from "node:test";
import assert from "node:assert/strict";
import { dueSnapshots, creditCost, budgetAllows, normalizeOdds, etDay, runSnapshot, SNAPSHOT_BOOKMAKERS, type ApiEvent } from "./odds-snapshots";

const MIN = 60_000;
const ev = (id: string, iso: string): ApiEvent => ({ id, commence_time: iso, home_team: "H" + id, away_team: "A" + id });

// Sunday Dec 6 2026: 1:00 PM ET (18:00Z) x2, 4:25 PM ET (21:25Z), SNF 8:20 PM ET (01:20Z Mon)
const nfl = [ev("a", "2026-12-06T18:00:00Z"), ev("b", "2026-12-06T18:00:00Z"), ev("c", "2026-12-06T21:25:00Z"), ev("d", "2026-12-07T01:20:00Z")];

test("one bookmaker list counts as one region", () => {
  assert.ok(SNAPSHOT_BOOKMAKERS.length <= 10);
  assert.ok(SNAPSHOT_BOOKMAKERS.includes("pinnacle") && SNAPSHOT_BOOKMAKERS.includes("circasports"));
  assert.equal(creditCost("nfl"), 3);
  assert.equal(creditCost("nba"), 2);
});

test("NFL takes a frozen close 5-10 minutes before every distinct kickoff", () => {
  const at = (iso: string) => dueSnapshots("nfl", nfl, Date.parse(iso), new Set());
  assert.deepEqual(at("2026-12-06T17:52:00Z").map(d => d.planKey), ["nfl:close:2026-12-06T18:00:00.000Z"]);
  assert.deepEqual(at("2026-12-06T21:17:00Z").map(d => d.planKey), ["nfl:close:2026-12-06T21:25:00.000Z"]);
  assert.deepEqual(at("2026-12-07T01:10:00Z").map(d => d.planKey), ["nfl:close:2026-12-07T01:20:00.000Z"]);
  // Outside the window: nothing (except the early snapshot window).
  assert.deepEqual(at("2026-12-06T17:56:00Z"), []);
  assert.deepEqual(at("2026-12-06T17:49:00Z"), []);
});

test("SNF counts as the Sunday ET day, so the early snapshot happens once per ET day", () => {
  assert.equal(etDay(Date.parse("2026-12-07T01:20:00Z")), "2026-12-06");
  const early = dueSnapshots("nfl", nfl, Date.parse("2026-12-06T15:00:00Z"), new Set());
  assert.deepEqual(early.map(d => d.planKey), ["nfl:early:2026-12-06"]);
  assert.deepEqual(dueSnapshots("nfl", nfl, Date.parse("2026-12-06T15:00:00Z"), new Set(["nfl:early:2026-12-06"])), []);
  // Too far ahead or too close to kickoff: no early snapshot.
  assert.deepEqual(dueSnapshots("nfl", nfl, Date.parse("2026-12-06T13:00:00Z"), new Set()), []);
  assert.deepEqual(dueSnapshots("nfl", nfl, Date.parse("2026-12-06T17:40:00Z"), new Set()), []);
});

test("NBA/NHL/MLB take one close a day, at the start time with the most games", () => {
  const nba = [ev("1", "2026-12-07T00:00:00Z"), ev("2", "2026-12-07T00:30:00Z"), ev("3", "2026-12-07T00:30:00Z"), ev("4", "2026-12-07T03:00:00Z")];
  assert.deepEqual(dueSnapshots("nba", nba, Date.parse("2026-12-06T23:52:00Z"), new Set()), []);
  const d = dueSnapshots("nba", nba, Date.parse("2026-12-07T00:22:00Z"), new Set());
  assert.deepEqual(d.map(x => [x.planKey, x.targetStart]), [["nba:close:2026-12-06", "2026-12-07T00:30:00.000Z"]]);
  assert.deepEqual(dueSnapshots("nba", nba, Date.parse("2026-12-07T02:52:00Z"), new Set()), []);
  assert.deepEqual(dueSnapshots("nba", nba, Date.parse("2026-12-07T00:22:00Z"), new Set(["nba:close:2026-12-06"])), []);
});

test("past, malformed and claimed events are ignored", () => {
  assert.deepEqual(dueSnapshots("nhl", [ev("x", "bad"), ev("y", "2026-12-01T00:00:00Z")], Date.parse("2026-12-06T00:00:00Z"), new Set()), []);
});

test("monthly cap and the reported remaining credits both stop calls", () => {
  assert.equal(budgetAllows(3, 446, 450, null), true);
  assert.equal(budgetAllows(3, 448, 450, null), false);
  assert.equal(budgetAllows(3, 10, 450, 52), false);
  assert.equal(budgetAllows(3, 10, 450, 53), true);
});

test("normalize keeps prices, points and timestamps; flags the frozen close; drops started games", () => {
  const received = Date.parse("2026-12-06T17:52:00Z");
  const data = [
    { id: "a", commence_time: "2026-12-06T18:00:00Z", home_team: "SEA", away_team: "DAL", bookmakers: [
      { key: "pinnacle", last_update: "2026-12-06T17:51:30Z", markets: [
        { key: "spreads", last_update: "2026-12-06T17:51:30Z", outcomes: [{ name: "DAL", price: -105, point: 7 }, { name: "SEA", price: -105, point: -7 }] },
        { key: "h2h", outcomes: [{ name: "DAL", price: 50 }, { name: "SEA", price: -296 }] }, // bad price -> market dropped
      ] },
    ] },
    { id: "late", commence_time: "2026-12-06T21:25:00Z", home_team: "X", away_team: "Y", bookmakers: [] },
    { id: "live", commence_time: "2026-12-06T17:00:00Z", home_team: "X", away_team: "Y", bookmakers: [] },
    { id: "", commence_time: "2026-12-06T18:00:00Z" },
  ];
  const rows = normalizeOdds(data, received);
  assert.deepEqual(rows.map(r => [r.eventId, r.minutesToStart, r.isClose]), [["a", 8, true], ["late", 213, false]]);
  assert.deepEqual(rows[0].bookmakers, [{ key: "pinnacle", lastUpdate: "2026-12-06T17:51:30Z", markets: [
    { key: "spreads", lastUpdate: "2026-12-06T17:51:30Z", outcomes: [{ name: "DAL", price: -105, point: 7 }, { name: "SEA", price: -105, point: -7 }] },
  ] }]);
});

test("a claimed plan is never requested twice, and an over-budget month never claims", async () => {
  const due = { planKey: "nfl:close:x", kind: "close" as const, sport: "nfl" as const, targetStart: null };
  const sql: string[] = [];
  const taken = async (q: string) => { sql.push(q); return { rows: q.includes("SUM(credits)") ? [{ used: 0 }] : [] }; };
  assert.equal(await runSnapshot(taken, due, Date.now()), "taken");
  assert.ok(!sql.some(q => q.includes("odds_api_snapshots")));
  const full = async (q: string) => ({ rows: q.includes("SUM(credits)") ? [{ used: 449 }] : [] });
  assert.equal(await runSnapshot(full, due, Date.now()), "budget");
});
