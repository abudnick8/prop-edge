import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildBestBets } from "./best-bets-board";
import { matchVerifiedStrategies } from "./verified-match";
import {
  ARCHIVE_BANNER, PREGAME_MIN_BETS, TRACKING_LABEL, VERIFIED_LABEL,
  pregameGate, signedPct, strategyStatusLabel, topTierLabel,
} from "./strategy-evidence";
import { buildFadePublicPayload } from "../server/fade-public";

// Unblocked control: a 20-point gap on the NFL moneyline.
const game = {
  id: "lm-nfl-1", sport: "nfl", awayTeam: "Denver Broncos", homeTeam: "Las Vegas Raiders",
  gameTime: "2099-01-01T18:00:00.000Z",
  moneyline: { awayCurrent: -150, homeCurrent: 130, awayPublic: 60, homePublic: 40, awayMoney:80 },
  spread: { current: -3, awayPublic: 60, homePublic: 40 },
  total: { current: 44.5, overPublic: 50, underPublic: 50 },
};
const strat = (pregame?: any) => ({ id: "nfl-ml-sharp15", w: 120, l: 80, n: 200, units: 18.4, roi: 9.2, pregame });
const board = (pregame?: any) => buildBestBets({ fade: { verifiedStrategies: { strategies: [strat(pregame)] } }, lm: [game] });
const plays = (n: number, win = true) => Array.from({ length: n }, () => ({ result: (win ? 1 : -1) as 1 | -1, units: win ? 0.9 : -1 }));

test("negative holdouts remain watch-only even with passing evidence or overlapping hits",()=>{
  const passed=strat(pregameGate(plays(PREGAME_MIN_BETS)));
  const strategies=[passed,{...passed,id:"nfl-ml-fav80"},{...passed,id:"nhl-puck-follow75"}];
  for(const g of [
    {...game,moneyline:{awayCurrent:-150,awayPublic:85}},
    {...game,moneyline:{awayCurrent:-150,awayPublic:85,awayMoney:100}},
    {...game,sport:"nhl",spread:{current:1.5,awayPublic:80}},
  ]){
    const cards=buildBestBets({lm:[g],fade:{verifiedStrategies:{strategies}}});
    assert.equal(cards.length,1);
    const [c]=cards;
    assert.deepEqual([c.source,c.tier,c.rawTier,c.stakeUnits,c.pregameVerified],
      ["Verified Strategy","Tracking","Tracking",0,false]);
  }
});

test("Daily Minimum fillers cannot force a play",()=>{
  const lm=[{...game,moneyline:{awayCurrent:-350,homeCurrent:300}}];
  const [filler]=buildBestBets({lm});
  assert.equal(filler.source,"Daily Minimum");
  assert.deepEqual([filler.tier,filler.stakeUnits,filler.howTo],["Tracking",0,undefined]);
});

test("strategy cards read Tracking – not verified until pregame evidence passes", () => {
  const bets = board(pregameGate([]));
  const card = bets.find(b => b.source === "Verified Strategy");
  assert.ok(card, "strategy card is built");
  assert.equal(card!.tier, "Tracking", "an unverified strategy sits in the Tracking tier, below Lean");
  assert.equal(card!.displayTier, TRACKING_LABEL);
  assert.equal(bets.some(b => b.displayTier === VERIFIED_LABEL), false);
  assert.match(card!.record ?? "", /^Archive .*unverified closes/);
});

test("a strategy that passes on frozen pregame lines shows as Verified", () => {
  const card = board(pregameGate(plays(PREGAME_MIN_BETS))).find(b => b.source === "Verified Strategy");
  assert.equal(card!.displayTier, VERIFIED_LABEL);
});

test("relabel does not change picks, prices or order; only a passed strategy keeps its top tier", () => {
  const strip = (bs: any[]) => bs.map(({ id, tier, pick, odds, matchup, gameTime, score, grade }) => ({ id, tier, pick, odds, matchup, gameTime, score, grade }));
  const noTier = (bs: any[]) => strip(bs).map(({ tier: _t, ...rest }) => rest);
  assert.deepEqual(strip(board(undefined)), strip(board(pregameGate([]))));
  assert.deepEqual(noTier(board(undefined)), noTier(board(pregameGate(plays(PREGAME_MIN_BETS)))));
  assert.equal(board(pregameGate(plays(PREGAME_MIN_BETS))).find(b => b.source === "Verified Strategy")!.tier, "Verified");
});

test("pregame gate uses the archive bar: n ≥ 60, positive units, positive halves", () => {
  assert.equal(pregameGate(plays(PREGAME_MIN_BETS - 1)).passed, false);
  assert.equal(pregameGate(plays(PREGAME_MIN_BETS - 1)).needed, 1);
  assert.equal(pregameGate(plays(PREGAME_MIN_BETS)).passed, true);
  assert.equal(pregameGate([...plays(40, false), ...plays(40)]).passed, false, "losing first half fails");
  assert.equal(strategyStatusLabel({ pregame: { passed: false } }), TRACKING_LABEL);
  assert.equal(strategyStatusLabel(undefined), TRACKING_LABEL);
  assert.equal(topTierLabel(0, 7), TRACKING_LABEL);
  assert.equal(topTierLabel(7, 7), VERIFIED_LABEL);
});

test("ROI prints its real sign and sample size", () => {
  assert.equal(signedPct(-3.2), "\u22123.2%");
  assert.equal(signedPct(7.2), "+7.2%");
  const hit = matchVerifiedStrategies(
    { sport: "nfl", awayTeam: "Denver Broncos", homeTeam: "Las Vegas Raiders", mlAwayOdds: -150, mlAwayTix: 85 },
    [{ id: "nfl-ml-fav80", roi: -3.2, n: 120 }],
  )[0];
  assert.match(hit.detail, /\u22123\.2% archive ROI, n=120/);
});

test("live payload marks every archive strategy as tracking while no frozen grades exist", () => {
  const vs: any = buildFadePublicPayload("all").verifiedStrategies;
  assert.ok(vs.strategies.length > 0);
  for (const s of vs.strategies) {
    assert.equal(s.status, "tracking", s.id);
    assert.equal(s.statusLabel, TRACKING_LABEL);
    assert.equal(s.pregame.n, 0);
    assert.equal(s.evidenceBasis, "legacy-archive-unverified-close");
  }
  assert.equal(vs.pregameVerifiedCount, 0);
  assert.doesNotMatch(vs.rule, /out-of-sample/i);
});

test("banner and Tracking label are wired into every display", () => {
  const files = [
    "client/src/components/PublicFadeTracker.tsx",
    "client/src/pages/BestBets.tsx",
    "client/src/pages/LineMovement.tsx",
  ];
  for (const f of files) assert.match(readFileSync(f, "utf8"), /ARCHIVE_BANNER/, f);
  assert.match(readFileSync("client/src/components/EdgeCard.tsx", "utf8"), /label: TRACKING_LABEL/);
  for (const f of [...files, "client/src/pages/EndZone.tsx", "shared/best-bets-board.ts", "client/src/components/TodaysHighlights.tsx", "client/src/components/BetsToTakeToday.tsx"]) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /out-of-sample verified|Verified Portfolio|Verified Alerts Only/i, f);
  }
  assert.ok(ARCHIVE_BANNER.includes(TRACKING_LABEL));
});
