// Display fixes (PR A): honest headline track record, no started or finished games offered as bets,
// and labels that come from live counts. Nothing here regrades, deletes or re-saves a row.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { buildTierRecords, hasSavedPrice, headlineSplit, logUnits, splitLines, startBucket } from "../shared/best-bets-track";
import { buildBestBets, propsRecordText, type BestBet } from "../shared/best-bets-board";
import { lockBoard, notActionable, type CurrentCard, type HeldOriginal } from "../shared/board-lock";

const fixture = JSON.parse(readFileSync(new URL("./data/best-bets-log-2026-12-22.fixture.json", import.meta.url), "utf8")).rows as any[];
const isGraded = (e: any) => ["won", "lost", "push"].includes(e.result);
const graded = fixture.filter(e => !e.dropped && isGraded(e));

test("audit-time log separates tracking from the 34-25 recommended-status rows without regrading", () => {
  const s = headlineSplit(graded, logUnits);
  assert.deepEqual([s.all.w, s.all.l], [65, 46], "old headline (every graded bet) for reference");
  assert.equal(s.all.units, -3.99);
  assert.deepEqual([s.headline.w+s.trackingOnly.w,s.headline.l+s.trackingOnly.l],[34,25]);
  assert.deepEqual([s.headline.w, s.headline.l, s.headline.units], [32, 24, -4.80]);
  assert.deepEqual([s.notRecommended.w, s.notRecommended.l, s.notRecommended.units], [23, 15, 0.91]);
  assert.deepEqual([s.switched.w, s.switched.l, s.switched.units], [0, 2, -2]);
  assert.deepEqual([s.noStatus.w, s.noStatus.l], [8, 4]);
  assert.equal(s.noPriceCount, 6);
  const t = splitLines(s);
  assert.equal(t.headline, "Recommended at game start: 32-24, -4.80u");
  assert.deepEqual(t.lines, [
    "Tracking only: 2-1, +0.13u, not counted",
    "Not recommended at entry or start: 23-15, +0.91u, not counted",
    "Switched sides before start: 0-2, -2.00u, not counted",
    "Start status not saved: 8-4, +1.78u, not counted",
    "No saved price: 6 graded, not counted",
  ]);
  // The tier table (shown tier) counts the same set as the headline.
  const rows = graded.filter(e => e.tier!=="Tracking"&&startBucket(e) === "recommended" && hasSavedPrice(e.odds));
  const { shownByTier } = buildTierRecords(rows, ["Verified", "Strong", "Lean", "Tracking"], Date.parse("2026-12-22T18:00:00Z"), logUnits);
  const sum = Object.values(shownByTier).reduce((a, r) => [a[0] + r.season.w, a[1] + r.season.l], [0, 0]);
  assert.deepEqual(sum, [32, 24]);
});

test("Jan 1 public log retains 33-28; new passes and watches are graded outside the headline",()=>{
  // Five additional counted rows since the Dec 22 fixture, from /api/best-bets/log?days=30.
  const extra=[["28","lost","-247"],["28","lost","-192"],["26","lost","-311"],
    ["25","lost","-108"],["24","won","-353"]].map(([day,result,odds])=>
      ({date:"2026-12-"+day,result,odds,tier:"Lean",boardStatus:"recommended"}));
  const legacy=[...graded,...extra],before=headlineSplit(legacy,logUnits);
  assert.deepEqual(before.headline,{w:33,l:28,p:0,pct:54,units:-8.52});
  const after=headlineSplit([...legacy,{...extra[0],entryAction:"pass"},
    {...extra[4],entryAction:"emerging"},{...extra[4],tier:"Tracking",entryAction:"pass"}],logUnits);
  assert.deepEqual(after.headline,before.headline);
  assert.equal(after.notRecommended.w,before.notRecommended.w+1);
  assert.equal(after.notRecommended.l,before.notRecommended.l+1);
  assert.equal(after.trackingOnly.w,before.trackingOnly.w+1);
  assert.equal(after.all.w,before.all.w+2);
  assert.equal(after.all.l,before.all.l+1);
  assert.equal(headlineSplit([{...extra[4],entryAction:"recommended"}],logUnits).headline.w,1);
});

