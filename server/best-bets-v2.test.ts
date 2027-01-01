import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildBestBets, TIER_ORDER, type BestBet } from "../shared/best-bets-board";
import { pregameGate, PREGAME_MIN_BETS } from "../shared/strategy-evidence";
import {
  PULL_TEXT, breakEvenPct, capPerGame, cardCategory, passText, priceCheckFor, pullDecision, recOf,
  returnsFromTracking, shadowSummary, sourceBelowMinimum, stakeFor, strongEligible, unitsFor, v2Enabled,
  type ShadowRow,
} from "../shared/best-bets-v2";
import { applyV2, ShadowLog, pullCompare } from "./best-bets-v2-server";
import { EvidenceStore } from "./pick-evidence";
import { publishBoard } from "./official-board";

const kick = () => new Date(Date.now() + 3 * 3600_000).toISOString();
// Unblocked control: a 20-point gap on the NFL moneyline.
const game = (gameTime = kick()) => ({
  id: "lm-nfl-1", sport: "nfl", awayTeam: "Denver Broncos", homeTeam: "Las Vegas Raiders", gameTime, status: "scheduled",
  moneyline: { awayCurrent: -150, homeCurrent: 130, awayPublic: 60, homePublic: 40, awayMoney:80 },
  spread: { current: -3, awayPublic: 60, homePublic: 40 },
  total: { current: 44.5, overPublic: 50, underPublic: 50 },
});
const strat = (pregame?: any) => ({ id: "nfl-ml-sharp15", w: 120, l: 80, n: 200, units: 18.4, roi: 9.2, pregame });
const plays = (n: number, win = true) => Array.from({ length: n }, () => ({ result: (win ? 1 : -1) as 1 | -1, units: win ? 0.9 : -1 }));
const data = (pregame?: any, g = game()) => ({ fade: { verifiedStrategies: { strategies: [strat(pregame)] } }, lm: [g] });
const KICK = kick();
test("team comparison adds context after selection without repricing or changing the card",()=>{
  const time=Date.parse("2027-01-01T17:00Z"),g=game("2027-01-02T18:00Z");
  const input=data(pregameGate(plays(PREGAME_MIN_BETS)),g);
  const teams=Array.from({length:32},(_,i)=>({code:"T"+i,name:"Team "+i,games:10,scored:200,allowed:200}));
  Object.assign(teams[0],{name:g.awayTeam,allowed:300});
  Object.assign(teams[1],{name:g.homeTeam,allowed:100});
  const league={sport:"NFL",season:2026,teams,asOf:new Date(time).toISOString(),sources:["ESPN"]};
  const before=buildBestBets(input,false,time);
  for(const rows of [teams,[null]]){
    const matchup={leagues:{NFL:{...league,teams:rows}}};
    const reviewed=buildBestBets({...input,matchup},false,time);
    assert.equal(reviewed[0].matchupDecision?.verdict,rows===teams?"against":"unavailable");
    assert.deepEqual(reviewed.map(({matchupReview,matchupDecision,...rest})=>rest),before);
  }
});
const card = (over: Partial<BestBet> = {}): BestBet => ({
  id: "c1", tier: "Strong", sport: "NFL", source: "NFL Pick of the Week", pick: "Team ML", odds: "-150", matchup: "A @ B",
  gameTime: KICK, reasons: [], link: "/", score: 1, grade: { kind: "pow", market: "ml", side: "away" }, ...over,
});

// ─── Tier rule ─────────────────────────────────────────────────────────────

test("tier rule: Strong needs pregame-verified, 30+ graded, 70%+ and positive units", () => {
  assert.equal(strongEligible({ passed: true, n: 30, w: 21, l: 9, units: 4 }), true);
  assert.equal(strongEligible({ passed: true, n: 29, w: 29, l: 0, units: 20 }), false, "fewer than 30 graded");
  assert.equal(strongEligible({ passed: true, n: 40, w: 27, l: 13, units: 3 }), false, "67.5% is under 70%");
  assert.equal(strongEligible({ passed: true, n: 40, w: 30, l: 10, units: -0.5 }), false, "units must be positive");
  assert.equal(strongEligible({ passed: false, n: 40, w: 35, l: 5, units: 10 }), false, "must pass the pregame check");
  assert.equal(strongEligible(undefined), false);
});

