import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import {
  NFL_TEAMS, parseCsv, nflGamesFromCsv, kickoff, firstKickoff, validateWinTotals, WinTotalsError, nfeloTotals,
  rowMatchesGame, decideGame, nflLeadTick, resetNflCaptureState, WinTotalsStore, type NflGame, type NflSnapRow,
} from "./lead-capture-nfl";
import { NFL_R3 } from "../shared/lead-rules";
import { LeadRecordStore } from "./lead-records";
import { etDay, snapshotDDL } from "./odds-snapshots";

const MIN = 60_000, HOUR = 60 * MIN;
const fx = JSON.parse(readFileSync(new URL("./lead-capture-nfl.fixtures.json", import.meta.url), "utf8"));
const codes = Object.keys(NFL_TEAMS);
const allTotals = (v = 8.5) => Object.fromEntries(codes.map(c => [c, v]));

// ── Parsing and validation ──────────────────────────────────────────────────

test("nflverse games parse, with relocated franchise codes mapped", () => {
  const csv = "game_id,season,game_type,week,gameday,gametime,away_team,home_team,location\r\n" +
    "2019_01_OAK_DEN,2019,REG,1,2019-09-09,22:20,DEN,OAK,Home\r\n2026_01_NE_SEA,2026,REG,1,2026-09-09,20:20,NE,SEA,Home\r\n";
  const g = nflGamesFromCsv(csv);
  assert.equal(g.length, 2);
  assert.equal(g[0].home, "LV");
  assert.equal(new Date(kickoff(g[1])!).toISOString(), "2026-09-10T00:20:00.000Z", "gametime is US Eastern");
  assert.equal(firstKickoff(g, 2026), Date.parse("2026-09-10T00:20:00Z"));
  assert.equal(firstKickoff(g, 2027), null);
  assert.deepEqual(parseCsv('a,b\n"x, y",2\n'), [{ a: "x, y", b: "2" }]);
});

test("win totals: all 32 teams, half-win lines, source and date required", () => {
  const ok = validateWinTotals({ season: 2027, source: "DraftKings", sourceDate: "2026-12-01", totals: allTotals() });
  assert.equal(Object.keys(ok.totals).length, 32);
  const bad = (x: any, re: RegExp) => assert.throws(() => validateWinTotals(x, Date.parse("2027-09-01T12:00:00Z")), (e: any) => e instanceof WinTotalsError && re.test(e.message));
  const base = { season: 2027, source: "DraftKings", sourceDate: "2027-09-01", totals: allTotals() };
  bad({ ...base, totals: { ...allTotals(), KC: 11.25 } }, /half-win/);
  bad({ ...base, totals: { ...allTotals(), XYZ: 8 } }, /unknown team/);
  const { KC, ...short } = allTotals();
  bad({ ...base, totals: short }, /missing teams: KC/);
  bad({ ...base, totals: { ...allTotals(), LAR: 9 } }, /listed twice/);
  bad({ ...base, source: "" }, /source/);
  bad({ ...base, sourceDate: "2027-09-02" }, /future/);
  bad({ ...base, season: 2025 }, /season/);
  assert.equal(validateWinTotals({ ...base, totals: { ...allTotals(), KC: "11.5" } }, Date.parse("2027-09-01T12:00:00Z")).totals.KC, 11.5);
});

test("nfelo file parses one season for cross-checking", () => {
  const csv = ",season,team,line,over_odds,under_odds,source,source_date\r\n1,2026,ARI,3.5,-136,115,draftkings,2026-09-07T06:24:59+00:00\r\n2,2025,ARI,8.5,-110,-110,draftkings,2025-09-01T00:00:00+00:00\r\n";
  assert.deepEqual(nfeloTotals(csv, 2026), { totals: { ARI: 3.5 }, source: "draftkings", sourceDate: "2026-09-07" });
});

const game = (over: Partial<NflGame> = {}): NflGame => ({ gameId: "2027_01_SF_LA", season: 2027, gameType: "REG", week: 1,
  gameday: "2027-09-12", gametime: "16:25", away: "SF", home: "LA", location: "Neutral", ...over });
const row = (over: Partial<NflSnapRow> = {}): NflSnapRow => ({ eventId: "e1", planKey: "nfl:close:x", capturedAt: 0,
  commenceTime: Date.parse("2027-09-12T20:25:00Z"), homeTeam: "Los Angeles Rams", awayTeam: "San Francisco 49ers", isClose: true, bookmakers: [], ...over });

