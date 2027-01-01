import test from "node:test";
import assert from "node:assert/strict";
import {simulateMLBGame} from "./mlb-team-simulation";

test("POD simulations repeat exactly and a side flip reuses the same scores",()=>{
  const game={pickTeam:"San Francisco Giants",oppTeam:"Los Angeles Dodgers",
    pickStats:{runsPerGame:3.7,teamEra:5},oppStats:{runsPerGame:5.1,teamEra:3.6},
    pickStarter:{era:5},oppStarter:{era:3},pickSide:"home" as const,total:8.5,weatherData:null};
  const first=simulateMLBGame(game);
  assert.equal(first.sims,100);
  assert.ok(first.oppWinPct>first.pickWinPct+5);
  const reverse=simulateMLBGame({...game,pickTeam:game.oppTeam,oppTeam:game.pickTeam,
    pickStats:game.oppStats,oppStats:game.pickStats,pickStarter:game.oppStarter,
    oppStarter:game.pickStarter,pickSide:"away"});
  assert.deepEqual([reverse.pickWinPct,reverse.oppWinPct,reverse.predictedPickScore,reverse.predictedOppScore],
    [first.oppWinPct,first.pickWinPct,first.predictedOppScore,first.predictedPickScore]);
  for(let i=0;i<100;i++)assert.deepEqual(simulateMLBGame(game),first);
});
