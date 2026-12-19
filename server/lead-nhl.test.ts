import test from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import replay from "./data/nhl-f5-replay.fixture.json";
import featureFx from "./data/nhl-f5-features.fixture.json";
import {
  NHL_F5, nhlPredict, nhlFeatures, nhlDecide, nhlGradeMoneyline, nhlClv, noVigHome, eloHomeProb, marketRatingHomeProb,
  formFlags, addDays, teamFromEspn, teamFromNhlApi, type NhlHistGame,
} from "../shared/nhl-rule";
import { stopStatus, type Grade } from "../shared/lead-rules";
import { buildLeadRecord, LeadRecordError, LeadRecordStore } from "./lead-records";
import {
  ELO_SEED, SEED_GAMES, SEED_THROUGH, capturePhase, captureNhlDay, dkFromEspnOdds, nhlGamesFromScore, espnEventsFromScoreboard,
  resetNhlCaptureState, syncNhlHistory, type NhlApiGame, type NhlFetchers, type DkLine,
} from "./lead-capture-nhl";
import { gradeNhl, nhlClvFor, leadSummary, rollingClv, wording, completedSeasons, gradeTick, GradeStore, BACKTEST, type StoredGrade } from "./lead-grading";

const HOUR = 3600_000;

// ── N1: frozen model replays the research ─────────────────────────────────────

test("frozen model replays 380 research bets and 200 near-misses exactly", () => {
  let bets = 0;
  for (const r of replay as Array<{ d: string; x: number[]; pred: number; side: number }>) {
    const p = nhlPredict(r.x);
    assert.ok(Math.abs(p - r.pred) < 1e-9, `${r.d}: ${p} vs ${r.pred}`);
    const bet = Math.abs(p) >= NHL_F5.threshold;
    assert.equal(bet, r.side !== 0, r.d);
    if (bet) { bets++; assert.equal(Math.sign(p), r.side, r.d); }
  }
  assert.equal(bets, 380, "151 + 177 + 52 non-discovery bets");
});

test("model constants are frozen and complete", () => {
  assert.equal(NHL_F5.features.length, 25);
  assert.equal(NHL_F5.mean.length, 25); assert.equal(NHL_F5.sd.length, 25); assert.equal(NHL_F5.coef.length, 25);
  assert.ok(Object.isFrozen(NHL_F5) && Object.isFrozen(NHL_F5.coef));
  assert.equal(NHL_F5.coef[NHL_F5.features.indexOf("ab2b")].toFixed(4), "0.7023");
  assert.equal(NHL_F5.coef[NHL_F5.features.indexOf("hb2b")].toFixed(4), "-0.5523");
});

// ── N2: features match the research code on the committed seed ────────────────

test("market ratings and form flags match the research code on the seed history", () => {
  const played = new Set(SEED_GAMES.flatMap(g => [`${g.home}|${g.date}`, `${g.away}|${g.date}`]));
  for (const t of featureFx as Array<{ date: string; season: number; home: string; away: string; mr: number | null; flags: number[] }>) {
    const mr = marketRatingHomeProb(SEED_GAMES, t.date, t.season, t.home, t.away);
    assert.ok(mr != null && t.mr != null && Math.abs(mr - t.mr) < 1e-9, `${t.date} ${t.home}: ${mr} vs ${t.mr}`);
    const fh = formFlags(SEED_GAMES, t.date, t.home), fa = formFlags(SEED_GAMES, t.date, t.away);
    const prev = addDays(t.date, -1);
    const hb2b = fh.recent && played.has(`${t.home}|${prev}`) ? 1 : 0, ab2b = fa.recent && played.has(`${t.away}|${prev}`) ? 1 : 0;
    assert.deepEqual([fh.blow_win, fa.blow_win, fh.blow_loss, fa.blow_loss, fh.upset, fa.upset, fh.hot, fa.hot, fh.cold, fa.cold, hb2b, ab2b], t.flags, `${t.date} ${t.home}`);
  }
});

