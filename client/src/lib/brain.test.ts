import test from "node:test";
import assert from "node:assert/strict";
import {brainAction,experiment,memoryLabel,memoryRows,movement,validShare,matchesGame,type MemoryPick} from "./brain";
import {sections} from "./betSections";
import {dayBoard} from "./gameDay";
import type {BestBet} from "../../../shared/best-bets-board";
import {updatedOdds} from "./brain";
test("Only same-pick price changes can drive the calculator",()=>{
  const pick="DJ Moore Over 4.5 Receptions";
  const board=(current:string,state="recommended")=>({pick,odds:"-108",status:{state,now:"Now "+current+" (was "+pick+" -108)"}} as BestBet);
  assert.equal(updatedOdds(board(pick+" +115")),"+115");
  assert.equal(updatedOdds(board(pick.replace("4.5","5.5")+" +115")),null);
  assert.equal(updatedOdds(board(pick+" +115","switched")),null);
  assert.equal(updatedOdds(board(pick+" +90")),null);
  assert.equal(experiment("-108",53.3)?.required,51.9);
  assert.equal(experiment("+115",53.3)?.required,46.5);
  assert.equal(experiment("+500",53.3)?.required,16.7);
});

test("Game trace requires exact start and matchup, not just one team",()=>{
  const g={id:"g",sport:"MLB",gameTime:"2026-07-02T17:00:00Z",awayTeam:"Away",homeTeam:"Home"};
  const p:MemoryPick={sport:"MLB",pick:"Away ML",matchup:"Away @ Home",gameTime:g.gameTime,result:"pending"};
  assert.equal(matchesGame(g,p),true);
  assert.equal(matchesGame(g,{...p,gameTime:"2026-07-02T21:00:00Z"}),false);
  assert.equal(matchesGame(g,{...p,grade:{gameId:"other"}}),false);
  assert.equal(matchesGame(g,{...p,matchup:"Away @ Other"}),false);
});
test("Brain price sandbox calculates a rate, never an instruction",()=>{
  assert.equal(experiment("-353",71.8)?.required,77.9);
  assert.equal(experiment("+150",55)?.gap,15);
  assert.equal(experiment("+100",50)?.gap,0);
  for(const x of ["+","--110","0","-95","1e4","-102.5",""])assert.equal(experiment(x,60),null);
  assert.equal(experiment("-110",NaN),null);
});
test("unavailable markets are not zeros",()=>{
  assert.equal(movement(-7,-6.5),0.5);
  assert.equal(movement(0,0),0);
  assert.equal(movement(null,50),null);
  assert.equal(validShare(null),false);
  assert.equal(validShare(0),true);
  assert.equal(validShare(104),false);
});
test("Memory excludes private and duplicate records and separates tracking",()=>{
  const p:MemoryPick={sport:"NHL",pick:"Away ML",permanentId:"a",tier:"Tracking",odds:"-110",boardStatus:"recommended",result:"won"};
  assert.deepEqual(memoryRows([p,p,{...p,permanentId:"b",dropped:true},{...p,permanentId:"c",privateTracking:true}]),[p]);
  assert.equal(memoryLabel(p),"Tracking only");
  assert.equal(memoryLabel({...p,tier:"Lean",boardStatus:"not_recommended"}),"Withdrawn");
  assert.equal(memoryLabel({...p,tier:"Strong"}),"Official");
  assert.equal(memoryLabel({...p,tier:"Lean",result:"pending"}),"Pending");
});
test("Brain respects price passes, switches, freshness and kickoff",()=>{
  const now=Date.parse("2026-12-24T22:00:00Z");
  const b={id:"a",permanentId:"a",tier:"Lean",sport:"NFL",pick:"Team ML",source:"Favorite",
    odds:"-150",gameTime:new Date(now+60000).toISOString(),status:{state:"recommended"},
    priceCheck:{price:-150,margin:3,verdict:"BET",assumedPrice:false}} as BestBet;
  const run=(patch:Partial<BestBet>,ok=true,action="LEAN")=>brainAction(sections([{...b,...patch}],[],now,ok,true,()=>action)[0]);
  assert.equal(run({}),"WATCH ONLY");
  assert.equal(run({},false),"PASS");
  assert.equal(run({priceGate:"PASS"}),"PASS");
  assert.equal(run({status:{...b.status!,switchTo:"Other ML"}},true,"SWITCH"),"SWITCH to Other ML");
  assert.equal(dayBoard([b],[],undefined,now+60000).upcoming.length,0);
  assert.equal(dayBoard([b],[],undefined,now+60000).cards.length,1);
});
