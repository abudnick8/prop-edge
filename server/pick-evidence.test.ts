import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import express from "express";
import type { AddressInfo } from "node:net";
import { originalPick, EvidenceStore } from "./pick-evidence";
import { publishBoard,registerOfficialBoard } from "./official-board";

const kick = new Date(Date.now()+3600_000).toISOString();
const base:any={sport:"NFL",source:"Verified Strategy",pick:"Visitors ML",odds:"-145",matchup:"Visitors @ Hosts",gameTime:kick,grade:{kind:"team",gameId:"lm-1",market:"ml",side:"away",line:null}};
const game={id:"lm-1",awayTeam:"Visitors",homeTeam:"Hosts",sport:"NFL",gameTime:kick,status:"scheduled",spread:{current:-3,open:-4,awayPublic:62,homePublic:38},moneyline:{awayCurrent:-145,homeCurrent:120,awayPublic:84,homePublic:16}};
const data={lm:[game]};
const mk=(bet:any=base,d:any=data,now=Date.now())=>originalPick(bet,d,now)!;
test("exact kickoff boundary, invalid time and early live status cannot generate evidence",()=>{
  assert.equal(mk(base,data,Date.parse(kick)),null);assert.equal(mk({...base,gameTime:null}),null);
  assert.equal(mk(base,{lm:[{...game,status:"in_progress"}]}),null);
});
test("ML tickets are not spread tickets or money; moneylines have no handicap",()=>{
  const r=mk();assert.deepEqual(r.ticketSplit,{away:84,home:16});assert.equal(r.spreadContext?.awayTicketPct,62);
  assert.equal(r.line,null);assert.equal(r.priceAmerican,-145);assert.ok(Date.parse(r.capturedAt)<Date.parse(kick));
});
test("weekly promotion does not change ID; a different game or side does",()=>{
  const p={...base,id:"week-runner",grade:{kind:"pow",which:"runnerUp",market:"ml",side:"away"}};
  assert.equal(mk(p).id,mk({...p,id:"week-primary",grade:{...p.grade,which:"primary"}}).id);
  assert.notEqual(mk(p).id,mk({...p,matchup:"Visitors @ Another"}).id);
  assert.notEqual(mk(p).id,mk({...p,grade:{...p.grade,side:"home"}}).id);
});
test("totals use the exact posted number and side, never a default price",()=>{
  const p={...base,odds:null,grade:{...base.grade,market:"total",side:"under",line:42}};
  const r=mk(p,{lm:[{...game,total:{underPublic:0,overPublic:100},sourceCheck:{books:[{book:"X",total:42.5,underOdds:-108},{book:"Y",total:42,underOdds:-105}]}}]});
  assert.equal(r.priceAmerican,-105);assert.equal(r.priceSource,"Y");assert.deepEqual(r.ticketSplit,{over:100,under:0});
  assert.equal(mk(p).priceAmerican,null);
});
test("player quotes and hit thresholds don't borrow team-ticket percentages",()=>{
  const p={...base,id:"prop-a",source:"NFL Prop",odds:null,grade:{kind:"prop",playerName:"P",market:"Receptions O/U",line:2.5,pickSide:"Under"}};
  const r=mk(p,{props:{rows:[{id:"a",pickSide:"Under",priceAmerican:115,onDraftKings:true}]}});
  assert.equal(r.priceAmerican,115);assert.equal(r.ticketSplit,null);
  const h={...base,source:"Beat the Streak",odds:null,gameTime:null,grade:{kind:"bts",playerId:42}};
  const b={playerId:42,game:{gameStartMs:Date.parse(kick),gamePk:1}};
  assert.equal(mk(h,{bts:{picks:[b]}}).line,0.5);
  assert.notEqual(mk(h,{bts:{picks:[b]}}).id,mk(h,{bts:{picks:[{...b,game:{...b.game,gamePk:2}}]}}).id);
});
test("partial writes never replace a complete original; races and restarts keep first terms",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"ciq-originals-"));
  try{
    const store=new EvidenceStore(dir);
    const first=mk();await store.put(first);
    await Promise.all(Array.from({length:8},(_,i)=>new EvidenceStore(dir).put({...first,priceAmerican:110+i})));
    assert.deepEqual(await new EvidenceStore(dir).get(first.id),first);
    assert.equal((await store.day(first.day)).length,1);
    assert.equal(await store.put({...first,gameTime:new Date(0).toISOString()}),null);
    const initial=await publishBoard(data,store);
    const changed=await publishBoard({lm:[{...game,moneyline:{...game.moneyline,awayCurrent:-197}}]},store);
    assert.equal(initial.logged[0].permanentId,changed.logged[0].permanentId);
    assert.equal(changed.logged[0].odds,"-145");
  }finally{await rm(dir,{recursive:true,force:true});}
});
test("timer captures with no browser; read-only archive serves by date and permanent ID",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"ciq-publisher-"));const app=express();const store=new EvidenceStore(dir);
  app.get("/api/line-movement",(_q,r)=>r.json(data.lm));
  for(const p of ["/api/line-movement/fade-public","/api/nfl/pick-of-week","/api/nfl/props","/api/bts-picks","/api/bts/ciq-streak","/api/bts-analytics","/api/nfl/props/graded"]) app.get(p,(_q,r)=>r.json({}));
  const server=app.listen(0,"127.0.0.1");await new Promise<void>(ok=>server.once("listening",ok));
  const old=process.env.PORT;process.env.PORT=String((server.address() as AddressInfo).port);
  const root="http://127.0.0.1:"+process.env.PORT;
  let published!:()=>void;const done=new Promise<void>(ok=>published=ok);
  const stop=registerOfficialBoard(app,store,()=>({demote:{Verified:true},target:70}),()=>published());
  try {
    await done;
    const board=await (await fetch(root+"/api/best-bets/board")).json();
    const original=await (await fetch(root+"/api/best-bets/originals/"+board.bets[0].permanentId)).json();
    const day=await (await fetch(root+"/api/best-bets/originals?date="+original.day)).json();
    assert.equal(original.pick,"Visitors ML");assert.equal(day.rows.length,1);
    // Tier rule (shared/best-bets-v2.ts): an unverified strategy card is saved as Tracking, not Strong.
    assert.equal(original.card.tier,"Tracking","original tier remains available for grading");
    assert.notEqual(board.bets[0].tier,"Strong");assert.equal(board.bets[0].odds,"-145");
    assert.match(board.bets[0].status.text,/PASS.*HOLD/);
  }finally{stop();server.closeAllConnections();server.close();if(old===undefined)delete process.env.PORT;else process.env.PORT=old;await rm(dir,{recursive:true,force:true});}
});