test("tier rule: an unverified strategy card is Tracking, sorted below Lean, with a 0.5u note", () => {
  const bets = buildBestBets(data(pregameGate([])));
  const c = bets.find(b => b.source === "Verified Strategy")!;
  assert.equal(c.tier, "Tracking");
  assert.equal(c.rawTier, "Tracking");
  assert.equal(c.stakeNote, "Tracking: 0.5u max");
  assert.ok(TIER_ORDER.Tracking > TIER_ORDER.Lean && TIER_ORDER.Tracking < TIER_ORDER.Unverified);
  const passed = buildBestBets(data(pregameGate(plays(PREGAME_MIN_BETS)))).find(b => b.source === "Verified Strategy")!;
  assert.equal(passed.tier, "Verified", "a strategy that clears the bar keeps its top tier");
  assert.equal(passed.stakeNote, undefined);
});

test("tier rule: a source under 70% after 30 graded picks cannot be Strong", () => {
  const below = recOf([...Array(18).fill({ odds: "-150", result: "won" }), ...Array(12).fill({ odds: "-150", result: "lost" })]);
  assert.equal(below.pct, 60);
  assert.equal(sourceBelowMinimum(below), true);
  assert.equal(sourceBelowMinimum(recOf(Array(10).fill({ odds: "-150", result: "lost" }))), false, "not enough picks to judge");
  const pow = { week: 16, primary: { matchup: "A @ B", pickTeam: "A", grade: "A", awayTeam: "A", homeTeam: "B", moneyline: -150, gameTime: kick() } };
  const strong = buildBestBets({ pow, lm: [] });
  const byCategory = { "nfl-pow": below };
  const tracked = buildBestBets({ pow, lm: [], track: { byCategory } });
  const a = strong.find(b => b.source === "NFL Pick of the Week"), b = tracked.find(b => b.source === "NFL Pick of the Week");
  assert.equal(a!.tier, "Strong");
  assert.equal(b!.tier, "Tracking");
});

// ─── Originals stay unchanged ──────────────────────────────────────────────

