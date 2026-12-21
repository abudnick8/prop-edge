import test from "node:test";
import assert from "node:assert/strict";
import {
  BREAK_EVEN_110, MODEL_V2_VERSION, beforeKickoff, edgeLadder, empiricalExceed, gradeSide, phi, projectV2, replaySummary,
  rrec, v2LogFields, v2Side, weightedMedian, type ReplayItem, type V2Game,
} from "../shared/nfl-prop-model-v2";
import { propLogEntry } from "../shared/nfl-prop-rules";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EvidenceStore } from "./pick-evidence";
import { publishBoard } from "./official-board";
import {
  buildLiveContext, easternToIso, indexReplayData, liveOppFactor, oppFactor, parseCsvLine, rebuildOne,
  type SchedGame, type WeeklyRow,
} from "./nfl-prop-replay";

const DAY = 86400_000;
const KICK = "2026-12-20T18:00:00.000Z";
const game = (daysBefore: number, st: Record<string, number>): V2Game => ({ date: new Date(Date.parse(KICK) - daysBefore * DAY).toISOString(), stats: st });
const recLog = (vals: number[]) => vals.map((v, i) => game(7 * (i + 1), { receivingYards: v, receptions: Math.round(v / 12) }));
const base = (log: V2Game[], over: Record<string, any> = {}) => ({ market: "Rec Yds O/U", line: 55.5, overBookPct: 50, kickoff: KICK, log, ...over });

// ── Distribution math ──
test("distribution: phi, weighted median, symmetric data near 50% at the median", () => {
  assert.ok(Math.abs(phi(0) - 0.5) < 1e-6);
  assert.ok(Math.abs(phi(1.96) - 0.975) < 1e-3);
  assert.equal(weightedMedian([1, 2, 3, 4, 100]), 3);
  assert.equal(weightedMedian([10, 20], [3, 1]), 10);
  const sym = [40, 45, 50, 55, 60, 65, 70];
  const w = sym.map(() => 1 / sym.length);
  assert.ok(Math.abs(empiricalExceed(sym, w, 55, 5) - 0.5) < 0.02);
});

test("distribution: right-skewed data gives under 50% to clear the mean (normal-around-mean would say 50%)", () => {
  const skew = [20, 25, 30, 32, 35, 38, 40, 120, 140];
  const w = skew.map(() => 1 / skew.length);
  const mean = skew.reduce((a, b) => a + b, 0) / skew.length;
  assert.ok(empiricalExceed(skew, w, mean, 6) < 0.4);
});

test("distribution: receptions are discrete (a 4.5 line counts 5+ catches only)", () => {
  const vals = [3, 4, 4, 5, 6, 4, 3];
  const w = vals.map(() => 1 / vals.length);
  const p = empiricalExceed(vals, w, 4.5, 0.5, true);
  assert.ok(p > 0.15 && p < 0.45, String(p));
});

// ── No lookahead ──
test("no lookahead: games on or after kickoff (and within 3h) are excluded", () => {
  const log = recLog([50, 60, 70, 40, 55, 65]);
  const after = [...log, game(-1, { receivingYards: 300 }), game(0, { receivingYards: 300 }), game(1 / 24, { receivingYards: 300 })];
  assert.equal(beforeKickoff(after, KICK).length, log.length);
  assert.deepEqual(projectV2(base(after)), projectV2(base(log)));
});