test("Elo: seed state, margin multiplier, lag and season regression", () => {
  const seed = { asOf: "2026-07-31", ratings: { AAA: [1500, 2026] as [number, number], BBB: [1500, 2025] as [number, number] } };
  const g: NhlHistGame = { date: "2026-10-10", season: 2026, post: false, home: "AAA", away: "BBB", hs: 4, as: 1, pc: 0.5 };
  // BBB last played 2025, so it regresses 30% toward 1505 before its first 2026 game.
  const bbb0 = 1500 * 0.7 + 1505 * 0.3, dif = 1500 + 50 - bbb0, pe = 1 / (1 + 10 ** (-dif / 400));
  const mult = (0.6686 * Math.log(3) + 0.8048) * 2.05 / (dif * 0.001 + 2.05), d = 6 * mult * (1 - pe);
  const want = 1 / (1 + 10 ** (-((1500 + d) + 50 - (bbb0 - d)) / 400));
  assert.ok(Math.abs(eloHomeProb(seed, [g], "2026-10-12", 2026, "AAA", "BBB") - want) < 1e-12);
  // Two-day lag: on 2026-10-11 the game is not used yet.
  const before = 1 / (1 + 10 ** (-(1500 + 50 - bbb0) / 400));
  assert.ok(Math.abs(eloHomeProb(seed, [g], "2026-10-11", 2026, "AAA", "BBB") - before) < 1e-12);
});

test("team codes, no-vig and dates", () => {
  assert.equal(teamFromEspn("NJ"), "NJD"); assert.equal(teamFromEspn("UTA"), "ARI"); assert.equal(teamFromNhlApi("UTA"), "ARI");
  assert.equal(teamFromNhlApi("TBL"), "TBL");
  assert.ok(Math.abs(noVigHome(-150, 130)! - (0.6 / (0.6 + 100 / 230))) < 1e-12);
  assert.equal(noVigHome(-150, null), null);
  assert.equal(addDays("2026-12-01", -2), "2026-11-29");
  assert.equal(SEED_THROUGH, "2026-12-07");
  assert.equal(Object.keys(ELO_SEED.ratings).length, 32);
});

test("decision: bet side follows the predicted move; small moves are no bet; no line is a pass", () => {
  const t = { date: "2026-12-05", season: 2026, post: false, home: "PIT", away: "SJS", seasonStart: "2026-09-29", homeB2b: false, awayB2b: true };
  const away = nhlDecide(ELO_SEED, SEED_GAMES, { ...t, awayB2b: true }, -140, 120);
  const f = nhlFeatures(ELO_SEED, SEED_GAMES, t, noVigHome(-140, 120)!);
  assert.equal(f.named.ab2b, 1);
  assert.equal(away.decision === "PASS" ? null : Math.sign(away.pred), Math.sign(nhlPredict(f.x)));
  if (away.decision === "BET") assert.equal(away.price, away.side === "home" ? -140 : 120);
  if (away.decision === "NO_BET") assert.match(away.reason, /under 1\.59/);
  assert.deepEqual(nhlDecide(ELO_SEED, SEED_GAMES, t, null, 120), { decision: "PASS", reason: "no DraftKings moneyline" });
});

// ── Grading and CLV ───────────────────────────────────────────────────────────

test("moneyline grading (overtime and shootout count) and closing-line value", () => {
  assert.deepEqual(nhlGradeMoneyline("home", 3, 2, -150), { outcome: "WIN", units: 0.6667 });
  assert.deepEqual(nhlGradeMoneyline("away", 3, 2, 130), { outcome: "LOSS", units: -1 });
  assert.deepEqual(nhlGradeMoneyline("away", 1, 2, 130), { outcome: "WIN", units: 1.3 });
  assert.throws(() => nhlGradeMoneyline("home", 2, 2, -110));
  assert.equal(nhlClv("home", 0.55, 0.57), 2);
  assert.equal(nhlClv("away", 0.55, 0.57), -2);
});