test("snapshot rows match by both teams and ET day; neutral-site orientation can differ", () => {
  assert.ok(rowMatchesGame(row(), game()));
  assert.ok(rowMatchesGame(row({ homeTeam: "San Francisco 49ers", awayTeam: "Los Angeles Rams" }), game()));
  assert.ok(!rowMatchesGame(row({ commenceTime: Date.parse("2027-09-19T20:25:00Z") }), game()));
  assert.ok(!rowMatchesGame(row({ homeTeam: "Los Angeles Chargers" }), game()));
});

/** Three retail books posting one home spread (nflverse convention) with the given side prices, plus Pinnacle. */
function spreadBooks(away: string, home: string, spreadHome: number, homePrice: number, awayPrice: number) {
  return ["draftkings", "fanduel", "betmgm", "pinnacle"].map(key => ({ key, markets: [{ key: "spreads", outcomes: [
    { name: NFL_TEAMS[home], price: homePrice, point: -spreadHome }, { name: NFL_TEAMS[away], price: awayPrice, point: spreadHome }] }] }));
}

test("a reversed neutral-site listing still bets nflverse's home team", () => {
  const totals = { ...allTotals(), LA: 11.5, SF: 9.5 };
  const b = spreadBooks("SF", "LA", 3.5, -115, -105);
  const d = decideGame(game({ season: 2026 }), totals, row({ homeTeam: "San Francisco 49ers", awayTeam: "Los Angeles Rams", bookmakers: b }));
  assert.equal(d.decision, "BET");
  if (d.decision === "BET") { assert.equal(d.side, "home"); assert.equal(d.spreadHome, 3.5); assert.equal(d.price, -115); assert.ok(Math.abs(d.gap - 2.41) < 0.01); }
});

// ── Replay: 2026 weeks 1–6 against the tester's bet file ────────────────────

test("2026 weeks 1-6 replay through the capture path matches the tester's 53 bets exactly", () => {
  const bets: string[] = [];
  // The nfelo file uses OAK and LAR; the entry path maps them to LV and LA.
  const wt = validateWinTotals({ season: 2026, source: "DraftKings via nfelo", sourceDate: "2026-09-07", totals: fx.winTotals }).totals;
  for (const r of fx.games) {
    const g: NflGame = { gameId: r.game_id, season: 2026, gameType: "REG", week: Number(r.week), gameday: r.gameday,
      gametime: r.gametime, away: r.away_team, home: r.home_team, location: r.location };
    // The tester graded at the nflverse close with the side price, -110 when missing.
    const b = spreadBooks(g.away, g.home, r.spread_line, r.home_spread_odds ?? -110, r.away_spread_odds ?? -110);
    const d = decideGame(g, wt, row({ homeTeam: NFL_TEAMS[g.home], awayTeam: NFL_TEAMS[g.away], bookmakers: b }));
    assert.notEqual(d.decision, "PASS", `${g.gameId}: ${"reason" in d ? d.reason : ""}`);
    if (d.decision === "BET") bets.push(`${g.week}|${g.away}|${g.home}|${d.side}|${d.spreadHome}`);
  }
  const tester = fx.testerBets.map((t: any) => `${t.week}|${t.away}|${t.home}|${t.side}|${t.spread_line}`);
  assert.equal(fx.games.length, 93);
  assert.equal(tester.length, 53);
  assert.deepEqual(bets.sort(), tester.sort());
});

// ── Integration with a real Postgres (skipped without TEST_DATABASE_URL) ────

const dbUrl = process.env.TEST_DATABASE_URL;