test("a recommended bet with no saved price is left out of the headline; a switched bet is its own line", () => {
  const rows = [
    { date: "2026-12-20", tier: "Strong", source: "x", odds: "-120", result: "won", boardStatus: "recommended" },
    { date: "2026-12-20", tier: "Strong", source: "x", odds: null, result: "won", boardStatus: "recommended" },
    { date: "2026-12-20", tier: "Strong", source: "x", odds: "0", result: "lost", boardStatus: "recommended" },
    { date: "2026-12-20", tier: "Lean", source: "x", odds: "+150", result: "lost", boardStatus: "switched" },
  ] as any[];
  const s = headlineSplit(rows, logUnits);
  assert.deepEqual([s.headline.w, s.headline.l], [1, 0]);
  assert.deepEqual([s.noPrice.w, s.noPrice.l], [1, 1]);
  assert.equal(s.noPriceCount, 2);
  assert.deepEqual([s.switched.w, s.switched.l, s.switched.units], [0, 1, -1]);
  const t = splitLines(s);
  assert.equal(t.headline, "Recommended at game start: 1-0, +0.83u");
  assert.ok(t.lines.includes("Switched sides before start: 0-1, -1.00u, not counted"));
  assert.ok(t.lines.includes("No saved price: 2 graded, not counted"));
  assert.ok(!t.lines.some(l => l.startsWith("Not recommended")), "empty buckets are not shown");
  // Display only: the rows are not changed.
  assert.equal(rows[1].odds, null);
  assert.equal(rows[3].result, "lost");
});

