import test from "node:test";
import assert from "node:assert/strict";
import {scan,grade} from "./coverage";
import {journal,readCoverage} from "./coverage-job";
import {createBoardBrain,observedFeed} from "./brain-board";

const now=Date.now(),gameTime=new Date(now+3600000).toISOString();
const game={sport:"NFL",awayTeam:"Los Angeles Rams",homeTeam:"Seattle Seahawks",gameTime,
  moneyline:{awayCurrent:125,homeCurrent:-140,awayMoney:65,awayPublic:50,homeMoney:35,homePublic:50},
  spread:{current:3,awayOdds:-108,homeOdds:-115},total:{current:44,overOdds:-101,underOdds:-119}};
const prop={team:"LAR",opponent:"SEA",homeAway:"away",playerName:"Runner",gameTime,
  market:"Rush Yds O/U",pickSide:"Over",line:50.5,priceAmerican:-105,modelPct:60};
for(const [sport,awayTeam,homeTeam,away,home] of [
  ["NHL","Minnesota Wild","Pittsburgh Penguins","Wild","Penguins"],
  ["NBA","Miami Heat","New York Knicks","Heat","Knicks"],
  ["NFL","Buffalo Bills","Miami Dolphins","Bills","Dolphins"],
  ["MLB","Boston Red Sox","New York Yankees","Red Sox","Yankees"],
]){
  test(sport+" live nicknames join only one ordered fixture and never redirect settlement",()=>{
    const full={...game,sport,awayTeam,homeTeam};
    const feed={sport,date:gameTime,status:{state:"in"},teams:[
      {homeAway:"away",displayName:away,score:"4"},{homeAway:"home",displayName:home,score:"2"}]};
    const batch=scan({today:[full],live:[feed]},now);
    assert.equal(batch.rows.length,6);
    assert.ok(batch.rows.every(r=>r.away===awayTeam&&r.home===homeTeam&&r.action==="LOCKED"&&
      r.outcome==="live"&&r.sources.includes("live")));
    const final={...feed,status:{state:"post",completed:true}};
    const after=now+7200000;
    const ended=scan({today:[full],live:[final]},after);
    assert.equal(ended.rows.find(r=>r.market==="moneyline"&&r.side==="away")?.outcome,"win");
    assert.deepEqual(ended.finals,scan({live:[final]},after).finals);
    assert.equal(ended.finals.has(batch.rows[0].fixture),false);
    const ambiguous=scan({today:[full,{...full,awayTeam:"Other "+away}],live:[feed]},now);
    assert.equal(ambiguous.rows.length,18);
    assert.equal(ambiguous.rows.filter(r=>r.outcome==="live").length,6);
    for(const other of [{...full,gameTime:new Date(now+7200000).toISOString()},
      {...full,sport:sport==="NBA"?"NFL":"NBA"},{...full,awayTeam:homeTeam,homeTeam:awayTeam}])
      assert.equal(scan({today:[other],live:[feed]},now).rows.length,12);
  });
}
test("canonical aliases join across feeds; leagues, pair order and doubleheaders stay separate",()=>{
  const batch=scan({today:[game],week:[game],props:[prop,prop],
    next:[{...game,gameTime:new Date(now+7200000).toISOString()},{...game,sport:"NBA"},
      {...game,awayTeam:game.homeTeam,homeTeam:game.awayTeam}]},now);
  assert.equal(batch.rows.length,25);
  assert.equal(new Set(batch.rows.map(r=>r.fixture)).size,4);
  assert.equal(batch.rows.find(r=>r.prop)?.action,"LEAN");
});
test("Game Scan explains each matchup without changing any decision, omitting evidence after start",()=>{
  const input={today:[game]},profiles={leagues:{},notes:{}};
  const {rows}=scan(input,now,undefined,profiles);
  assert.equal(rows.length,6);
  assert.deepEqual(rows.map(r=>r.action),scan(input,now).rows.map(r=>r.action));
  assert.ok(rows.every(r=>r.matchupDecision?.verdict==="unavailable"&&r.reason.includes("Matchup: ")));
  assert.ok(scan(input,now+3600000,undefined,profiles).rows.every(r=>!r.matchupReview));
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
  },async()=>{throw Error("blocked")},undefined,key=>{assert.equal(key,"line-movement?day=today");return [game]});
  assert.equal(calls.length,4);assert.equal(result.rows.length,6);assert.ok(result.partial);
  assert.equal(result.feeds.filter(f=>f.state==="failed").length,2);
});
test("completed scoreboard only; conflicting final withheld; missing score never becomes zero",()=>{
  const final={...game,status:"final",finalScore:{away:20,home:24}};
  const live={sport:"NFL",date:gameTime,status:{completed:true,state:"post"},teams:[
    {homeAway:"away",displayName:"LA Rams",score:"17"},{homeAway:"home",displayName:game.homeTeam,score:"24"}]};
  assert.equal(scan({previous:[final]},now+7200000).finals.size,1);
  assert.equal(scan({previous:[final],live:[live]},now+7200000).finals.size,0);
  assert.equal(scan({previous:[{...final,finalScore:{away:null,home:24}}]},now+7200000).finals.size,0);
  assert.equal(scan({live:[{...live,teams:[{...live.teams[0],score:"0"},live.teams[1]]}]},now+7200000).finals.size,0);
});
test("publisher taps expire, no extra official feed GETs or private inventory, empty MLB slate healthy",async t=>{
  t.mock.method(globalThis,"fetch",async (url:string)=>Response.json(url.includes("bts-picks")?
    {error:"No MLB games scheduled",picks:[]}:url.includes("day=today")?[game]:
    url.includes("nfl/props")?{props:[prop]}:{games:[]}));
  await createBoardBrain(()=>null,()=>now)();
  assert.throws(()=>observedFeed("nfl/props",now+180000));
  const calls:string[]=[];
  const result=await readCoverage(async path=>{
    calls.push(path);
    if(path==="feature-flags")return Object.fromEntries(["all_picks","line_movement","live_scores","bts"].map(k=>[k,{enabled:true}]));
    return path==="live-scores"?{sports:{}}:[];
  },async()=>[{...game,privateTracking:true,title:"private",status:"open",betType:"moneyline"}]);
  assert.equal(result.feeds.filter(f=>f.state!=="ok").length,0);
  assert.equal(calls.length,5);assert.equal(result.rows.length,7);
  assert.ok(!calls.some(p=>p.includes("today")||p.includes("nfl")||p.includes("bts")));
});
test("no unsupported fixtures or banned MLB props; absent split means waiting",()=>{
  const base={...game,status:"open",source:"draftkings",sport:"MLB",playerName:"Hitter",betType:"player_prop"};
  const open=[{...base,betType:"future"},{...base,privateTracking:true},{...base,statName:"Triples"},
    {...base,teamStats:{statType:"home_runs",pickSide:"UNDER"}}];
  assert.equal(scan({open},now).rows.length,0);
  const rows=scan({today:[game]},now).rows;
  assert.equal(rows.find(r=>r.market==="total")?.action,"WAITING");
});
test("exact book line only and mismatched spreads never settle",()=>{
  const x={...game,spread:{current:3},sourceCheck:{books:[
    {book:"Wrong",awaySpread:2,awaySpreadOdds:104},{book:"Right",awaySpread:3,awaySpreadOdds:-115}]}};
  const find=(rows:ReturnType<typeof scan>["rows"])=>rows.find(r=>r.side==="away"&&r.market==="spread")!;
  const selected=find(scan({today:[x]},now).rows);
  assert.equal(selected.price,-115);assert.ok(selected.sources.includes("Right"));
  const bad=find(scan({today:[x],week:[{...game,spread:{current:7}}]},now).rows);
  assert.equal(bad.action,"PASS");assert.equal(grade(bad,{home:7,away:14}),null);
});
test("shared opposing money vs movement veto overrides a positive model in all four leagues",()=>{
  const split={awayPublic:35,homePublic:65,awayMoney:60,homeMoney:40};
  for(const sport of ["NBA","NFL","MLB","NHL"]){
    const x={...game,sport,moneyline:{...game.moneyline,...split,awayOpen:-150,homeOpen:140},
      spread:{...game.spread,...split,open:1},total:{...game.total,open:46,overPublic:35,underPublic:65,overMoney:60,underMoney:40}};
    const batch=scan({today:[x],nfl:sport==="NFL"?[{...x,commenceTime:gameTime,pickSide:"away",modelWinPct:70}]:[]},now);
    assert.ok(batch.rows.every(r=>r.conflict&&r.action==="PASS"&&r.price===null));
  }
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
      assert.deepEqual([out.pass_won,out.pass_lost,out.pass_push],[1,0,0]);
      assert.ok(Math.abs(out.pass_units-100/140)<1e-6);
      assert.ok(Math.abs(out.units-(100/140+100/115-2))<1e-6);
      assert.deepEqual((await finish({...final,finalScore:{away:50,home:24}}))[0],out);
    }finally{await db.close()}
  });
