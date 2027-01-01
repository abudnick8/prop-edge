import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EvidenceStore } from "./pick-evidence";
import { publishBoard, LOCK_LIVE_AT } from "./official-board";
import { lockBoard, statusText, isRed, switchKey, type HeldOriginal, type LockState } from "../shared/board-lock";
import type { BestBet } from "../shared/best-bets-board";

const MIN = 60_000, HOUR = 3600_000;
const kickMs = Date.now() + 6 * HOUR;
const kick = new Date(kickMs).toISOString();
const row = (id: string, player: string, side: "Over" | "Under", line: number, edge: number, fixture = "fx-1") => ({
  id, fixtureId: fixture, playerName: player, pickSide: side, line, market: "Receptions O/U", edge, confidence: "Strong",
  modelPct: 60, bookPct: 52, team: `${player} Club`, opponent: `${player} Rival`, gameTime: kick, onDraftKings: true, priceAmerican: -115,
});
const feed = (...rows: any[]) => ({ props: { rows }, propsGraded: { total: { w: 0, l: 0, pct: null } } });
const props = (bets: BestBet[]) => bets.filter(b => b.source === "NFL Prop");
const names = (bets: BestBet[]) => props(bets).map(b => b.pick.split(" ")[0]).sort();
const byName = (bets: BestBet[], n: string) => props(bets).find(b => b.pick.startsWith(n))!;