const future = () => new Date(Date.now() + 20 * HOUR).toISOString();
function nhlRec(x: Record<string, unknown> = {}, startAt?: string) {
  const r = buildLeadRecord({
    lead: NHL_F5.id, ruleVersion: 1, eventKey: "nhl:2026020496", ids: { nhlGameId: 2026020496, espnId: "401892891" },
    awayTeam: "Detroit Red Wings", homeTeam: "New Jersey Devils", startAt: future(), snapshot: "nhl_t24",
    decision: "BET", side: "away", line: null, price: 180, inputs: { noVigHome: 0.67, season: 2026, gameDay: "2026-12-09" }, source: "test", ...x,
  } as any)!;
  const s = startAt ?? r.startAt;
  return { ...r, startAt: s, gameDay: new Date(s).toLocaleDateString("en-CA", { timeZone: "America/Chicago" }) };
}
const apiGame = (x: Partial<NhlApiGame> = {}): NhlApiGame => ({ id: 2026020496, season: 2026, gameType: 2, date: "2026-12-09",
  startAt: "2026-12-10T00:00:00Z", state: "OFF", schedule: "OK", home: "NJD", away: "DET", hs: 2, as: 3, lastPeriodType: "OT", ...x });

test("records: moneyline BET needs no line, but needs a side and a price", () => {
  const r = nhlRec();
  assert.equal(r.market, "moneyline"); assert.equal(r.line, null); assert.equal(r.label, "Tracking – not verified");
  assert.throws(() => nhlRec({ side: "over" }), LeadRecordError);
  assert.throws(() => nhlRec({ price: null }), LeadRecordError);
  assert.throws(() => nhlRec({ snapshot: "nfl_close" }), LeadRecordError);
});

test("gradeNhl: final, postponed void, pending; CLV from the stored close", () => {
  const r = nhlRec({}, new Date(Date.now() - 5 * HOUR).toISOString());
  const dk: DkLine = { home: -200, away: 170, openHome: -218, openAway: 180, closeHome: -200, closeAway: 170 };
  const g = gradeNhl(r, apiGame(), dk, Date.now())!;
  assert.deepEqual(g.grade, { outcome: "WIN", units: 1.8 });
  assert.equal(g.final.lastPeriodType, "OT");
  const stored: StoredGrade = { recordId: r.id, outcome: "WIN", units: 1.8, final: g.final, source: "x", gradedAt: "" };
  assert.equal(nhlClvFor(r, stored), Math.round((0.67 - g.final.closeNoVigHome) * 100 * 1000) / 1000);
  assert.equal(gradeNhl(r, apiGame({ state: "LIVE", hs: 1, as: 1 }), null, Date.now()), null);
  assert.equal(gradeNhl(r, apiGame({ state: "FUT", schedule: "PPD", hs: null, as: null }), null, Date.now()), null, "void waits a day");
  assert.deepEqual(gradeNhl(r, apiGame({ state: "FUT", schedule: "PPD", hs: null, as: null }), null, Date.now() + 30 * HOUR)!.grade, { outcome: "VOID", units: 0 });
});

