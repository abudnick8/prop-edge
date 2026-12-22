import test from "node:test";
import assert from "node:assert/strict";
import { compare, history, PhaseB } from "./phase-b";
import { originalPick } from "./pick-evidence";

const now = Date.now();
const iso = (delta:number) => new Date(now + delta).toISOString();
const base:any = { sport:"NHL", id:"vs-game-puck", source:"Verified Strategy", pregameVerified:true,
  pick:"Visitors +1.5", odds:"-270", matchup:"Visitors @ Hosts", gameTime:iso(3600000),
  grade:{kind:"team",gameId:"game",market:"spread",side:"away",line:1.5},
  status:{state:"recommended",text:"Active"}, record:"Archive 999-1", edge:{model:99} };
const feed = {lm:[{id:"game",status:"scheduled",sourceCheck:{books:[{book:"Test",awaySpread:1.5,awaySpreadOdds:-270}]}}]};
const card = {...base, permanentId:originalPick(base,feed,now)!.id};
const log = (w=78,n=100,odds="-270") => Array.from({length:n},(_,i)=>({
  ...card, permanentId:"past-"+i, loggedAt:iso(-80000), gameTime:iso(-60000), gradedAt:iso(-5000),
  odds, result:i<w?"won":"lost", boardStatus:"recommended",
}));
const check = (rows=log(), bet=card, offers=[base]) => compare([bet],offers,feed,rows,now)[0];

test("resolve price from a matching book before grouping; -200 and -270 stay separate",()=>{
  const rows = log().concat(log(100,100,"-200").map(r=>({...r,permanentId:r.permanentId+"s"})));
  const c = check(rows,card,[{...base, odds:undefined}]);
  assert.equal(c.price,-270);
  assert.match(c.group!,/below -200/);
  assert.equal(c.live?.w,78);
  assert.equal(c.breakEven,72.97);
  assert.equal(c.verdict,"PAPER BET");
  assert.equal(check(rows,card,[{...base,odds:"-200"}]).live?.w,100);
});

test("99 decisions, high archive rate or a model cannot substitute for live evidence",()=>{
  assert.equal(check(log(99,99)).verdict,"PASS");
  assert.equal(check([]).live,null);
  assert.equal(check([]).verdict,"PASS");
  assert.equal(check(log(100,100)).verdict,"PAPER BET");
});

test("70% at -270 loses; 74% beats cost but not the two point cushion",()=>{
  const c = check(log(70));
  assert.ok(c.live!.units < 0);
  assert.ok(c.reasons.includes("No positive return"));
  assert.equal(check(log(74)).verdict,"PASS");
  assert.equal(check(log(75)).verdict,"PAPER BET");
  assert.equal(check(log(69,100,"-110"),card,[{...base,odds:"-110"}]).verdict,"PASS");
});

test("only unique priced pregame recommendations graded before the decision count",()=>{
  const [r] = log();
  const bad = [{dropped:true},{privateTracking:true},{result:"push"},{result:"void"},{odds:undefined},
    {odds:"x"},{boardStatus:"switched"},{boardStatus:"not_recommended"},{boardStatus:undefined},
    {loggedAt:r.gameTime},{gradedAt:iso(100)},{gradedAt:undefined}];
  const rows = bad.map((x,i)=>({...r,permanentId:"bad-"+i,...x}));
  assert.equal(history(rows,now).size,0);
  assert.equal(check([r,r]).live?.w,1);
});

test("a better quote never overrides PASS, a withdrawal, a switched side or an unverified rule",()=>{
  for (const patch of [{priceGate:"PASS"},{priceCheck:{verdict:"PASS"}},{status:{state:"recommended",text:"PASS for new entry"}},
    {status:{state:"not_recommended"}},{status:{state:"switched"}},{pregameVerified:false},{odds:null}])
    assert.equal(check(log(),{...card,...patch}).verdict,"PASS");
});

test("no price substitution when line changes, quote disappears or quotes conflict",()=>{
  const moved = {...base,grade:{...base.grade,line:2.5}};
  for (const offers of [[],[moved],[base,base]]) {
    const c=check(log(),card,offers);
    assert.equal(c.price,null);
    assert.equal(c.verdict,"PASS");
  }
  assert.equal(compare([card],[{...base,odds:null}],{},log(),now)[0].verdict,"PASS");
});

test("private and started cards are absent; preview-only mode makes no database calls",async()=>{
  const input = [card,{...card,privateTracking:true},{...card,gameTime:iso(0)}];
  const before=structuredClone(input);
  let calls=0;
  const b=new PhaseB(()=>log(),async()=>{calls++;return {rows:[]};},false);
  await b.observe(input,[base],feed,now);
  assert.equal(b.preview(now).current.length,1);
  assert.equal(b.preview(now+180001).current.length,0);
  assert.equal(calls,0);
  assert.deepEqual(input,before);
});

test("first decision survives changed prices and restart; settlement reads the original grade",async()=>{
  const rows=log();
  let writes=0, content:string|undefined;
  const db=async(sql:string,args:any[])=>{
    assert.equal(args[0],"best_bets_phase_b_v1.json");
    if(sql.startsWith("INSERT")) { writes++;content=args[1]; }
    return {rows:content?[{content}]:[]};
  };
  const a=new PhaseB(()=>rows,db,true);
  await a.observe([card],[base],feed,now);
  const b=new PhaseB(()=>rows,db,true);
  await b.observe([card],[{...base,odds:"-550"}],feed,now+1);
  assert.equal(writes,1);
  assert.equal(b.preview(now+1).current[0].verdict,"PASS");
  rows.push({...card,result:"won",gradedAt:iso(4000000)});
  assert.equal(b.preview(now+4000000).paper.units,0.37);
  assert.equal(b.preview(now+4000000).baseline.w,1);
});

test("database failure leaves original and preview intact and retries on refresh",async()=>{
  let retry=false;
  const b=new PhaseB(()=>log(),async(_,args)=>{
    if(!retry) throw Error("offline");
    return {rows:args[1]?[{content:args[1]}]:[]};
  },true);
  await b.observe([card],[base],feed,now);
  assert.equal(b.preview(now).delayed,true);
  assert.equal(b.preview(now).saved,0);
  retry=true;
  await b.observe([card],[base],feed,now+1);
  assert.equal(b.preview(now+1).saved,1);
  assert.equal(b.preview(now+1).delayed,false);
});