const NOW = Date.parse("2026-12-22T18:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const HOUR = 3600_000;
const card = (over: Partial<BestBet>): BestBet => ({ id: "c", tier: "Lean", sport: "NFL", source: "NFL Pick of the Week", pick: "Seattle Seahawks ML",
  odds: "-650", matchup: "Rams @ Seahawks", reasons: [], link: "/endzone", score: 1, grade: { kind: "pow", market: "ml" } as any, ...over });
const raw = (b: BestBet): CurrentCard => ({ bet: b, id: null, key: null });

test("an unsaved card whose game has started or finished is never returned", () => {
  const past = raw(card({ id: "pow-a", gameTime: iso(NOW - 3 * 24 * HOUR) }));        // finished (Dec 19 style)
  const live = raw(card({ id: "pow-b", pick: "Packers ML", gameTime: iso(NOW - HOUR) })); // started, not finished
  const later = raw(card({ id: "pow-c", pick: "Bears ML", gameTime: iso(NOW + 5 * HOUR) }));
  const final = raw(card({ id: "vs-1", source: "Verified Strategy", sport: "NHL", pick: "Kings ML", matchup: "A @ B", gameTime: iso(NOW + 2 * HOUR), grade: { kind: "team", gameId: "g1" } as any }));
  const data = { lm: { games: [{ id: "g1", awayTeam: "A", homeTeam: "B", gameTime: iso(NOW + 2 * HOUR), finalScore: "3-2" }] } };
  const lock = lockBoard([past, live, later, final], [], data, NOW, new Map());
  const out = lock.finish(new Map(lock.allowed.map(c => [c, null])));
  assert.deepEqual(out.map(b => b.pick), ["Bears ML"]);
  assert.ok(notActionable(past.bet, data, NOW) && notActionable(live.bet, data, NOW) && notActionable(final.bet, data, NOW));
  assert.ok(!notActionable(later.bet, data, NOW));
  assert.ok(!notActionable(card({ gameTime: undefined }), data, NOW), "no start time: shown as before");
});

const held = (id: string, gameTime: string, over: Partial<HeldOriginal> = {}): HeldOriginal => ({
  id, event: `ev-${id}`, sport: "NFL", source: "NFL Prop", pick: "Pat Bryant Over 40.5 Rec Yds", matchup: "NE @ KC", market: "Receiving Yards O/U",
  side: "over", athlete: "Pat Bryant", line: 40.5, priceAmerican: -110, gameTime, capturedAt: iso(NOW - 24 * HOUR), day: "2026-12-22",
  card: card({ id: `prop-${id}`, source: "NFL Prop", pick: "Pat Bryant Over 40.5 Rec Yds", odds: "-110", record: "Props graded 516-655 (44%)", grade: { kind: "prop" } as any }),
  ...over,
});

test("a held card that has started stays only in the locked state; a finished one leaves the board", () => {
  const started = held("s1", iso(NOW - HOUR));
  const finished = held("f1", iso(NOW - 6 * HOUR), { pick: "Hunter Henry Over 30.5 Rec Yds" });
  const lock = lockBoard([], [started, finished], { propsGraded: { total: { w: 186, l: 214, pct: 47 } } }, NOW, new Map([["s1", "recommended"]]));
  const out = lock.finish(new Map());
  assert.equal(out.length, 1);
  assert.equal(out[0].permanentId, "s1");
  assert.equal(out[0].status?.state, "started");
  assert.match(out[0].status!.text, /^Game started, locked\./);
  assert.ok(!/\bbet this\b/i.test(out[0].status!.text));
  // Saved history is untouched: same ID, pick, price, line.
  assert.deepEqual([out[0].pick, out[0].odds, out[0].grade?.line], [started.pick, "-110", 40.5]);
  assert.equal(started.card!.record, "Props graded 516-655 (44%)", "the saved snapshot is not rewritten");
});

test("Pick of the Week obeys the same rule: a finished game is not built as a card", () => {
  const pick = (team: string, gameTime: string) => ({ pickTeam: team, awayTeam: "X", homeTeam: team, pickML: -150, grade: "B", gameTime, reasons: [] });
  const data = { pow: { week: "Week 16", primary: pick("Seahawks", iso(NOW - 3 * 24 * HOUR)), runnerUp: pick("Bears", iso(NOW + 4 * HOUR)) } };
  const bets = buildBestBets(data, false, NOW).filter(b => b.source === "NFL Pick of the Week");
  assert.deepEqual(bets.map(b => b.pick), ["Bears ML"]);
  // Started but unsaved PoW cards are then dropped by the lock (previous test); held ones show locked.
  const started = buildBestBets({ pow: { week: "Week 16", primary: pick("Packers", iso(NOW - HOUR)) } }, false, NOW);
  const lock = lockBoard(started.map(raw), [], {}, NOW, new Map());
  assert.equal(lock.finish(new Map(lock.allowed.map(c => [c, null]))).filter(b => b.source === "NFL Pick of the Week").length, 0);
});

test("held prop cards show the live graded count, or no count when the feed is missing", () => {
  const h = held("p1", iso(NOW + 2 * HOUR));
  const withFeed = lockBoard([], [h], { propsGraded: { total: { w: 186, l: 214, pct: 47 } } }, NOW, new Map()).finish(new Map());
  assert.equal(withFeed[0].record, "Props graded 186-214 (47%)");
  const noFeed = lockBoard([], [h], {}, NOW, new Map()).finish(new Map());
  assert.equal(noFeed[0].record, undefined);
  assert.equal(propsRecordText({ total: { w: 0, l: 0, pct: null } }), "Props graded 0-0 so far");
  assert.equal(propsRecordText(undefined), undefined);
});

test("no stale prop count literal is left in app code", () => {
  const hits = execSync("grep -rlF -e 516-655 -e 504-615 client/src shared server --include=*.ts --include=*.tsx --exclude=*.test.ts || true", { encoding: "utf8" }).trim();
  assert.equal(hits, "");
});

test("Parlay Check says Calibrated, not an edge instead of validated", () => {
  const src = readFileSync(new URL("../client/src/components/ParlayCheck.tsx", import.meta.url), "utf8");
  assert.match(src, /CALIBRATED_LABEL = "Calibrated, not an edge"/);
  assert.match(src, /validated: CALIBRATED_LABEL/);
  assert.ok(!/>\s*validated\s*</.test(src) && !/"validated" ?}/.test(src));
  assert.ok(!/only validated game lines/.test(src));
  const guide = readFileSync(new URL("../client/src/components/BreakdownSummaryGuide.tsx", import.meta.url), "utf8");
  assert.ok(!/Validated leg types|Only validated leg types/.test(guide));
});
