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

test("close flag uses exact milliseconds, matching the database CHECK at both edges", async () => {
  const { normalizeOdds } = await import("./odds-snapshots");
  const start = Date.parse("2026-12-08T01:15:00Z");
  const one = (msBefore: number) => normalizeOdds([{ id: "e", commence_time: "2026-12-08T01:15:00Z", home_team: "SEA", away_team: "DAL", bookmakers: [] }], start - msBefore)[0];
  assert.equal(one(5 * MIN - 2000).isClose, false); // 4:58 rounds to 5.0 minutes but is outside the window
  assert.equal(one(5 * MIN - 2000).minutesToStart, 5);
  assert.equal(one(5 * MIN).isClose, true);
  assert.equal(one(10 * MIN).isClose, true);
  assert.equal(one(10 * MIN + 2000).isClose, false); // 10:02 rounds to 10.0
  assert.equal(one(1000).isClose, false);
  assert.equal(one(0), undefined);
});

test("saved games list game IDs, matchup and a link to each game's snapshots", async () => {
  const { savedGames } = await import("./odds-snapshots");
  const args: any[][] = [];
  const q = async (_s: string, a: any[] = []) => { args.push(a); return { rows: [
    { sport: "nfl", event_id: "abc123", away_team: "Dallas Cowboys", home_team: "Seattle Seahawks", commence_time: new Date("2026-12-08T01:15:00Z"),
      snapshots: "2", has_close: true, first_captured: new Date("2026-12-07T21:15:14Z"), last_captured: new Date("2026-12-08T01:05:14Z") },
  ] }; };
  const now = Date.parse("2026-12-08T05:00:00Z");
  const games = await savedGames(q, now, { sport: "nfl", days: 7 });
  assert.deepEqual(games, [{ sport: "nfl", eventId: "abc123", game: "Dallas Cowboys at Seattle Seahawks", awayTeam: "Dallas Cowboys",
    homeTeam: "Seattle Seahawks", commenceTime: "2026-12-08T01:15:00.000Z", snapshots: 2, hasClose: true,
    firstCaptured: "2026-12-07T21:15:14.000Z", lastCaptured: "2026-12-08T01:05:14.000Z", snapshotsUrl: "/api/odds-snapshots/nfl/abc123" }]);
  assert.deepEqual(args[0], [new Date(now - 7 * 24 * 3600_000).toISOString(), "nfl", 100]);
  await savedGames(q, now, { sport: "cricket", days: 999, limit: 10_000 });
  assert.deepEqual(args[1], [new Date(now - 3 * 24 * 3600_000).toISOString(), null, 100]);
});

test("one rejected row does not lose the rest of a paid call", async () => {
  const axios = (await import("axios")).default as any;
  const { runSnapshot } = await import("./odds-snapshots");
  const orig = axios.get;
  const start = Date.now() + 8 * MIN;
  axios.get = async () => ({ status: 200, headers: { "x-requests-remaining": "480", "x-requests-used": "20", "x-requests-last": "3" },
    data: ["a", "b"].map(id => ({ id, commence_time: new Date(start).toISOString(), home_team: "H" + id, away_team: "A" + id, bookmakers: [] })) });
  const updates: any[][] = [];
  let inserts = 0;
  const q = async (s: string, a: any[] = []) => {
    if (s.includes("SUM(credits)")) return { rows: [{ used: 0 }] };
    if (s.includes("INSERT INTO odds_api_calls")) return { rows: [{ plan_key: a[0] }] };
    if (s.includes("INSERT INTO odds_api_snapshots")) { if (inserts++ === 0) throw new Error("check"); return { rows: [] }; }
    if (s.startsWith("UPDATE")) updates.push(a);
    return { rows: [] };
  };
  try {
    const due = { planKey: "nfl:close:test", kind: "close" as const, sport: "nfl" as const, targetStart: null };
    assert.equal(await runSnapshot(q, due, Date.now()), "ok");
    assert.equal(inserts, 2);
    assert.deepEqual(updates[0], ["nfl:close:test", 3, 480, 20, 1]);
  } finally { axios.get = orig; }
});
