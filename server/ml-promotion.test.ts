import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp,rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildBestBets } from "../shared/best-bets-board";
import { fixtureKey,iso,minute } from "./ml-evidence";
import { compare } from "./ml-model";
import { labelLocked,publicPolicy,qualify,reviewed,type Review } from "./ml-promotion";
import { canSwitch } from "../shared/board-lock";
import { publishBoard } from "./official-board";
import { EvidenceStore } from "./pick-evidence";

const now=Date.now(),start=iso(now+55*minute);
const game={sport:"nfl",away:"Miami Dolphins",home:"Green Bay Packers",start};
const review:Review={sport:"nfl",strategy:"form",version:"pregame-v1",reviewPR:1,distinctSettled:300,
  lastStudyGame:iso(now-600000),confirmationFrom:iso(now-500000),confirmationThrough:iso(now-500),expires:iso(now+600000),
  confirmationSettled:55,confirmed:true,wellCalibrated:true,coverageReviewed:true,winRate:.74,roi:.07,roiLow:.01,worse:.03,
  matchedAdvantage:.03,independentCLV:.01,pairedBrierGain:.001,pairedLogGain:.003};
const data={pow:{week:15,primary:{pickTeam:game.home,pickSide:"home",awayTeam:game.away,homeTeam:game.home,pickML:-950,grade:"A",gameTime:start}}};
const base=buildBestBets(data),report={at:iso(now),out:null,uncertain:null,players:[]};
const books=["draftkings","fanduel","betmgm"].map((book,i)=>({book,home:i?-240:-160,away:i?210:145,updated:iso(now),fair:i?.686:.601}));
const frame={fixture:fixtureKey(game),id:"fixture|decision|early",evidence:{game,data:{
  ...compare(game,books,{margin:0,rest:0,checked:iso(now),home:report,away:report,stop:null},null,false,now),
  captured:iso(now),window:"early"}}};
const policy={reviews:[review],frames:[frame]};

