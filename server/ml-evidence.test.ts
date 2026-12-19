import test from "node:test";
import assert from "node:assert/strict";
import {append,captureSplits,fixtureKey,groupBoard,priceCheck,splitRows} from "./ml-evidence";
import {nbaHeadroom} from "./odds-snapshots";

const now=Date.now(), start=new Date(now+3600000).toISOString();
const g={sport:"nba",away:"Boston Celtics",home:"LA Clippers",start};
const away:any={permanentId:"orig",grade:{side:"away",market:"ml"},sport:"NBA",matchup:"Boston Celtics @ LA Clippers",gameTime:start,odds:"-220",edge:{model:72}};
const home={...away,permanentId:"other",grade:{side:"home",market:"ml"},matchup:"Boston Celtics @ Los Angeles Clippers"};
test("saved NFL examples and the exact price threshold",()=>{
  assert.equal(priceCheck(-950,.858).limit,-529);
  assert.equal(priceCheck(-650,.829).limit,-434);
  assert.equal(priceCheck(-240,.72).clears,true);
  assert.equal(priceCheck(-241,.72).clears,false);
  assert.equal(priceCheck(-250,.72).clears,false);
  assert.equal(priceCheck(null,.72).ev,null);
  assert.equal(priceCheck(-200,null).ev,null);
});
test("same market across sources, no dual recommendation or mutation",()=>{
  const [a]=groupBoard([away,home],now);
  assert.equal(a.conflict,true);assert.equal(a.active,null);
  assert.equal(groupBoard([away,{...home,status:{state:"switched"}}],now)[0].active,"away");
  assert.equal(groupBoard([away],Date.parse(start)).length,0);
  assert.equal(away.odds,"-220");
  assert.notEqual(fixtureKey(g),fixtureKey({...g,sport:"nfl"}));
});
test("only complete pregame ML splits, never substitute spread",()=>{
  const one={gameId:"x",league:"NBA",startTime:start,awayTeamName:g.away,homeTeamName:g.home,
    splits:{moneyline:{bets:{homePercent:42,awayPercent:58},money:{homePercent:30,awayPercent:70}}}};
  const split=splitRows({games:[one]},"nba",now)[0].split;
  assert.equal(split.tickets,42);assert.equal(split.money,30);
  assert.equal(splitRows([one],"nba",Date.parse(start)).length,0);
  assert.equal(splitRows([{...one,splits:{spread:one.splits.moneyline}}],"nba",now).length,0);
});
test("unknown quota never adds markets, exhausted calls never contact a provider",async()=>{
  assert.equal(nbaHeadroom(447,450,null),false);
  assert.equal(nbaHeadroom(447,450,53),true);
  assert.equal(nbaHeadroom(448,450,53),false);
  assert.equal(nbaHeadroom(0,450,52),false);
  await captureSplits(async()=>({rows:[]}),"nba",now,async()=>assert.fail("no claim"));
  assert.equal(await append(async()=>assert.fail("late"),g,"board","a",Date.parse(start),{}),false);
});