test("NFL props stay on the board until the game is over; red only when no longer recommended", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ciq-lock-"));
  try {
    const store = new EvidenceStore(dir);
    const states = new Map<string, Exclude<LockState, "started">>();
    const t0 = Date.now();

    // Shown: Adams and Brown.
    let b = (await publishBoard(feed(row("a", "Adams", "Over", 64.5, 8), row("b", "Brown", "Over", 50.5, 7)), store, states, t0)).bets;
    assert.deepEqual(names(b), ["Adams", "Brown"]);
    assert.ok(props(b).every(x => x.status?.state === "recommended" && x.permanentId));
    const adamsId = byName(b, "Adams").permanentId;

    // Carter now ranks first. Brown still qualifies, so nothing switches.
    b = (await publishBoard(feed(row("c", "Carter", "Over", 70.5, 9), row("a", "Adams", "Over", 64.5, 8), row("b", "Brown", "Over", 50.5, 7)), store, states, t0 + MIN)).bets;
    assert.deepEqual(names(b), ["Adams", "Brown"]);
    assert.equal(byName(b, "Brown").status?.state, "recommended");

    // Brown's edge falls to 3%: red, slot opens, Carter replaces him; the line move on Adams is noted, saved line kept.
    const moved = {...row("a", "Adams", "Over", 66.5, 8), modelPct: 52, priceAmerican: -118};
    b = (await publishBoard(feed(row("c", "Carter", "Over", 70.5, 9), moved, row("b", "Brown", "Over", 50.5, 3)), store, states, t0 + 2 * MIN)).bets;
    assert.deepEqual(names(b), ["Adams", "Brown", "Carter"]);
    const brown = byName(b, "Brown");
    assert.equal(brown.status?.state, "not_recommended");
    assert.match(brown.status!.text, /^Not recommended anymore: edge fell to 3\.0%, under 5%\. If not bet yet: PASS\. If already bet: HOLD\./);
    assert.match(brown.status!.text, /Tracking Carter Over 70\.5 Receptions\. No verified switch/);
    assert.match(byName(b, "Carter").status!.text, /Replaces Brown Over 50\.5 Receptions, which is no longer recommended\./);
    assert.equal(byName(b, "Adams").pick, "Adams Over 64.5 Receptions");
    assert.equal(byName(b, "Adams").edge?.model, 60, "do not show the 66.5 projection against 64.5");
    assert.equal(byName(b, "Adams").odds, "-115");
    assert.match(byName(b, "Adams").status!.text, /Now Adams Over 66\.5 Receptions/);
    assert.equal(byName(b, "Adams").permanentId, adamsId);

    // Adams flips to the Under: red "switched" with the new side named. Brown comes back: recommended again.
    b = (await publishBoard(feed(row("c", "Carter", "Over", 70.5, 9), row("a2", "Adams", "Under", 64.5, 8), row("b", "Brown", "Over", 50.5, 6)), store, states, t0 + 3 * MIN)).bets;
    const adams = props(b).filter(x => x.pick.startsWith("Adams"));
    const over = adams.find(x => x.pick.includes("Over"))!;
    assert.equal(over.status?.state, "switched");
    assert.match(over.status!.text, /model now leans Adams Under 64\.5 Receptions\. If not bet yet: PASS\..*HOLD.*No verified switch/);
    assert.doesNotMatch(over.status!.text,/sell|hedge|bet .* instead/i);
    assert.equal(byName(b, "Brown").status?.state, "recommended");
    assert.ok(!adams.some(x => x.pick.includes("Under")), "no open slot: Brown and Carter are active");

    // Restart (fresh state map): the same held cards are rebuilt from the saved originals.
    const again = (await publishBoard(feed(row("c", "Carter", "Over", 70.5, 9), row("a2", "Adams", "Under", 64.5, 8), row("b", "Brown", "Over", 50.5, 6)), store, new Map(), t0 + 4 * MIN)).bets;
    assert.deepEqual(props(again).map(x => [x.pick, x.status?.state]).sort(), props(b).map(x => [x.pick, x.status?.state]).sort());

    // Game started and the feed dropped the props: cards stay, locked with their last pregame status.
    b = (await publishBoard(feed(), store, states, kickMs + MIN)).bets;
    assert.deepEqual(names(b), ["Adams", "Brown", "Carter"]);
    assert.ok(props(b).every(x => x.status?.state === "started"));
    assert.equal(isRed(byName(b, "Adams").status), true);
    assert.equal(isRed(byName(b, "Carter").status), false);
    assert.match(byName(b, "Adams").status!.text, /^Game started, locked\. Not recommended anymore/);

    // Game over: the cards leave the board.
    b = (await publishBoard(feed(), store, states, kickMs + 4 * HOUR + MIN)).bets;
    assert.equal(props(b).length, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("prop pulled or player ruled out: red with pass and hold wording", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ciq-lock-"));
  try {
    const store = new EvidenceStore(dir), states = new Map();
    await publishBoard(feed(row("a", "Adams", "Over", 64.5, 8)), store, states);
    const b = (await publishBoard(feed(), store, states)).bets;
    assert.equal(b.length, 1);
    assert.equal(b[0].status?.state, "not_recommended");
    assert.match(b[0].status!.text, /prop is no longer posted \(player ruled out or market pulled\)\. If not bet yet: PASS\./);
    // Edge above the 10% trust limit is a PASS under the Prop Rules, with the pull wording.
    const c = (await publishBoard(feed(row("a", "Adams", "Over", 64.5, 14)), store, states)).bets;
    assert.equal(c[0].status!.text, "Not recommended anymore: model too far from the market, likely missing info. If not bet yet: pass. If already bet: hold to grade, or sell/hedge if your book offers a cash-out.");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// ── Team bets: lockBoard directly ────────────────────────────────────────────
const teamHeld = (side: string, over: Partial<HeldOriginal> = {}): HeldOriginal => ({
  id: "bp_" + side.padEnd(64, "0"), event: "lm-1", sport: "NHL", source: "Verified Strategy", pick: side === "away" ? "Visitors ML" : "Hosts ML",
  matchup: "Visitors @ Hosts", market: "ml", side, athlete: null, line: null, priceAmerican: -130, gameTime: kick,
  capturedAt: new Date().toISOString(), day: "2026-12-09",
  card: { id: "vs-lm-1-x", tier: "Verified", sport: "NHL", source: "Verified Strategy", pick: "Visitors ML", reasons: ["r"], link: "/line-movement", score: 5, grade: { kind: "team", gameId: "lm-1", market: "ml", side } },
  ...over,
});
const teamCard = (side: string, id: string | null): any => ({
  bet: { id: `vs-lm-1-${side}`, tier: "Verified", sport: "NHL", source: "Verified Strategy", pick: side === "away" ? "Visitors ML" : "Hosts ML", odds: "-130", reasons: [], link: "/line-movement", score: 3, grade: { kind: "team", gameId: "lm-1", market: "ml", side } },
  id, key: switchKey({ sport: "NHL", event: "lm-1", market: "ml", athlete: null }),
});

test("held cards retain exactly their saved matchup, even when the current comparison changed",()=>{
  const h=teamHeld("away"),live=teamCard("away",h.id);
  live.bet.matchupDecision={verdict:"against",text:"later feed"};
  live.bet.reasons=["why","Matchup: later feed"];
  const read=()=>lockBoard([live],[h],{},Date.now(),new Map()).finish(new Map())[0];
  assert.equal(read().matchupDecision,undefined);
  h.card!.matchupDecision={verdict:"supports",text:"saved"};
  h.card!.reasons=["Matchup: saved"];
  const before=JSON.stringify([h,live]);
  assert.deepEqual(read().matchupDecision,h.card!.matchupDecision);
  assert.deepEqual(read().reasons,["why","Matchup: saved"]);
  assert.equal(JSON.stringify([h,live]),before);
});

test("same-line defense reasons never appear or disappear on a refresh or conflicting insert",()=>{
  const h=teamHeld("away"),live=teamCard("away",h.id);
  live.bet.reasons=["why","Opp. defense rank 3"];
  live.bet.matchupDecision={verdict:"neutral",text:"current"};
  const held=()=>lockBoard([live],[h],{},Date.now(),new Map()).finish(new Map())[0];
  const race=()=>lockBoard([live],[],{},Date.now(),new Map()).finish(new Map([[live,h]]))[0];
  assert.deepEqual(held().reasons,["why"]);
  assert.equal(race().matchupDecision,undefined);
  assert.deepEqual(race().reasons,h.card!.reasons);
  h.card!.reasons=["Opp. defense rank 10"];
  h.card!.matchupDecision={verdict:"supports",text:"original"};
  live.bet.reasons=["why"];
  assert.deepEqual(held().reasons,["why","Opp. defense rank 10"]);
  assert.deepEqual(race().matchupDecision,h.card!.matchupDecision);
  assert.deepEqual(race().reasons,h.card!.reasons);
});

test("team bets: still firing, stopped firing, switched to the other side, final game", () => {
  const h = teamHeld("away"), now = Date.now();
  const fire = lockBoard([teamCard("away", h.id)], [h], {}, now, new Map());
  const s1 = fire.finish(new Map())[0];
  assert.equal(s1.status?.state, "recommended"); assert.equal(s1.permanentId, h.id); assert.equal(s1.odds, "-130");

  const stop = lockBoard([], [h], {}, now, new Map()).finish(new Map())[0];
  assert.equal(stop.status?.state, "not_recommended");
  assert.match(stop.status!.text, /the signal no longer fires at the current line\. If not bet yet: PASS\. If already bet: HOLD\./);
  assert.equal(stop.tier, "Verified", "held card keeps its first-shown card");

  const flip = lockBoard([teamCard("home", "bp_" + "h".padEnd(64, "0"))], [h], {}, now, new Map());
  const out = flip.finish(new Map());
  const heldOut = out.find(x => x.permanentId === h.id)!;
  assert.equal(heldOut.status?.state, "switched");
  assert.match(heldOut.status!.text, /model now leans Hosts ML/);
  assert.equal(flip.allowed.length, 1, "Verified Strategy is not slotted: the new side is shown too");

  const final = lockBoard([], [h], { lm: [{ id: "lm-1", finalScore: "3-2" }] }, now, new Map());
  assert.equal(final.finish(new Map()).length, 0);
});

test("Pick of the Week holds its slot when a new pick ranks higher", () => {
  const pow = teamHeld("away", { source: "NFL Pick of the Week", sport: "NFL" });
  pow.card = { ...pow.card!, source: "NFL Pick of the Week", grade: { kind: "pow", market: "ml", side: "away" } };
  const other: any = { bet: { id: "pow-14-primary", tier: "Strong", sport: "NFL", source: "NFL Pick of the Week", pick: "Lions ML", reasons: [], link: "/endzone", score: 9, grade: { kind: "pow" } },
    id: "bp_" + "l".padEnd(64, "0"), key: "lions" };
  // The held pick still appears in the ranked list (as the runner-up): the new top pick waits for a slot.
  const still: any = { ...teamCard("away", pow.id), bet: { ...teamCard("away", pow.id).bet, source: "NFL Pick of the Week" } };
  const lock = lockBoard([other, still], [pow], {}, Date.now(), new Map());
  assert.equal(lock.allowed.length, 1, "2 slots, 1 held active: one new pick may show");
  const lock2 = lockBoard([other], [pow], {}, Date.now(), new Map());
  assert.equal(lock2.allowed.length, 1, "the held pick dropped out entirely, so it is red and frees its slot");
  const out = lock2.finish(new Map([[other, { ...pow, id: other.id, pick: "Lions ML", capturedAt: new Date().toISOString() }]]));
  assert.match(out.find(x => x.pick === "Lions ML")!.status!.text, /Replaces Visitors ML/);
  assert.match(out.find(x => x.permanentId === pow.id)!.status!.text, /no longer the Pick of the Week\. If not bet yet: PASS\..*Tracking Lions ML\./);
});

test("status wording", () => {
  const since = new Date().toISOString();
  assert.match(statusText({ state: "recommended", since }), /^Still recommended\. On the board since \d{1,2}:\d{2} (AM|PM) CT\.$/);
  assert.equal(isRed({ state: "started", lastState: "recommended", since, text: "" }), false);
  assert.equal(isRed({ state: "started", lastState: "switched", since, text: "" }), true);
});

test("older cards saved before the lock: held and red if still shown when the lock went live, else left off", async () => {
  const dirA = await mkdtemp(join(tmpdir(), "ciq-lock-a-")), dirB = await mkdtemp(join(tmpdir(), "ciq-lock-b-"));
  try {
    const t0 = Date.now();
    // Make two originals the way the pre-lock code saved them: no card snapshot.
    const seed = new EvidenceStore(dirA);
    const first = (await publishBoard(feed(row("t", "Tate", "Over", 75.5, 8), row("e", "Egbuka", "Over", 3.5, 7)), seed, new Map(), t0)).bets;
    const store = new EvidenceStore(dirB);
    const log: Record<string, any> = {};
    for (const b of props(first)) {
      const { card, ...old } = (await seed.get(b.permanentId!))!;
      await store.put(old as any);
      const still = b.pick.startsWith("Tate");
      log[b.permanentId!] = { id: card!.id, tier: card!.tier, rawTier: card!.rawTier, sport: "NFL", source: "NFL Prop", pick: b.pick,
        odds: b.odds, matchup: b.matchup, gameTime: b.gameTime, grade: card!.grade,
        lastSeenAt: still ? new Date(Date.parse(LOCK_LIVE_AT) + 16 * MIN).toISOString() : new Date(Date.parse(LOCK_LIVE_AT) - 30 * MIN).toISOString() };
    }
    const legacy = (id: string) => log[id];

    // Tate's edge falls; Woody now leads. Tate stays, red, with the pass/sell wording. Egbuka left before the lock: stays off.
    const b = (await publishBoard(feed(row("w", "Woody", "Under", 60.5, 8), row("t", "Tate", "Over", 75.5, 3)), store, new Map(), t0 + MIN, legacy)).bets;
    const tate = byName(b, "Tate");
    assert.ok(tate, "Tate is held");
    assert.equal(tate.status?.state, "not_recommended");
    assert.match(tate.status!.text, /^Not recommended anymore: edge fell to 3\.0%, under 5%\. If not bet yet: PASS\./);
    assert.equal(tate.grade?.kind, "prop");
    assert.ok(!byName(b, "Egbuka"), "cards that left before the lock are not brought back");
    assert.ok(byName(b, "Woody"), "Woody takes the open slot");

    // Without the log lookup, behavior is as before (older card not held).
    const plain = (await publishBoard(feed(row("w", "Woody", "Under", 60.5, 8), row("t", "Tate", "Over", 75.5, 3)), new EvidenceStore(dirB), new Map(), t0 + 2 * MIN)).bets;
    assert.ok(!byName(plain, "Tate"));
  } finally { await rm(dirA, { recursive: true, force: true }); await rm(dirB, { recursive: true, force: true }); }
});