test("no reviewed league: even setting the switch cannot change today's cards",async()=>{
  const saved=process.env.ML_PUBLIC_ENABLED;
  try{
    process.env.ML_PUBLIC_ENABLED="true";assert.equal(await publicPolicy(now),null);
    assert.equal(base[0].odds,"-950");
    assert.deepEqual(buildBestBets(data,false),base);
  }finally{if(saved==null)delete process.env.ML_PUBLIC_ENABLED;else process.env.ML_PUBLIC_ENABLED=saved;}
});
test("validation demands a later cohort and all financial and forecast checks",()=>{
  assert.equal(reviewed(review,now),true);
  for(const patch of [{distinctSettled:299},{wellCalibrated:false},{confirmed:false},{confirmationSettled:0},{winRate:.6999},
    {roiLow:0},{worse:-.003},{independentCLV:0},{matchedAdvantage:0},{pairedLogGain:0},{pairedBrierGain:0},{coverageReviewed:false},
    {confirmationFrom:review.lastStudyGame},{expires:iso(now)},{version:"future"}])assert.equal(reviewed({...review,...patch},now),false);
});
test("the gated builder never manufactures a daily favorite or converts a minus spread",()=>{
  const g={id:"nba",sport:"nba",homeTeam:"Boston Celtics",awayTeam:"Milwaukee Bucks",gameTime:start,status:"scheduled",
    spread:{current:4,awayPublic:74},moneyline:{homeCurrent:-225,awayCurrent:200}};
  const filler={...g,spread:{current:4}};
  for(const x of [g,filler]){
    assert.ok(buildBestBets({lm:[x]}).some(b=>b.grade?.market==="ml"));
    assert.equal(buildBestBets({lm:[x]},true).filter(b=>b.grade?.market==="ml").length,0);
  }
});
test("active policy closes NHL and MLB bypasses without promoting held Tracking cards",()=>{
  for(const sport of ["NHL","MLB"]){
    const b={...base[0],sport,tier:"Tracking" as const,permanentId:"fixed",
      status:{state:"recommended" as const,text:"",since:iso(now)}};
    assert.deepEqual(qualify([b],policy,now),[]);
    assert.deepEqual(qualify([{...b,grade:{market:"spread"}}],policy,now),[]);
    const [held]=labelLocked([b],now);
    assert.equal(held.status?.state,"not_recommended");
    assert.equal(held.permanentId,b.permanentId);
    assert.equal(held.tier,"Tracking");
    assert.match(held.howTo!,/PASS.*HOLD/);
  }
});
test("weekly prices are rechecked, duplicate sides collapse and opposite sides fail closed",()=>{
  const picks=qualify([...base,...base],policy,now);
  assert.equal(picks.length,1);assert.equal(picks[0].odds,"-160");assert.match(picks[0].howTo!,/BET Green Bay Packers ML at -160 with DraftKings. Limit/);
  assert.equal(base[0].odds,"-950");
  assert.equal(qualify(base,policy,now+11*minute).length,0);
  assert.equal(qualify(base,{...policy,frames:[]},now).length,0);
  assert.equal(qualify([...base,{...base[0],grade:{market:"ml",side:"away"}}],policy,now).length,0);
  const expensive=structuredClone(frame);expensive.evidence.data.price=-950;expensive.evidence.data.books[0].home=-950;
  assert.equal(qualify(base,{...policy,frames:[expensive]},now).length,0);
});
test("a flip is not a switch without an exact reviewed offer; show the new quote, not an older ticket price",()=>{
  const [bet]=qualify(base,policy,now);
  const original={...base[0],pick:"Miami Dolphins ML",grade:{market:"ml",side:"away"},
    status:{state:"switched" as const,since:iso(now),switchTo:bet.pick,text:"Unreviewed flip"}};
  const offer={...bet,permanentId:"new-id",odds:"-175",status:{state:"recommended" as const,since:iso(now),text:""}};
  assert.equal(canSwitch(original.status),false);
  const status=labelLocked([original,offer],now)[0].status;
  assert.equal(canSwitch(status),true);
  assert.match(status!.switchTo!,/Green Bay Packers ML -160 at DraftKings \(limit -\d+\)/);
  assert.match(status!.text,/SWITCH only if unbought or exited/);
  assert.equal(canSwitch(labelLocked([original,offer],now+11*minute)[0].status),false);
  assert.equal(canSwitch(labelLocked([original,{...offer,reviewPR:undefined}],now)[0].status),false);
  for(const change of [{book:""},{price:-750},{limit:0},{updated:iso(now+minute)},{updated:iso(now-31*minute)}]){
    const invalid={...offer,mlQuote:{...offer.mlQuote!,...change}};
    const [before,after]=labelLocked([original,invalid],now);
    assert.equal(canSwitch(before.status),false);
    assert.match(after.status!.text,/PASS.*HOLD/);
  }
  assert.equal(canSwitch(labelLocked([original,offer,{...offer,permanentId:"ambiguous"}],now)[0].status),false);
});
test("after a price expires the saved card and grade survive, with explicit PASS and HOLD",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"ml-promo-"));
  try{
    const store=new EvidenceStore(dir),states=new Map();
    const first=await publishBoard(data,store,states,now,undefined,policy);
    const id=first.bets[0].permanentId!;
    assert.ok(id);assert.equal((await store.get(id))!.priceSource,"DraftKings");
    const entry=(await store.get(id))!.card!.entryAction;
    assert.ok(entry);
    assert.equal(first.logged[0].entryAction,entry);
    const {bets}=await publishBoard(data,store,states,now+11*minute,undefined,policy);
    assert.equal(bets.length,1);assert.equal(bets[0].permanentId,id);assert.equal(bets[0].odds,"-160");
    assert.equal(bets[0].status?.state,"not_recommended");assert.match(bets[0].status!.text,/PASS.*HOLD/);
    assert.equal((await store.get(id))!.priceAmerican,-160);
    assert.equal(bets[0].entryAction,entry);
  }finally{await rm(dir,{recursive:true,force:true});}
});