test("end to end: win totals lock once; early and close records saved from existing snapshots", { skip: !dbUrl }, async () => {
  const pool = new Pool({ connectionString: dbUrl });
  const schema = `lead_t4_${process.pid}`;
  await pool.query(`CREATE SCHEMA ${schema}`);
  const c = await pool.connect();
  try {
    await c.query(`SET search_path TO ${schema}`);
    const q = (s: string, a?: any[]) => c.query(s, a);
    for (const sql of snapshotDDL) await q(sql);
    resetNflCaptureState();
    const wt = new WinTotalsStore(q);
    const totals = { ...allTotals(), LA: 11.5, SF: 9.5, NE: 10.5, SEA: 10.5 };
    const entry = { season: 2027, source: "DraftKings", sourceDate: etDay(Date.now()), totals };

    // Locks are refused once Week 1 has kicked off, and accepted once before it.
    assert.deepEqual(await wt.lock(entry, Date.now() - MIN), { status: "too_late" });
    const locked = await wt.lock(entry, Date.now() + 2 * HOUR);
    assert.equal(locked.status, "saved");
    assert.equal((await wt.lock({ ...entry, totals: { ...totals, LA: 4.5 } }, Date.now() + 2 * HOUR)).status, "exists");
    await assert.rejects(q("UPDATE lead_nfl_win_totals SET source='x'"), /locked/);
    await assert.rejects(q("DELETE FROM lead_nfl_win_totals"), /locked/);
    assert.equal((await wt.get(2027))!.totals.LA, 11.5, "the first entry stands");

    // Two games: SF@LA kicks off in 7 min (inside the close window) and has early + close rows.
    // NE@SEA kicks off in 3–4 min with no snapshots at all.
    const now = Date.now();
    const kA = Math.ceil((now + 7 * MIN) / MIN) * MIN, kB = Math.ceil((now + 3 * MIN) / MIN) * MIN;
    const et = (t: number) => new Date(t).toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    const games: NflGame[] = [
      game({ gameday: etDay(kA), gametime: et(kA) }),
      game({ gameId: "2027_01_NE_SEA", away: "NE", home: "SEA", location: "Home", gameday: etDay(kB), gametime: et(kB) }),
      game({ gameId: "2027_07_SF_LA", week: 7, gameday: etDay(kA), gametime: et(kA) }),
    ];
    await q("INSERT INTO odds_api_calls (plan_key,sport,kind,month,credits) VALUES ('nfl:early:x','nfl','early','x',3),('nfl:close:y','nfl','close','x',3)");
    const ins = (plan: string, captured: number, isClose: boolean, b: any[]) => q(
      `INSERT INTO odds_api_snapshots (plan_key,sport,event_id,commence_time,home_team,away_team,captured_at,minutes_to_start,is_close,bookmakers)
       VALUES ($1,'nfl','evLA',$2,'Los Angeles Rams','San Francisco 49ers',$3,$4,$5,$6::jsonb)`,
      [plan, new Date(kA).toISOString(), new Date(captured).toISOString(), (kA - captured) / MIN, isClose, JSON.stringify(b)]);
    await ins("nfl:early:x", now - 2 * HOUR, false, spreadBooks("SF", "LA", 2.5, -110, -110));
    await ins("nfl:close:y", now, true, spreadBooks("SF", "LA", 3.5, -115, -105));

    const r = await nflLeadTick(q, now, { games: async () => games });
    assert.deepEqual(r.saved.sort(), [
      "nfl_close:2027_01_NE_SEA:PASS", "nfl_close:2027_01_SF_LA:BET", "nfl_early:2027_01_NE_SEA:PASS", "nfl_early:2027_01_SF_LA:BET",
    ]);
    const store = new LeadRecordStore(q);
    const recs = await store.list(NFL_R3.id);
    const close = recs.find(x => x.eventKey === "nfl:2027_01_SF_LA" && x.snapshot === "nfl_close")!;
    assert.equal(close.side, "home"); assert.equal(close.line, 3.5); assert.equal(close.price, -115);
    assert.equal((close.inputs as any).timing, "close (as tested)");
    assert.equal((close.inputs as any).location, "Neutral");
    assert.equal((close.inputs as any).homeWinTotal, 11.5);
    assert.ok(close.books.some(b => b.book === "pinnacle"));
    const early = recs.find(x => x.eventKey === "nfl:2027_01_SF_LA" && x.snapshot === "nfl_early")!;
    assert.equal(early.line, 2.5);
    assert.equal((early.inputs as any).timing, "decision-time (untested timing)");
    assert.equal(recs.find(x => x.eventKey === "nfl:2027_01_NE_SEA" && x.snapshot === "nfl_close")!.reason, "no close snapshot");
    assert.ok(!recs.some(x => x.eventKey === "nfl:2027_07_SF_LA"), "week 7 is not tracked");

    // A second run saves nothing new and the records cannot be changed.
    assert.deepEqual((await nflLeadTick(q, Date.now(), { games: async () => games })).saved, []);
    await assert.rejects(q("UPDATE lead_tracking_records SET decision='PASS'"), /insert-only/);
  } finally {
    c.release();
    await pool.query(`DROP SCHEMA ${schema} CASCADE`).catch(() => {});
    await pool.end();
  }
});