test("no lookahead: opponent factor ignores games after kickoff", () => {
  const sched = new Map<string, SchedGame>();
  const weekly: WeeklyRow[] = [];
  const mk = (id: string, kickoff: string, home: string, away: string) => sched.set(id, { id, season: 2026, week: 1, kickoff, home, away, spreadHome: 3, total: 44, roof: "outdoors", temp: null, wind: null });
  for (let i = 0; i < 8; i++) {
    const k = new Date(Date.parse(KICK) - (i + 1) * 7 * DAY).toISOString();
    mk(`g${i}`, k, "CHI", `T${i}`); mk(`h${i}`, k, "DAL", `U${i}`);
    weekly.push({ id: `wr${i}`, name: `x${i}`, team: `T${i}`, opp: "CHI", pos: "WR", gameId: `g${i}`, season: 2026, stats: { receivingYards: 100 } });
    weekly.push({ id: `wd${i}`, name: `y${i}`, team: `U${i}`, opp: "DAL", pos: "WR", gameId: `h${i}`, season: 2026, stats: { receivingYards: 50 } });
  }
  const before = oppFactor(indexReplayData(sched, weekly), "CHI", "Rec Yds O/U", "WR", KICK, 2026);
  mk("late", new Date(Date.parse(KICK) + DAY).toISOString(), "CHI", "ZZ");
  weekly.push({ id: "late", name: "late", team: "ZZ", opp: "CHI", pos: "WR", gameId: "late", season: 2026, stats: { receivingYards: 900 } });
  const data = indexReplayData(sched, weekly);
  assert.ok(before != null && Math.abs(before - 100 / 75) < 1e-9);
  assert.equal(oppFactor(data, "CHI", "Rec Yds O/U", "WR", KICK, 2026), before);
  const live = buildLiveContext(data, 2026, Date.parse(KICK));
  assert.ok(Math.abs(liveOppFactor(live, "CHI", "Rec Yds O/U", "x0")! - before!) < 1e-9);
});

test("projection: too few games returns null; v2 has its own version tag", () => {
  assert.equal(projectV2(base(recLog([50, 60]))), null);
  const v = projectV2(base(recLog([50, 60, 70, 40, 55, 65])))!;
  assert.equal(v.modelVersion, MODEL_V2_VERSION);
  assert.ok(v.edge <= 15 && v.modelPct >= 15 && v.modelPct <= 85);
});

test("projection: tougher opponent and a low total lower the Over probability", () => {
  const log = recLog([50, 60, 70, 40, 55, 65, 58, 52]);
  const plain = projectV2(base(log))!;
  const hard = projectV2(base(log, { oppFactor: 0.7, total: 36, teamSpread: -7 }))!;
  const over = (r: any) => r.pickSide === "Over" ? r.modelPct : 100 - r.modelPct;
  assert.ok(over(hard) < over(plain));
});

test("v2Side: same calibration as v1 (half shrink, capped edge)", () => {
  assert.deepEqual(v2Side(70, 50), { pickSide: "Over", modelPct: 60, bookPct: 50, edge: 10 });
  assert.deepEqual(v2Side(10, 50), { pickSide: "Under", modelPct: 65, bookPct: 50, edge: 15 });
});

// ── Log entries ──
test("log: v1 fields are unchanged with the v2 shadow extra; existing entries get no v2 fields", () => {
  const r = { playerName: "Adams", team: "GB", opponent: "CHI", market: "Rec Yds O/U", line: 55.5, pickSide: "Over", modelPct: 59, bookPct: 52, edge: 7, confidence: "Medium", lastNGames: [60, 50], gameTime: KICK, priceAmerican: -115, onDraftKings: true };
  const ctx = { key: "k", espnId: "1", seasonAvg: 55, now: "2026-12-19T00:00:00.000Z" };
  const v2 = projectV2(base(recLog([50, 60, 70, 40, 55, 65])));
  const plain = propLogEntry(r, undefined, ctx);
  const shadow = propLogEntry(r, undefined, { ...ctx, extra: v2LogFields(v2) });
  for (const k of Object.keys(plain)) assert.deepEqual(shadow[k], plain[k], k);
  assert.equal(shadow.modelVersion, "v1-l5");
  assert.equal(shadow.v2ModelVersion, "v2-shadow");
  assert.equal(shadow.v2PickSide, v2!.pickSide);
  // Existing graded entry: untouched. Existing complete pending entry: untouched (byte-identical).
  const gradedPrev = { ...plain, result: "win", actual: 70 };
  assert.equal(propLogEntry(r, gradedPrev, { ...ctx, extra: v2LogFields(v2) }), null);
  const before = JSON.stringify(plain);
  assert.equal(propLogEntry(r, plain, { ...ctx, extra: v2LogFields(v2) }), null);
  assert.equal(JSON.stringify(plain), before);
  assert.deepEqual(v2LogFields(null), { v2ModelVersion: "v2-shadow", v2PickSide: null, v2ModelPct: null, v2Edge: null, v2Median: null });
});

