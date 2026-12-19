import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {randomBytes} from "node:crypto";
process.env.JWT_SECRET=randomBytes(32).toString("hex");
const {performance,registerPerformance}=await import("./ml-performance");
const {fixtureKey,iso,minute}=await import("./ml-evidence");
const {edgeVersion}=await import("./ml-favorite-edge");
const filter={sport:"nba",feed:"prop",window:"late",paired:false,terms:"action"} as const;
const t=Date.parse("2026-12-19T01:00:00Z"),now=t+60*minute;
function frame(id="one",at=t){
  const game={sport:"nba",home:"Denver Nuggets",away:"Boston Celtics",event:id,start:iso(t+8*minute)} as const;
  const fixture=fixtureKey(game),observed=iso(at);
  const input={fixture,event:id,at:observed,captured:observed,cutoff:game.start,window:"late",snapshot:"abc",
    side:"home",price:-200,books:["draftkings","fanduel","betmgm"].map(book=>({book,fair:.65,home:-200,away:180}))};
  const read={value:true,confirms:true,prop:{gap:true,toward:true,combined:true},play:{gap:false,toward:null,combined:false}};
  const data={snapshot:"abc",book:"betmgm",side:"home",price:-200,window:"late",edge:{input,read,version:edgeVersion}};
  return {id,fixture,observed,kind:"decision",home:110,away:100,close_at:iso(t+minute),close_home:.70,evidence:{game,data}};
}
test("latest saved frame wins before filtering, independent of order or result",()=>{
  const e=frame(),last=frame("one",t+minute);
  last.evidence.data.edge.read.prop.gap=false;
  const a=performance([last,e,e],filter,now);
  assert.equal(a.games,1);
  assert.equal(a.rows[0].stats.units,.5);
  assert.equal(a.rows[0].stats.closes,0);
  assert.equal(a.rows[1].stats.passes,1);
  assert.equal(a.rows[1].stats.rate,null);
  last.evidence.data.price=-201;
  assert.equal(performance([last,e],filter,now).rows[0].stats.missing,1);
});
test("distinct outcomes, sample coverage and independent closing value",()=>{
  const e=frame();
  const a=performance([e],filter,now);
  assert.equal(a.comparable,1);
  assert.ok(a.rows.every(r=>r.stats.w===1&&r.stats.worse!<.5&&Math.abs(r.stats.clv!-.05)<1e-8));
  assert.equal(performance([e],filter,t).rows[0].stats.pending,1);
  assert.equal(performance([{...e,home:100}],filter,now).rows[0].stats.push,1);
  assert.equal(performance([{...e,home:99}],filter,now).rows[0].stats.roi,-1);
  const play={...filter,feed:"play"} as const;
  const b=performance([{...e,disposition:"void"}],play,now);
  assert.equal(b.rows[0].stats.voids,1);
  assert.equal(b.rows[1].stats.passes,1);
  assert.equal(b.rows[2].stats.missing,1);
  assert.equal(b.rows[2].stats.passes,0);
  assert.equal(performance([e],{...play,paired:true},now).rows[0].stats.games,0);
});
test("exclude stale versions, mismatched identities, cutoffs and other windows",()=>{
  const e=frame(),x=frame("other");
  assert.equal(performance([e,x],filter,now).excluded,1);
  assert.equal(performance([e],{...filter,window:"early"},now).games,0);
  assert.equal(performance([{...e,cutoff:iso(t)}],filter,now).games,0);
  e.evidence.data.edge.version="old";
  assert.equal(performance([e],filter,now).games,0);
});
test("owner-only endpoint validates cohorts and prevents caching",async()=>{
  const {signJWT}=await import("./auth");
  const app=express();registerPerformance(app,async()=>({rows:[]}),()=>true);
  const server=app.listen(0,"127.0.0.1");await new Promise(resolve=>server.once("listening",resolve));
  try{
    const url="http://127.0.0.1:"+(server.address() as any).port+"/api/owner/moneyline/performance?sport=";
    const opts=(isOwner:boolean)=>({headers:{authorization:"Bearer "+signJWT({userId:1,email:"test@example.invalid",tier:"basic",isOwner})}});
    assert.equal((await fetch(url+"nba")).status,401);
    assert.equal((await fetch(url+"nba",opts(false))).status,403);
    assert.equal((await fetch(url+"nhl",opts(false))).status,403);
    assert.equal((await fetch(url+"nhl&feed=prop",opts(true))).status,400);
    const nhl=await (await fetch(url+"nhl",opts(true))).json();
    assert.equal(nhl.filter.feed,"play");assert.equal(nhl.games,0);
    assert.equal(nhl.history.gap.w,195);
    assert.ok(nhl.rows.every((r:{stats:{games:number;rate:number|null}})=>r.stats.games===0&&r.stats.rate===null));
    for(const q of ["nba&terms=listed","mlb&feed=play","nfl&window=early&paired=true","nba&feed=x"])
      assert.equal((await fetch(url+q,opts(true))).status,400);
    const r=await fetch(url+"nba",opts(true));
    assert.equal(r.status,200);assert.match(r.headers.get("cache-control")!,/no-store/);
    assert.equal((await r.json()).games,0);
  }finally{server.close();}
});
