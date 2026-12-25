import test from "node:test";
import assert from "node:assert/strict";
import {scan,grade} from "./coverage";
import {journal,readCoverage} from "./coverage-job";

const now=Date.now(),gameTime=new Date(now+3600000).toISOString();
const game={sport:"NFL",awayTeam:"Los Angeles Rams",homeTeam:"Seattle Seahawks",gameTime,
  moneyline:{awayCurrent:125,homeCurrent:-140,awayMoney:65,awayPublic:50,homeMoney:35,homePublic:50},
  spread:{current:3,awayOdds:-108,homeOdds:-115},total:{current:44,overOdds:-101,underOdds:-119}};
const prop={team:"LAR",opponent:"SEA",homeAway:"away",playerName:"Runner",gameTime,
  market:"Rush Yds O/U",pickSide:"Over",line:50.5,priceAmerican:-105,modelPct:60};
test("canonical aliases join across feeds; leagues, pair order and doubleheaders stay separate",()=>{
  const batch=scan({today:[game],week:[game],props:[prop,prop],
    next:[{...game,gameTime:new Date(now+7200000).toISOString()},{...game,sport:"NBA"},
      {...game,awayTeam:game.homeTeam,homeTeam:game.awayTeam}]},now);
  assert.equal(batch.rows.length,25);
  assert.equal(new Set(batch.rows.map(r=>r.fixture)).size,4);
  assert.equal(batch.rows.find(r=>r.prop)?.action,"LEAN");
});
test("six sides, opposite signs, split evidence, no synthetic odds and conflict before lean",()=>{
  const {rows}=scan({today:[game]},now);
  assert.equal(rows.length,6);
  const away=rows.find(r=>r.market==="moneyline"&&r.side==="away")!;
  assert.equal(away.action,"WATCH");assert.equal(away.tickets,50);
  assert.equal(rows.find(r=>r.market==="spread"&&r.side==="home")?.line,-3);
  assert.equal(scan({today:[{...game,verify:{status:"conflict"}}],props:[prop]},now).rows.find(r=>r.prop)?.action,"PASS");
  assert.equal(scan({props:[{...prop,priceAmerican:null}]},now).rows.find(r=>r.prop)?.action,"WAITING");
  assert.equal(scan({props:[{...prop,priceAmerican:-300}]},now).rows.find(r=>r.prop)?.action,"PASS");
  assert.ok(scan({today:[game]},now+3600000).rows.every(r=>r.action==="LOCKED"));
});
test("settle priced passes on original signed lines, push, no prop or missing price grading",()=>{
  const {rows}=scan({today:[game],props:[prop]},now);
  const score={away:20,home:24};
  const result=(m:string,s:string)=>grade(rows.find(r=>r.market===m&&r.side===s)!,score);
  assert.deepEqual(result("moneyline","away"),{result:"lost",units:-1});
  assert.equal(result("spread","home")?.result,"won");
  assert.equal(result("total","under")?.result,"push");
  assert.equal(result("prop","over"),null);
  assert.equal(grade({...rows[0],price:null},score),null);
});
test("exclude contracts, use selected-side prices for DraftKings totals",()=>{
  const bet={...game,source:"draftkings",status:"open",betType:"total",line:43,title:"A @ B — Under",overOdds:-121,underOdds:103};
  const batch=scan({open:[bet,{...bet,source:"kalshi",gameTime:new Date(now+9300000)}]},now);
  assert.equal(batch.unmatched.contracts,1);assert.equal(batch.rows.length,6);
  assert.equal(batch.rows.find(r=>r.side==="under")?.price,-121);
  const synthetic=scan({open:[{...bet,overOdds:-110}]},now).rows.find(r=>r.side==="under")!;
  assert.equal(synthetic.action,"WAITING");
  assert.equal(grade(synthetic,{home:7,away:10}),null);
});
test("failed feeds do not suppress healthy arrays; kill switches prevent reads",async()=>{
  const calls:string[]=[];
  const result=await readCoverage(async path=>{
    calls.push(path);
    if(path==="feature-flags")return {line_movement:{enabled:true},all_picks:{enabled:true,kill_switch:true}};
    if(path.endsWith("today"))return [game];
    if(path.endsWith("week"))return {games:[game]};
    throw Error();
  },async()=>{throw Error("blocked")});
  assert.equal(calls.length,5);assert.equal(result.rows.length,6);assert.ok(result.partial);
  assert.equal(result.feeds.filter(f=>f.state==="failed").length,2);
});
test("completed scoreboard only; conflicting final withheld; missing score never becomes zero",()=>{
  const final={...game,status:"final",finalScore:{away:20,home:24}};
  const live={sport:"NFL",date:gameTime,status:{completed:true,state:"post"},teams:[
    {homeAway:"away",displayName:"LA Rams",score:"17"},{homeAway:"home",displayName:game.homeTeam,score:"24"}]};
  assert.equal(scan({previous:[final]},now+7200000).finals.size,1);
  assert.equal(scan({previous:[final],live:[live]},now+7200000).finals.size,0);
  assert.equal(scan({previous:[{...final,finalScore:{away:null,home:24}}]},now+7200000).finals.size,0);
});
test("optional isolated SQL integration: preserve first evidence, revisions, exact finals and grade once",
  {skip:!process.env.COVERAGE_TEST_PGLITE},async()=>{
    const {PGlite}=await import(process.env.COVERAGE_TEST_PGLITE!);
    const db=new PGlite();
    const q=db.query.bind(db),at=(n:number)=>new Date(now+n).toISOString();
    try{
      const initial=scan({today:[game]},now);
      await journal(q,initial,at(0));
      await journal(q,initial,at(10));
      const changed=scan({today:[{...game,spread:{current:7,homeOdds:105,awayOdds:105}}]},now);
      const [s]=await journal(q,changed,at(20));
      assert.equal(s.saved,6);assert.equal(s.revisions,2);
      const original=(await q("SELECT * FROM brain_paper WHERE original->>'market'='spread' AND original->>'side'='home'")).rows[0];
      assert.equal(original.original.line,-3);assert.equal(original.priced.price,-115);
      assert.equal(original.latest.line,-7);
      const final={...game,status:"final",finalScore:{away:20,home:24}};
      const finish=(x:any)=>journal(q,scan({previous:[x]},now+7200000),at(7200000));
      assert.equal((await finish({...final,gameTime:at(3500000)}))[0].won,0);
      const [out]=await finish(final);
      assert.deepEqual([out.won,out.lost,out.push],[2,2,2]);
      assert.ok(Math.abs(out.units-(100/140+100/115-2))<1e-6);
      assert.deepEqual((await finish({...final,finalScore:{away:50,home:24}}))[0],out);
    }finally{await db.close()}
  });
