import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { randomBytes } from "node:crypto";

const now=Date.now(),iso=(n:number)=>new Date(n).toISOString();
const game={sport:"nba",home:"Home",away:"Away",start:iso(now-60_000)};
const card={id:"bp_"+"a".repeat(64),state:"recommended",side:"home",price:-200,forecast:.73};
function event(id:string,kind:string,age:number,data:any){
  return {id,kind,fixture:"one",observed:iso(now-age*60_000),evidence:{game,data},home:110,away:100,close_home:.70,close_at:iso(now-6*60_000)};
}
const testData={version:"pregame-v1",side:"home",price:-150,book:"fanduel",market:.63,rows:[{strategy:"combined",action:"BET",eligible:true,p:.65}]};
const board=event("board","board",91,{cards:[card],conflict:false});
const first=event("early","decision",90,testData),second=event("late","decision",5,{...testData,price:-300,rows:[{strategy:"combined",action:"PASS",p:.68,eligible:true}]});
const opts={sport:"nba",strategy:"combined" as const,book:"all",band:"all",version:"pregame-v1"};
test("server rejects unsigned and member access, authenticates owner and validates exit confirmation",async()=>{
  process.env.JWT_SECRET=randomBytes(32).toString("hex");
  const {registerScorecard}=await import("./ml-scorecard");
  const {signJWT}=await import("./auth");
  const app=express();app.use(express.json());
  let writes=0;
  registerScorecard(app,async text=>{
    if(text.includes("INSERT"))writes++;
    return {rows:[board,first,second]};
  },()=>true);
  const server=app.listen(0,"127.0.0.1");
  await new Promise(resolve=>server.once("listening",resolve));
  try{
    const url="http://127.0.0.1:"+(server.address() as any).port+"/api/owner/moneyline/";
    function headers(isOwner:boolean){return {authorization:"Bearer "+signJWT({userId:1,email:"test@example.invalid",tier:"basic",isOwner}),"content-type":"application/json"};}
    assert.equal((await fetch(url+"scorecard")).status,401);
    assert.equal((await fetch(url+"scorecard",{headers:headers(false)})).status,403);
    const response=await fetch(url+"scorecard",{headers:headers(true)});
    assert.equal(response.status,200);assert.match(response.headers.get("cache-control")!,/no-store/);
    assert.equal((await fetch(url+"scorecard?strategy=bad",{headers:headers(true)})).status,400);
    const nhl=await fetch(url+"scorecard?sport=nhl",{headers:headers(true)});
    assert.equal(nhl.status,200);
    assert.equal((await nhl.json()).filter.version,"nhl-form-v1");
    assert.equal((await fetch(url+"scorecard?sport=nhl&version=pregame-v1",{headers:headers(true)})).status,400);
    const send=(owner:boolean,confirmed:boolean)=>fetch(url+"exit",{method:"POST",headers:headers(owner),body:JSON.stringify({id:card.id,net:.92,confirmed})});
    assert.equal((await send(false,true)).status,403);
    assert.equal((await send(true,false)).status,400);assert.equal(writes,0);
    assert.equal((await send(true,true)).status,201);assert.equal(writes,1);
  }finally{server.close();}
});
test("one fixture, distinct prices, passes, CLV and confirmed exit never cross-grade",async()=>{
  const {summarize}=await import("./ml-scorecard");
  const rows=[second,first,board,event("exit","exit",45,{net:.91,id:card.id})];
  const r=summarize(rows,opts,now);
  assert.equal(r.first.units,.666667);assert.equal(r.original.units,.5);assert.equal(r.market.units,.666667);
  assert.equal(r.latest.games,1);assert.equal(r.latest.passes,1);assert.equal(r.latest.w,0);
  assert.equal(r.latest.closes,0);assert.equal(r.first.closes,1);assert.ok(r.first.worse!<r.first.roi!);
  assert.equal(r.exits.units,-.09);assert.equal(r.first.calibration[0].n,1);
  const restricted=summarize(rows,{...opts,band:"heavy"},now);
  assert.equal(restricted.first.games,0);assert.equal(restricted.latest.games,1);
  assert.equal(summarize(rows,{...opts,book:"draftkings"},now).first.games,0);
});
test("no late, duplicated or cross-sport wins; ties push and pass conflicts stay separate",async()=>{
  const {summarize}=await import("./ml-scorecard");
  const r=summarize([{...first,away:110},first,{...second,observed:iso(now)},event("c","board",60,{conflict:true,cards:[card,{...card,id:"b",side:"away"}]})],opts,now);
  assert.equal(r.first.games,1);assert.equal(r.first.push,1);assert.equal(r.first.roi,null);
  assert.equal(r.original.passes,1);assert.equal(r.tickets.games,2);
  assert.equal(summarize([first],{...opts,sport:"nfl"},now).first.games,0);
});