test("wording, summary, backtest box and stop rule for the NHL lead", () => {
  assert.match(wording(nhlRec()), /^NHL lead – Tracking, not verified: Wings moneyline \+180, saved .* Model expects the line to move toward Wings\.$/);
  assert.equal(wording(nhlRec({ decision: "NO_BET", side: null, price: null, reason: "no DraftKings line by 9:00 am Central" })),
    "Pass – no NHL lead on this game (no DraftKings line by 9:00 am Central).");
  const s = leadSummary(NHL_F5.id, [], new Map(), Date.now(), "2026-12-09");
  assert.equal(s.sport, "nhl"); assert.equal(s.label, "Tracking – not verified");
  assert.equal(s.checkpoint.at, 100); assert.equal(s.checkpoint.clvWindow, 100);
  assert.ok(BACKTEST[NHL_F5.id].rows.some(r => r.roi === "−18.1%"), "the DraftKings-opener check is shown");
  assert.deepEqual(completedSeasons(NHL_F5.id, Date.parse("2027-07-02T00:00:00Z")), [2026]);
  // Review at 100 and 175 decided bets; -5% exactly pauses (inclusive floor); CLV at or below 0 pauses.
  const win = (u = 1): Grade => ({ outcome: "WIN", units: u }), loss: Grade = { outcome: "LOSS", units: -1 };
  const bets = (w: number, l: number, u = 1, clv = 0.1) =>
    [...Array(w).fill(win(u)), ...Array(l).fill(loss)].map(grade => ({ season: 2026, grade, clv }));
  assert.equal(stopStatus(NHL_F5.id, bets(57, 43), []).pause, false);
  const exact = stopStatus(NHL_F5.id, bets(50, 50, 0.9), []);
  assert.equal(exact.checks[0].roi, -0.05); assert.equal(exact.pause, true);
  assert.deepEqual(stopStatus(NHL_F5.id, bets(100, 75), []).checks.map(c => c.at), ["100 decided bets", "175 decided bets"]);
  assert.equal(stopStatus(NHL_F5.id, bets(60, 40, 1, -0.2), []).pause, true);
});

// ── Feed parsing ──────────────────────────────────────────────────────────────

test("feed parsing: NHL API score, ESPN scoreboard and ESPN DraftKings odds", () => {
  const [g] = nhlGamesFromScore({ games: [{ id: 2026020482, season: 20262027, gameType: 2, gameDate: "2026-12-07", startTimeUTC: "2026-12-08T00:00:00Z",
    gameState: "OFF", gameScheduleState: "OK", homeTeam: { abbrev: "NYI", score: 1 }, awayTeam: { abbrev: "UTA", score: 2 }, gameOutcome: { lastPeriodType: "SO" } }] });
  assert.deepEqual([g.season, g.home, g.away, g.hs, g.as, g.lastPeriodType], [2026, "NYI", "ARI", 1, 2, "SO"]);
  const [e] = espnEventsFromScoreboard({ events: [{ id: "401892891", date: "2026-12-10T00:00Z", competitions: [{ competitors: [
    { homeAway: "home", team: { abbreviation: "NJ" } }, { homeAway: "away", team: { abbreviation: "DET" } }] }] }] });
  assert.deepEqual(e, { espnId: "401892891", home: "NJD", away: "DET", start: "2026-12-10T00:00Z" });
  const dk = dkFromEspnOdds({ items: [{ provider: { name: "DraftKings" },
    homeTeamOdds: { moneyLine: -218, open: { moneyLine: { american: "-230" } }, close: { moneyLine: { american: "-218" } } },
    awayTeamOdds: { moneyLine: 180, open: { moneyLine: { american: "+190" } }, close: { moneyLine: { american: "+180" } } } }] });
  assert.deepEqual(dk, { home: -218, away: 180, openHome: -230, openAway: 190, closeHome: -218, closeAway: 180 });
  assert.equal(dkFromEspnOdds({ items: [{ provider: { name: "ESPN BET" } }] }), null);
});

test("capture schedule: 7:00 pm and 10:00 pm Central for tomorrow, 9:00 am cutoff for today", () => {
  assert.deepEqual(capturePhase(Date.parse("2026-12-09T01:05:00Z")), { kind: "main", target: "2026-12-09" }); // 7:05 pm CST Dec 8
  assert.deepEqual(capturePhase(Date.parse("2026-12-09T04:30:00Z")), { kind: "retry", target: "2026-12-09" });
  assert.deepEqual(capturePhase(Date.parse("2026-12-09T15:10:00Z")), { kind: "cutoff", target: "2026-12-09" });
  assert.equal(capturePhase(Date.parse("2026-12-09T18:00:00Z")), null);
  assert.deepEqual(capturePhase(Date.parse("2027-04-01T00:30:00Z")), { kind: "main", target: "2027-04-01" }, "daylight time");
});

