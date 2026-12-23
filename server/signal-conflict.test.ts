import test from "node:test";
import assert from "node:assert/strict";
import {conflict,CONFLICT} from "../shared/signal-conflict";
import {lockBoard,switchKey,type HeldOriginal} from "../shared/board-lock";
import {countedPick} from "../shared/best-bets-track";
import type {BestBet} from "../shared/best-bets-board";
const moneyline={awayOpen:102,awayCurrent:116,homeOpen:-120,homeCurrent:-136,
  awayPublic:39,awayMoney:61,homePublic:61,homeMoney:39};
const now=Date.now(),gameTime=new Date(now+3600000).toISOString();
for(const sport of ["NBA","NHL","MLB","NFL"])test(sport+" conflict blocks both sides without replacing or editing the original",()=>{
  const g={sport,id:"g",awayTeam:"Detroit",homeTeam:"Atlanta",gameTime,moneyline};
  const card={sport,id:"sharp",tier:"Tracking",source:"Verified Strategy",pick:"Atlanta ML",gameTime,
    matchup:"Detroit @ Atlanta",odds:"-120",grade:{kind:"team",market:"ml",side:"home",gameId:g.id},reasons:[]} as unknown as BestBet;
  const o={id:"original",event:g.id,market:"ml",athlete:null,side:"home",sport,card,priceAmerican:-120,
    gameTime,matchup:card.matchup,pick:card.pick,source:card.source,capturedAt:new Date(now-1000).toISOString()} as HeldOriginal;
  const next={id:"new",key:switchKey(o),bet:{...card,pick:"Detroit ML",odds:"+116",grade:{...card.grade,side:"away"}}};
  const states=new Map();
  const evaluate=(held:HeldOriginal[])=>lockBoard([next],held,{lm:[g]},now,states);
  assert.equal(evaluate([]).allowed.length,0);
  const first=evaluate([]).finish(new Map())[0];
  assert.equal(first.status?.reason,CONFLICT);
  assert.equal(first.permanentId,undefined);
  const locked=evaluate([o]);
  assert.equal(locked.allowed.length,0);
  const saved=locked.finish(new Map());
  assert.equal(saved.length,1);
  assert.equal(saved[0].permanentId,"original");
  assert.equal(saved[0].odds,"-120");
  assert.equal(saved[0].status?.state,"not_recommended");
  assert.match(saved[0].status!.text,/PASS.*HOLD/);
  assert.equal(saved[0].status?.switchTo,undefined);
  assert.equal(states.get(o.id),"not_recommended");
  assert.equal(lockBoard([next],[],{lm:[{...g,moneyline:{...moneyline,awayCurrent:-110,homeCurrent:-110}}]},now,states).allowed.length,1);
});
test("movement direction, missing evidence, market and league boundaries",()=>{
  const g={sport:"MLB",moneyline,spread:{...moneyline,open:1,current:1.5},
    total:{overPublic:35,overMoney:60,underPublic:65,underMoney:40,open:8,current:7.5}};
  for(const m of ["ml","spread","total"])assert.equal(conflict(g,m),true);
  assert.equal(conflict({...g,sport:"NCAAB"},"ml"),false);
  assert.equal(conflict(g,"hits"),false);
  assert.equal(conflict({...g,spread:{...g.spread,current:0}},"spread"),false);
  assert.equal(conflict({...g,total:{...g.total,current:9}},"total"),false);
  for(const patch of [{homeOpen:null},{awayMoney:0},{awayPublic:null},{awayCurrent:102,homeCurrent:-120}])
    assert.equal(conflict({...g,moneyline:{...moneyline,...patch}},"ml"),false);
  assert.equal(conflict({...g,moneyline:{...moneyline,awayPublic:61,homePublic:39,awayMoney:39,homeMoney:61}},"ml"),false);
});
test("two withdrawn tickets produce zero official pending picks",()=>{
  const rows=["switched","not_recommended"].map(boardStatus=>({boardStatus,tier:"Verified",odds:"-120"}));
  assert.equal(rows.filter(countedPick).length,0);
  assert.equal(countedPick({...rows[0],boardStatus:"recommended",tier:"Tracking"}),false);
  assert.equal(countedPick({...rows[0],boardStatus:"recommended"}),true);
});