// ── Gate math ──
const item = (o: Partial<ReplayItem>): ReplayItem => ({ market: "Rec Yds O/U", line: 50.5, actual: 60, v1Side: "Over", v1Edge: 6, v1Result: "win", v2Side: "Over", v2Edge: 6, ...o });
test("gates: break-even, per-side gates, edge ladder", () => {
  assert.equal(BREAK_EVEN_110, 52.4);
  assert.equal(gradeSide("Over", 50.5, 60), "win");
  assert.equal(gradeSide("Under", 50.5, 60), "loss");
  assert.equal(gradeSide("Over", 50, 50), "push");
  const r = rrec([{ result: "win" }, { result: "loss" }, { result: "win", price: 150 }]);
  assert.deepEqual([r.w, r.l, r.pct, r.units], [2, 1, 66.7, 1.41]);
  const bucket = (b: string, w: number, l: number) => ({ bucket: b, rec: rrec([...Array(w).fill({ result: "win" }), ...Array(l).fill({ result: "loss" })]) });
  assert.equal(edgeLadder([bucket("a", 10, 10), bucket("b", 12, 8), bucket("c", 3, 0)]).pass, true);
  assert.equal(edgeLadder([bucket("a", 12, 8), bucket("b", 10, 10)]).pass, false);
  assert.equal(edgeLadder([bucket("a", 12, 8)]).pass, false); // one usable bucket is not enough

  const items: ReplayItem[] = [
    ...Array.from({ length: 6 }, () => item({ actual: 60 })), // v2 Over wins
    ...Array.from({ length: 4 }, () => item({ actual: 40, v1Result: "loss" })), // v2 Over losses
    ...Array.from({ length: 3 }, () => item({ v2Side: "Under", actual: 40, v1Result: "loss" })), // v2 Under wins
    item({ v2Side: "Under", actual: 60, v2Edge: 2 }), // not a play (edge < 5)
    item({ v2Side: null, v2Edge: null }), // not rebuilt
  ];
  const s = replaySummary(items);
  assert.equal(s.counts.graded, 15);
  assert.equal(s.counts.rebuilt, 14);
  assert.equal(s.counts.v2Plays, 13);
  assert.deepEqual([s.v2Plays.w, s.v2Plays.l], [9, 4]);
  assert.equal(s.gates.overs.pct, 60);
  assert.equal(s.gates.overs.pass, true);
  assert.equal(s.gates.unders.pct, 100);
  assert.equal(s.gates.edgeLadder.pass, false);
  assert.equal(s.allGatesPass, false);
  const ou = s.byMarketSide.find(m => m.key === "Rec Yds O/U|Under")!;
  assert.equal(ou.label, "Rec Yds Under");
  assert.deepEqual([ou.v2.w, ou.v2.l, ou.v2Plays.w], [3, 1, 3]);
  // Aggregates only: no player names or per-pick rows in the summary.
  assert.ok(!JSON.stringify(s).includes("playerName"));
});

// ── Parsing and rebuild ──
test("csv and time parsing", () => {
  assert.deepEqual(parseCsvLine('a,"b,c",,"d ""q"""'), ["a", "b,c", "", 'd "q"']);
  assert.equal(easternToIso("2026-12-20", "13:00"), "2026-12-20T18:00:00.000Z");
  assert.equal(easternToIso("2026-09-13", "20:20"), "2026-09-14T00:20:00.000Z");
});