// ── Postgres: capture, write-once, cutoff, grading ─────────────────────────────

const url = process.env.TEST_DATABASE_URL;
test("Postgres: NHL capture saves once before puck drop, waits for a line, cutoff, then grades", { skip: !url && "set TEST_DATABASE_URL to run" }, async () => {
  const pool = new Pool({ connectionString: url, max: 1 });
  const client = await pool.connect();
  const schema = `lead_nhl_${process.pid}`;
  const q = (sql: string, p?: any[]) => client.query(sql, p);
  const realNow = Date.now;
  resetNhlCaptureState();
  try {
    await q(`CREATE SCHEMA ${schema}`);
    await q(`SET search_path TO ${schema}`);
    // PostgreSQL enforces its own wall clock. Keep the entire synthetic slate
    // ahead of both clocks, without mocking or weakening the INSERT guard.
    const dbNow = +(await q("SELECT clock_timestamp() AS t")).rows[0].t;
    const target = addDays([addDays(SEED_THROUGH, 2),new Date(Math.max(dbNow,realNow())).toISOString().slice(0,10)].sort()[1],2);
    const [day1,day2,prev] = [-3,-2,-1].map(n=>addDays(target,n));
    const central = (hours: number[], phase: string) => {
      const times = hours.map(h=>Date.parse(target+"T00:05:00Z")+h*HOUR);
      return times.find(t=>capturePhase(t)?.kind===phase&&capturePhase(t)?.target===target)!;
    };
    const now = central([0,1],"main"),cutoff=central([14,15],"cutoff");
    assert.ok(Number.isFinite(now)&&Number.isFinite(cutoff));
    Date.now = () => now;
    const start = (h: number) => new Date(Date.parse(`${target}T00:00:00Z`) + (24 + h) * HOUR).toISOString();
    const sched: Record<string, NhlApiGame[]> = {
      // SJS needs a recent completed game even when the seed ages out.
      [day1]: [apiGame({ id: 1, date: day1, home: "SJS", away: "TOR", hs: 4, as: 1 })],
      [day2]: [apiGame({ id: 2, date: day2, home: "NYR", away: "PHI", hs: 2, as: 3 })],
      [prev]: [apiGame({ id: 3, date: prev, state: "LIVE", home: "SJS", away: "LAK", hs: 0, as: 0 })],
      [target]: [
        apiGame({ id: 11, date: target, state: "FUT", hs: null, as: null, home: "PIT", away: "SJS", startAt: start(0) }),
        apiGame({ id: 12, date: target, state: "FUT", hs: null, as: null, home: "CHI", away: "EDM", startAt: start(1) }),
      ],
    };
    const espn: Record<string, any[]> = {
      [day1]: [{ espnId: "e1", home: "SJS", away: "TOR", start: "" }], [day2]: [{ espnId: "e2", home: "NYR", away: "PHI", start: "" }],
      [target]: [{ espnId: "e11", home: "PIT", away: "SJS", start: "" }, { espnId: "e12", home: "CHI", away: "EDM", start: "" }],
    };
    const lines: Record<string, DkLine | null> = {
      e1: { home: null, away: null, openHome: -150, openAway: 130, closeHome: -160, closeAway: 135 },
      e2: { home: null, away: null, openHome: -120, openAway: 100, closeHome: -110, closeAway: -110 },
      e11: { home: -140, away: 120, openHome: -140, openAway: 120, closeHome: null, closeAway: null },
      e12: null, // no DraftKings line yet
    };
    let scoreCalls = 0;
    const f: NhlFetchers = {
      score: async d => { scoreCalls++; return sched[d] ?? []; },
      espnEvents: async d => espn[d] ?? [],
      dk: async id => lines[id] ?? null,
    };
    const sync = await syncNhlHistory(q, now, f, Infinity); // local fixtures only
    assert.equal(sync.through, day2); assert.equal(sync.added, 2);

    const first = await captureNhlDay(q, now, target, "main", f);
    assert.deepEqual(first.saved.map(s => s.split(":")[0]), ["11"], "only the game with a line is saved");
    assert.ok(first.evaluations.some(e => e.gameId === 12 && e.action === "waiting for DraftKings line"));
    const store = new LeadRecordStore(q);
    const [rec] = await store.list(NHL_F5.id);
    assert.equal(rec.snapshot, "nhl_t24"); assert.equal(rec.label, "Tracking – not verified");
    assert.ok(rec.decision === "BET" || rec.decision === "NO_BET");
    assert.equal((rec.inputs as any).timing, "about 24 hours before (untested timing)");
    assert.equal((rec.inputs as any).historyThrough, day2);
    assert.equal((rec.inputs as any).features.ab2b, 1, "SJS plays the night before");
    assert.equal((rec.inputs as any).features.hb2b, 0);

    // Second run never rewrites; the price moving does not change the saved record.
    lines.e11 = { ...lines.e11!, home: -170, away: 145 };
    const again = await captureNhlDay(q, now, target, "retry", f);
    assert.deepEqual(again.saved, []);
    assert.equal((await store.list(NHL_F5.id))[0].price, rec.price);

    // 9:00 am cutoff: game 12 still has no line -> NO_BET, saved once.
    Date.now = () => cutoff;
    const cut = await captureNhlDay(q, cutoff, target, "cutoff", f);
    assert.deepEqual(cut.saved, ["12:NO_BET"]);
    const all = await store.list(NHL_F5.id);
    assert.equal(all.find(r => r.eventKey === "nhl:12")!.reason, "no DraftKings line by 9:00 am Central");

    // Even when the app clock lags, the database must refuse a late insert.
    Date.now = () => dbNow - 2 * HOUR;
    const late = nhlRec({},new Date(dbNow-HOUR).toISOString());
    assert.equal((await store.put(late)).status,"too_late");
    assert.equal((await store.list(NHL_F5.id)).length,2);

    // Grading: a BET whose game started 5 hours ago (real clock), final 2-3 in overtime, away side wins.
    Date.now = realNow;
    const gstore = new GradeStore(q);
    await gstore.all(NHL_F5.id);
    const past = new Date(realNow() - 5 * HOUR).toISOString();
    const gradeDay = new Date(past).toLocaleDateString("en-CA",{timeZone:"America/New_York"});
    const bet = nhlRec({inputs:{noVigHome:0.67,season:2026,gameDay:gradeDay}}, past);
    await q(`INSERT INTO lead_tracking_records (id, lead, rule_version, sport, event_key, snapshot, decision, game_day, start_at, captured_at, record)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8::date,$9::timestamptz,$9::timestamptz - interval '20 hours',$10::jsonb)`,
      [bet.id, bet.lead, bet.ruleVersion, bet.sport, bet.eventKey, bet.snapshot, bet.decision, bet.gameDay, bet.startAt, JSON.stringify(bet)]);
    sched[gradeDay] = [apiGame({date:gradeDay,startAt:past})];
    lines["401892891"] = { home: null, away: null, openHome: -218, openAway: 180, closeHome: -200, closeAway: 170 };
    const out = await gradeTick(q, realNow(), { mlb: async () => [], nfl: async () => new Map(), nhl: f.score, nhlDk: f.dk });
    assert.deepEqual(out.graded, [`nhl_t24:nhl:2026020496:WIN`]);
    const g = (await gstore.all(NHL_F5.id)).get(bet.id)!;
    assert.deepEqual([g.outcome, g.units, g.final.closeHome, g.final.lastPeriodType], ["WIN", 1.8, -200, "OT"]);
    assert.deepEqual((await gradeTick(q, realNow(), { mlb: async () => [], nfl: async () => new Map(), nhl: f.score, nhlDk: f.dk })).graded, []);
    const sum = leadSummary(NHL_F5.id, await store.list(NHL_F5.id), await gstore.all(NHL_F5.id), realNow(), gradeDay);
    assert.deepEqual([sum.record.w, sum.record.l], [1, 0]);
    assert.ok(sum.clv.bets >= 1);
    assert.ok(scoreCalls > 0);
  } finally {
    Date.now = realNow;
    resetNhlCaptureState();
    await q(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
    client.release();
    await pool.end();
  }
});

// ── Rolling 10-bet CLV (information only) ────────────────────────────────────

test("rollingClv: empty, under 10, exactly 10, newest 10 only, zero is not a beat", () => {
  assert.deepEqual(rollingClv([], false), { window: 10, bets: 0, average: null, averagePp: null, beatClose: 0 });
  assert.deepEqual(rollingClv([{ clv: 1 }, { clv: 0 }, { clv: -2 }], false), { window: 10, bets: 3, average: -0.333, averagePp: null, beatClose: 1 });
  const ten = Array.from({ length: 10 }, (_, i) => ({ clv: i - 4, clvPp: 1 })); // -4..5
  assert.deepEqual(rollingClv(ten, true), { window: 10, bets: 10, average: 0.5, averagePp: 1, beatClose: 5 });
  const twelve = [{ clv: -100, clvPp: -50 }, { clv: -100, clvPp: -50 }, ...ten];
  assert.deepEqual(rollingClv(twelve, true), rollingClv(ten, true));
});

test("NHL summary: last-10 CLV uses the newest 10 graded bets with a close", () => {
  const base = Date.now() - 30 * 24 * HOUR;
  const recs = Array.from({ length: 12 }, (_, i) => {
    const r = nhlRec({ eventKey: `nhl:20260200${10 + i}`, ids: { nhlGameId: 2026020010 + i, espnId: String(401890000 + i) } },
      new Date(base + i * 24 * HOUR).toISOString());
    return { ...r, id: `${r.id}-${i}` };
  });
  // Saved no-vig home 0.67 on an away bet: a close of 0.67 - k/100 is k points toward the bet.
  const closes = [-0.2, -0.2, 0.01, 0.02, -0.01, 0, 0.03, 0.01, -0.02, 0.01, 0.02, 0.01];
  const grades = new Map<string, StoredGrade>(recs.map((r, i) => [r.id, { recordId: r.id, outcome: "WIN", units: 1.8,
    final: { closeNoVigHome: 0.67 - closes[i] }, source: "test", gradedAt: r.startAt }]));
  recs.push({ ...nhlRec({ eventKey: "nhl:2026020099" }, new Date(base + 13 * 24 * HOUR).toISOString()), id: "no-close" });
  const s = leadSummary(NHL_F5.id, recs, grades, Date.now(), "2026-12-09");
  const expected = closes.slice(2).map(k => nhlClv("away", 0.67, 0.67 - k));
  const mean = expected.reduce((a, b) => a + b, 0) / 10;
  assert.equal(s.clv.bets, 12);
  assert.equal(s.clv.last10.bets, 10);
  assert.ok(Math.abs(s.clv.last10.average! - Math.round(mean * 1000) / 1000) < 1e-9);
  assert.equal(s.clv.last10.beatClose, expected.filter(v => v > 0).length);
  assert.equal(s.clv.last10.averagePp, null);
  assert.ok(s.clv.last10.average! > s.clv.average!, "dropping the two oldest -20 point bets lifts the rolling average");
});
