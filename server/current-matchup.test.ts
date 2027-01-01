import test from "node:test";
import assert from "node:assert/strict";
import {currentMatchups} from "./current-matchup";
import {createBoardBrain} from "./brain-board";
import {matchupLookup,type MatchupBoard} from "../shared/matchup";
import type {BestBet} from "../shared/best-bets-board";
import {cardAction} from "../client/src/lib/brainDecision";

const now=Date.parse("2027-01-01T17:00Z"),start="2027-01-03T18:00Z";
const teams=Array.from({length:32},(_,i)=>({name:"Team "+i,code:"T"+i,games:15,scored:300,allowed:300}));
teams[0]={...teams[0],name:"Buffalo Bills",scored:450};
teams[1]={...teams[1],name:"Miami Dolphins",scored:150};
const board:MatchupBoard={leagues:{NFL:{sport:"NFL",teams,season:2026,asOf:new Date(now).toISOString(),sources:["ESPN"]}},notes:{}};
const saved:BestBet={id:"original",permanentId:"immutable",source:"NFL Pick of the Week",sport:"NFL",tier:"Lean",
  pick:"Bills ML",odds:"-1430",matchup:"Buffalo Bills @ Miami Dolphins",gameTime:start,priceGate:"PASS",stakeUnits:0,
  reasons:["saved reason"],link:"/endzone",score:77,grade:{kind:"pow",market:"ml",side:"away",line:null}};
const display=currentMatchups(now,()=>board);
test("saved team markets receive only a current, labeled comparison at the original line",()=>{
  for(const [market,side,line,expected] of [
    ["ml","away",null,"supports"],["spread","away",-25,"against"],["total","over",35,"supports"]
  ] as const){
    const b=Object.freeze({...saved,grade:{kind:market==="ml"?"pow":"team",market,side,line}});
    const before=JSON.stringify(b);
    const shown=display.bet(b);
    assert.equal(shown.tier,b.tier);
    assert.equal(cardAction(shown),cardAction(b));
    const {matchupReview,matchupDecision,...terms}=shown;
    assert.equal(matchupDecision?.verdict,expected);
    assert.match(matchupDecision!.text,/^Current comparison\. Added after this pick was saved\./);
    assert.deepEqual(terms,b);
    assert.equal(JSON.stringify(b),before);
    assert.equal(matchupReview?.status,"ok");
  }
});
test("no overlay for a frozen review, prop, started game, missing feed or unsaved candidate",()=>{
  const frozen=display.bet(saved);
  for(const b of [frozen,{...saved,grade:{kind:"prop"}},{...saved,permanentId:undefined},
    {...saved,gameTime:new Date(now).toISOString()}])assert.equal(display.bet(b),b);
  assert.equal(currentMatchups(now,()=>{throw Error("cold")}).bet(saved),saved);
  assert.equal(currentMatchups(now,()=>({leagues:{},notes:{}})).bet(saved),saved);
});
test("two public weekly reads decorate both leaders and upcoming games, never history or the stored record",()=>{
  const game=Object.freeze({pickSide:"away",awayTeam:"Buffalo Bills",homeTeam:"Miami Dolphins",
    commenceTime:start,modelWinPct:91,score:77,grade:"B",reasons:["original"]});
  const past={...game,commenceTime:new Date(now).toISOString()};
  const frozen={...game,matchupReview:display.bet(saved).matchupReview};
  const games=Object.freeze([game,past,frozen]),snapshot=Object.freeze({primary:game,runnerUp:{...game,pickSide:"home"},games});
  const input=Object.freeze({...snapshot,locked:true,history:{week:snapshot}});
  const before=JSON.stringify(input);
  for(let i=0;i<2;i++){
    const out=display.week(input);
    assert.equal(out.primary.matchupDecision.verdict,"supports");
    assert.equal(out.runnerUp.matchupDecision.verdict,"against");
    assert.deepEqual(out.games[0],out.primary);
    const {matchupReview,matchupDecision,...terms}=out.games[0];
    assert.deepEqual(terms,game);
    assert.equal(out.games[1],past);assert.equal(out.games[2],frozen);
    assert.equal(out.history,input.history);assert.equal(JSON.stringify(input),before);
  }
});
test("publisher requests the original weekly payload, not public display fields",async t=>{
  let header="";
  t.mock.method(globalThis,"fetch",async(url:string,init:RequestInit)=>{
    if(url.endsWith("/nfl/pick-of-week"))header=new Headers(init.headers).get("X-CIQ-Capture")??"";
    return Response.json(url.endsWith("/matchup/board")?board:{});
  });
  await createBoardBrain(()=>null,()=>now)();
  assert.equal(header,"original");
  assert.equal(currentMatchups(now).bet(saved).matchupReview?.status,"ok");
});
test("unique NHL nicknames resolve, ambiguous or short suffixes do not; exact codes win",()=>{
  const clubs=teams.map((t,i)=>({...t,name:["Minnesota Wild","Pittsburgh Penguins","North Wolves","South Wolves","Red Sox","White Sox"][i]??t.name}));
  const league={...board.leagues.NFL!,sport:"NHL" as const,season:2027,teams:clubs};
  const find=matchupLookup({leagues:{NHL:league},notes:{}},now);
  const m=find("NHL","Wild","Penguins",start);
  assert.equal(m.status,"ok");assert.equal(m.away.team,"Minnesota Wild");
  for(const name of ["Wolves","Sox","ild"])assert.equal(find("NHL",name,"Penguins",start).status,"unavailable");
  clubs[4].code="WILD";
  assert.equal(find("NHL","WILD","T1",start).away.team,"Red Sox");
});