test("rebuildOne: rebuilds from data before kickoff, skips unknown or ambiguous players", () => {
  const sched = new Map<string, SchedGame>();
  const weekly: WeeklyRow[] = [];
  for (let i = 0; i < 6; i++) {
    const id = `g${i}`;
    sched.set(id, { id, season: 2026, week: 10 + i, kickoff: new Date(Date.parse(KICK) - (6 - i) * 7 * DAY).toISOString(), home: "GB", away: `O${i}`, spreadHome: 3, total: 45, roof: "outdoors", temp: null, wind: null });
    weekly.push({ id: "p1", name: "davante adams", team: "GB", opp: `O${i}`, pos: "WR", gameId: id, season: 2026, stats: { receivingYards: 50 + i * 5, receptions: 5 } });
  }
  sched.set("now", { id: "now", season: 2026, week: 16, kickoff: KICK, home: "GB", away: "CHI", spreadHome: 3, total: 45, roof: "outdoors", temp: null, wind: null });
  weekly.push({ id: "p1", name: "davante adams", team: "GB", opp: "CHI", pos: "WR", gameId: "now", season: 2026, stats: { receivingYards: 200, receptions: 12 } });
  const data = indexReplayData(sched, weekly);
  const p = { playerName: "Davante Adams", team: "GB", opponent: "CHI", market: "Rec Yds O/U", line: 55.5, pickSide: "Over", bookPct: 52, edge: 7, gameTime: KICK, result: "win", actual: 200 };
  const r = rebuildOne(p, data);
  assert.ok(r.item, r.skip);
  // Same as projecting on the six earlier games only (the 200-yard game is the one being predicted).
  const v = projectV2({ market: "Rec Yds O/U", line: 55.5, overBookPct: 52, kickoff: KICK, log: weekly.slice(0, 6).map(w => ({ date: sched.get(w.gameId)!.kickoff, stats: w.stats })), teamSpread: -3, total: 45, weather: { roof: "outdoors", windMph: null, tempF: null }, oppFactor: null })!;
  assert.equal(r.item!.v2Side, v.pickSide);
  assert.equal(r.item!.v2Edge, v.edge);
  assert.equal(rebuildOne({ ...p, playerName: "Nobody" }, data).skip, "player not found");
  assert.equal(rebuildOne({ ...p, result: "pending" }, data).skip, "not graded");
});

test("board: v1 drives picks; v2 shadow fields don't change the board or the saved original", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ciq-v2-shadow-"));
  try {
    const kick = new Date(Date.now() + 6 * 3600_000).toISOString();
    const row = (extra: Record<string, any> = {}) => ({ id: "a", playerName: "Adams", team: "GB", opponent: "CHI", market: "Receptions O/U", line: 5.5, pickSide: "Over",
      bookPct: 52, modelPct: 60, edge: 8, confidence: "Medium", lastNGames: [6, 4, 7, 5, 8], gameTime: kick, homeAway: "home", onDraftKings: true, priceAmerican: -115, notes: "", ...extra });
    const feed = (rows: any[]) => ({ props: { rows }, propsGraded: { total: { w: 0, l: 0, pct: null }, byMarketSide: null } });
    const t0 = Date.now();
    const s1 = new EvidenceStore(dir), first = await publishBoard(feed([row()]), s1, new Map(), t0);
    const saved = first.bets.find((b: any) => b.source === "NFL Prop")!;
    const before = JSON.stringify(await s1.get(saved.permanentId!));
    const dir2 = await mkdtemp(join(tmpdir(), "ciq-v2-shadow-b-"));
    try {
      const s2 = new EvidenceStore(dir2);
      // v2 disagrees (Under) but must not matter.
      const other = await publishBoard(feed([row({ ...v2LogFields({ pickSide: "Under", modelPct: 70, edge: 18, median: 3 } as any) })]), s2, new Map(), t0);
      const b2 = other.bets.find((b: any) => b.source === "NFL Prop")!;
      assert.equal(b2.pick, saved.pick);
      assert.equal(b2.odds, saved.odds);
      assert.equal(b2.tier, saved.tier);
    } finally { await rm(dir2, { recursive: true, force: true }); }
    await publishBoard(feed([row()]), s1, new Map(), t0 + 60_000);
    assert.equal(JSON.stringify(await s1.get(saved.permanentId!)), before);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