test("originals: a card saved under the old tier keeps its tier, ID, price and record byte-identical", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ciq-v2-originals-"));
  try {
    const store = new EvidenceStore(dir);
    const g = game();
    // First capture: the strategy passed its pregame check, so the card is saved as Verified.
    const first = await publishBoard(data(pregameGate(plays(PREGAME_MIN_BETS)), g), store, new Map(), Date.now());
    const saved = first.logged.find(b => b.source === "Verified Strategy")!;
    assert.equal(saved.tier, "Verified");
    const before = JSON.stringify(await store.get(saved.permanentId!));
    const day = JSON.stringify(await store.day(JSON.parse(before).day));
    // Later the evidence no longer clears the new bar: new cards would be Tracking.
    const later = await publishBoard(data(pregameGate([]), g), store, new Map(), Date.now() + 60_000);
    const held = later.logged.find(b => b.permanentId === saved.permanentId)!;
    assert.ok(held, "the original is still held on the board");
    assert.equal(held.tier, "Verified", "held card keeps its saved tier");
    assert.equal(held.rawTier, saved.rawTier, "Track Record still reports it by its starting tier");
    assert.equal(held.odds, saved.odds);
    assert.equal(JSON.stringify(await store.get(saved.permanentId!)), before, "saved original is byte-identical");
    assert.equal(JSON.stringify(await store.day(JSON.parse(before).day)), day, "the day's originals are byte-identical");
    // Turning BEST_BETS_V2 on does not touch it either.
    const v2 = await publishBoard(data(pregameGate([]), g), store, new Map(), Date.now() + 120_000, undefined, null, { byCategory: {} });
    assert.equal(v2.logged.find(b => b.permanentId === saved.permanentId)!.tier, "Verified");
    assert.equal(JSON.stringify(await store.get(saved.permanentId!)), before);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// ─── Break-even math ───────────────────────────────────────────────────────

test("break-even math", () => {
  assert.equal(breakEvenPct(-245).toFixed(1), "71.0");
  assert.equal(breakEvenPct(114).toFixed(1), "46.7");
  assert.equal(breakEvenPct(-110).toFixed(1), "52.4");
  assert.equal(breakEvenPct(100).toFixed(1), "50.0");
  assert.equal(unitsFor("-245", "won").toFixed(3), "0.408");
  assert.equal(unitsFor("+114", "won"), 1.14);
  assert.equal(unitsFor("-150", "lost"), -1);
  assert.equal(unitsFor("-150", "push"), 0);
  const pc = priceCheckFor("-245", "ml", { pct: 62, basis: "40 graded", n: 40 });
  assert.equal(pc.breakEven!.toFixed(1), "71.0");
  assert.match(pc.text, /Break-even 71\.0% · strategy hits 62\.0% \(40 graded\)/);
  const tot = priceCheckFor(undefined, "total", { pct: 55, basis: "archive", n: 200 });
  assert.equal(tot.assumedPrice, true, "spreads and totals with no saved price use -110");
  assert.equal(tot.breakEven!.toFixed(1), "52.4");
});

test("every built card carries a break-even line", () => {
  const bets = buildBestBets(data(pregameGate([])));
  for (const b of bets.filter(b => b.odds || b.grade?.market === "spread" || b.grade?.market === "total")) assert.match(b.priceCheck!.text, /Break-even/);
});

// ─── PASS gate ─────────────────────────────────────────────────────────────

test("PASS gate: BET only when the hit rate beats break-even by 2 points", () => {
  assert.equal(priceCheckFor("-150", "ml", { pct: 62.1, basis: "x", n: 40 }).verdict, "BET", "62.1 vs 60.0 is +2.1");
  assert.equal(priceCheckFor("-150", "ml", { pct: 61.9, basis: "x", n: 40 }).verdict, "PASS", "61.9 vs 60.0 is +1.9");
  const pc = priceCheckFor("-220", "ml", { pct: 62, basis: "x", n: 40 });
  assert.equal(passText(pc), "PASS: price too short (needs 69%, strategy hits 62%)");
  const [gated] = applyV2([card({ odds: "-220", priceCheck: pc })]);
  assert.equal(gated.priceGate, "PASS");
  assert.equal(gated.tier, "Tracking");
  assert.equal(gated.howTo, "PASS: price too short (needs 69%, strategy hits 62%)");
  const [ok] = applyV2([card({ odds: "-150", priceCheck: priceCheckFor("-150", "ml", { pct: 70, basis: "x", n: 40 }) })]);
  assert.equal(ok.priceGate, undefined);
  assert.equal(ok.tier, "Strong", "favorites stay the default side when the price clears");
});

test("V2 flag defaults off", () => {
  assert.equal(v2Enabled({}), false);
  assert.equal(v2Enabled({ BEST_BETS_V2: "false" }), false);
  assert.equal(v2Enabled({ BEST_BETS_V2: "true" }), true);
});

// ─── Stake rules ───────────────────────────────────────────────────────────

test("stake rules: -400 or shorter is a parlay leg or 0.25u; Tracking 0.5u; max 1u per game", () => {
  assert.deepEqual(stakeFor({ tier: "Strong", odds: "-400" }, true), { units: 0.25, note: "Parlay leg or 0.25u" });
  assert.deepEqual(stakeFor({ tier: "Strong", odds: "-450" }, true), { units: 0.25, note: "Parlay leg or 0.25u" });
  assert.deepEqual(stakeFor({ tier: "Strong", odds: "-399" }, true), { units: 1, note: null });
  assert.deepEqual(stakeFor({ tier: "Strong", odds: "-450" }, false), { units: 1, note: null }, "heavy-price note only with BEST_BETS_V2");
  assert.deepEqual(stakeFor({ tier: "Tracking", odds: "-150" }, false), { units: 0.5, note: "Tracking: 0.5u max" });
  const capped = capPerGame([card({ id: "a" , stakeUnits: 1 }), card({ id: "b", stakeUnits: 1 }), card({ id: "c", matchup: "C @ D", stakeUnits: 1 })]);
  assert.equal(capped[0].stakeUnits! + capped[1].stakeUnits!, 1);
  assert.match(capped[0].stakeNote!, /Max 1u across this game/);
  assert.equal(capped[2].stakeUnits, 1);
  const v2 = applyV2([card({ id: "a", odds: "-150" }), card({ id: "b", odds: "-130", pick: "Other" })]);
  assert.ok(v2.reduce((s, c) => s + (c.stakeUnits ?? 1), 0) <= 1.0001);
});

// ─── Pull rules ────────────────────────────────────────────────────────────

test("pull rules: red only for injury, price past break-even, or a model flip with margin", () => {
  const injury = pullDecision({ injury: "the prop is no longer posted (player ruled out or market pulled)" });
  assert.equal(injury.red, true);
  assert.ok(injury.text.includes(PULL_TEXT));
  assert.equal(PULL_TEXT, "If not bet yet: pass. If already bet: hold to grade, or sell/hedge if your book offers a cash-out");
  assert.equal(pullDecision({ currentPrice: -250, hitPct: 65 }).red, true, "-250 needs 71.4%");
  assert.equal(pullDecision({ currentPrice: -160, hitPct: 65 }).red, false);
  const flip = pullDecision({ flip: { pick: "Raiders ML", marginPct: 3 } });
  assert.equal(flip.red, true);
  assert.match(flip.text, /Switching to Raiders ML\.$/);
  assert.equal(pullDecision({ flip: { pick: "Raiders ML", marginPct: 1 } }).red, false, "a thin flip is not enough");
  const wobble = pullDecision({ oldReason: "the signal no longer fires at the current line" });
  assert.equal(wobble.red, false, "split wobble alone does not pull a card");
  const rows = pullCompare([card({ permanentId: "p1", status: { state: "not_recommended", text: "x", since: "", reason: "the signal no longer fires at the current line" } as any })], [], {});
  assert.equal(rows[0].old.state, "not_recommended");
  assert.equal(rows[0].next.red, false);
});

// ─── Categories, private Tracking and auto-return ──────────────────────────

test("item 4 groups go to private Tracking under V2 and return at 30+ graded, 70%+, positive units", () => {
  const nhl = card({ sport: "NHL", source: "Verified Strategy", odds: "-240", pick: "Bruins +1.5", grade: { kind: "team", market: "spread", side: "home" } });
  assert.equal(cardCategory(nhl).key, "nhl-plus15-heavy");
  assert.equal(cardCategory({ ...nhl, odds: "-180" }).key, "nhl-plus15");
  assert.equal(cardCategory(card({ sport: "NBA", source: "Verified Strategy", grade: { market: "total" } })).key, "nba-strategy-total");
  assert.equal(cardCategory(card({ sport: "NFL", source: "Verified Strategy", grade: { market: "ml" } })).key, "nfl-strategy-ml");
  const [priv] = applyV2([nhl]);
  assert.equal(priv.privateTracking, true);
  assert.equal(priv.tier, "Tracking");
  const good = recOf([...Array(24).fill({ odds: "-240", result: "won" }), ...Array(6).fill({ odds: "-240", result: "lost" })]);
  assert.equal(good.pct, 80);
  assert.equal(returnsFromTracking(good), good.units > 0);
  const won = recOf([...Array(27).fill({ odds: "-150", result: "won" }), ...Array(3).fill({ odds: "-150", result: "lost" })]);
  assert.equal(returnsFromTracking(won), true);
  const [back] = applyV2([{ ...nhl, priceCheck: priceCheckFor("-240", "spread", { pct: 90, basis: "x", n: 30 }) }], { byCategory: { "nhl-plus15-heavy": won } });
  assert.equal(back.privateTracking, undefined, "returned to the public board");
});

test("private Tracking cards are logged but not shown publicly", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ciq-v2-private-"));
  try {
    const store = new EvidenceStore(dir);
    const nba = { id: "lm-nba-1", sport: "nba", awayTeam: "Boston Celtics", homeTeam: "New York Knicks", gameTime: kick(), status: "scheduled",
      moneyline: { awayCurrent: -150, homeCurrent: 130, awayPublic: 85, homePublic: 15 }, spread: { current: -3.5, awayPublic: 60, homePublic: 40 }, total: { current: 220.5, overPublic: 50, underPublic: 50 } };
    const d = { fade: { verifiedStrategies: { strategies: [{ id: "nba-ml-sharp15", w: 60, l: 40, n: 100, units: 5, roi: 5, pregame: pregameGate([]) }] } }, lm: [nba, game()] };
    const out = await publishBoard(d, store, new Map(), Date.now(), undefined, null, { byCategory: {} });
    const priv = out.bets.filter(b => b.privateTracking);
    assert.ok(priv.length > 0, "the NBA and NFL strategy MLs are private");
    for (const b of priv) assert.ok(["nba-strategy-ml", "nba-strategy-total", "nfl-strategy-ml", "nhl-plus15-heavy"].includes(b.category!));
    assert.ok(out.logged.some(b => b.privateTracking), "private cards are still logged");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// ─── Shadow model ──────────────────────────────────────────────────────────

test("shadow log records the model side next to the NBA strategy pick and grades both", async () => {
  const saved: ShadowRow[][] = [];
  const model = () => ({ leg: (l: any) => ({ chance: l.side === "home" ? 0.62 : 0.38 }) });
  const log = new ShadowLog(r => saved.push(r), model as any);
  const t = Date.now() + 3600_000;
  const g = { id: "g1", sport: "NBA", awayTeam: "A", homeTeam: "B", gameTime: new Date(t).toISOString(), moneyline: { awayCurrent: 140, homeCurrent: -160 }, spread: { current: 3.5 }, total: { current: 220 } };
  const strategyCard = card({ sport: "NBA", source: "Verified Strategy", pick: "A ML", odds: "+140", grade: { kind: "team", gameId: "g1", market: "ml", side: "away", line: null } });
  assert.equal(log.observe({ lm: [g] }, [strategyCard], Date.now()), 1);
  assert.equal(log.observe({ lm: [g] }, [strategyCard], Date.now()), 0, "first capture is kept");
  const row = log.rows[0];
  assert.equal(row.pick, "B ML");
  assert.equal(row.strategy!.pick, "A ML");
  await log.grade({ lm: [{ ...g, finalScore: { away: 100, home: 110 } }] }, undefined, t + 4 * 3600_000);
  assert.equal(log.rows[0].result, "won");
  assert.equal(log.rows[0].strategy!.result, "lost");
  assert.ok(saved.length >= 2);
});

test("shadow summary promotes only after 14 days when it beats on win rate and units", () => {
  const mk = (i: number, res: "won" | "lost", sres: "won" | "lost"): ShadowRow => ({
    key: `k${i}`, date: `2026-12-${String(1 + (i % 14)).padStart(2, "0")}`, sport: "NBA", gameId: `g${i}`, matchup: "A @ B", gameTime: "", market: "ml", side: "home",
    line: null, price: -120, modelPct: 60, breakEven: 54.5, margin: 5.5, strategy: { pick: "A ML", side: "away", line: null, price: 110, result: sres },
    pick: "B ML", capturedAt: "", result: res,
  });
  const rows = [...Array.from({ length: 14 }, (_, i) => mk(i, i < 10 ? "won" : "lost", i < 6 ? "won" : "lost"))];
  const s = shadowSummary(rows, "NBA", "2026-12-14");
  assert.equal(s.complete, true);
  assert.equal(s.beats, (s.shadow.pct ?? 0) > (s.strategy.pct ?? 0) && s.shadow.units > s.strategy.units);
  assert.equal(shadowSummary(rows, "NBA", "2026-12-10").beats, false, "window not finished");
  const promoted = applyV2([card({ sport: "NBA", source: "Verified Strategy", grade: { kind: "team", market: "ml" } })], { byCategory: {}, shadow: { NBA: { ...s, beats: true } } });
  assert.equal(promoted[0].privateTracking, true);
});
