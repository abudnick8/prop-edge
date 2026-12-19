import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import type { Game, League } from "./ml-propline-match";
import type { MLQuery } from "./ml-evidence";

process.env.JWT_SECRET = randomBytes(32).toString("hex");
const { officialGame, quoteAt, validateSlate, sports } = await import("./ml-propline-match");
const { capturePropLine, claimSlate, propLineDDL, propLineReport, startPropLine } = await import("./ml-propline");
const { iso, minute, mlDDL, boardAudit } = await import("./ml-evidence");
const { etDay } = await import("./odds-snapshots");
const now = Date.now(), start = iso(now+115*minute);
const nfl:Game = {sport:"nfl",home:"Philadelphia Eagles",away:"Seattle Seahawks",event:"sea-phi",start};
const nba:Game = {sport:"nba",home:"Denver Nuggets",away:"Los Angeles Lakers",event:"lal-den",start};
const mlb:Game = {sport:"mlb",home:"New York Yankees",away:"Tampa Bay Rays",event:"tb-nyy",start};
function snap(g:Game, at=now) {
  return {id:33,plan_key:"snapshot",captured_at:iso(at-minute),bookmakers:[{
    key:"draftkings",markets:[{key:"h2h",lastUpdate:iso(at-2*minute),
      outcomes:[{name:g.home,price:145},{name:g.away,price:-160}]}]
  }]};
}
function payload(g:Game, at=now):any {
  const [home,away] = {nfl:["espn.nfl:21","espn.nfl:26"],nba:["nba:1610612743","nba:1610612747"],mlb:["mlb:147","mlb:139"]}[g.sport];
  return {sport:sports[g.sport],source:"draftkings",source_updated_at:iso(at-3*minute),fetched_at:iso(at-minute),count:1,
    games:[{event_id:53197,dk_event_id:"34118079",commence_time:g.start,
      home_team:g.sport==="nfl"?"PHI Eagles":g.home, away_team:g.sport==="nfl"?"SEA Seahawks":g.away,
      home_team_id:home,away_team_id:away,markets:{moneyline:[
        {side:"home",team_id:home,point:null,price:145,bets_pct:36,handle_pct:27,last_change_at:iso(at-minute)},
        {side:"away",team_id:away,point:null,price:-160,bets_pct:64,handle_pct:73,last_change_at:iso(at-60*minute)}
      ]}}]};
}
function schedule(g:Game,gamePk=823543,gameNumber=1,doubleHeader="N") {
  return {gamePk,gameNumber,doubleHeader,gameDate:g.start,officialDate:etDay(Date.parse(g.start)),gameType:"R",
    status:{abstractGameState:"Preview",detailedState:"Scheduled",startTimeTBD:false},
    teams:{home:{team:{name:g.home,id:147}},away:{team:{name:g.away,id:139}}}};
}
function scheduleFor(g:Game,games:any[]) {
  return {dates:[{date:etDay(Date.parse(g.start)),games}]};
}
function validate(g:Game,p:any=payload(g),received=now,at=now) {
  return validateSlate(g,quoteAt(g,snap(g),now)!,null,p,received,at);
}

test("ID-backed NFL aliases, separate board/fetch/selection clocks and favorite price",()=>{
  const result = validate(nfl);
  assert.equal(result.reason,"captured");
  const d = result.evidence;
  assert.equal(d.side,"away"); assert.equal(d.home.tickets,36); assert.equal(d.away.handle,73);
  assert.equal(d.sourceUpdated,iso(now-3*minute)); assert.equal(d.fetched,iso(now-minute));
  assert.equal(d.away.lastChange,iso(now-60*minute)); assert.equal(d.bothRecentlyChanged,false);
  const p=payload(nfl);
  p.games[0].markets.moneyline[1].last_change_at=iso(now-5*minute);
  assert.equal(validate(nfl,p).evidence?.bothRecentlyChanged,true);
  assert.equal(validate(nfl,payload(nfl),now+1).reason,"clock or freshness");
  assert.equal(validate(nfl,payload(nfl),now,now+31*minute).reason,"clock or freshness");
});

test("bad clocks, prices, team IDs, duplicates and incomplete pairs fail closed",()=>{
  const bad:((p:any,r:any,h:any,a:any)=>void)[]=[
    p=>p.source="playbook", p=>p.sport="basketball_nba", p=>p.count=2,
    p=>p.source_updated_at=null, p=>p.source_updated_at=iso(now-31*minute),
    p=>p.source_updated_at=iso(now), p=>p.fetched_at=iso(now+1), p=>p.fetched_at="yesterday",
    (p,r)=>r.home_team="Eagles", (p,r)=>r.away_team_id="espn.nfl:9",
    (p,r)=>r.live=true, (p,r)=>r.event_id=null, (p,r)=>r.dk_event_id=null,
    (p,r)=>r.commence_time=iso(Date.parse(start)+10*minute),
    (p,r)=>{p.games.push({...r,home_team_id:"espn.nfl:22"});p.count++;},
    (p,r)=>{p.games.push({...r,event_id:9,dk_event_id:"999"});p.count++;},
    (p,r)=>r.markets.moneyline.pop(), (p,r)=>r.markets.moneyline=null,
    (p,r,h)=>h.side="away", (p,r,h)=>h.team_id=r.away_team_id, (p,r,h)=>h.point=0,
    (p,r,h)=>h.bets_pct=null, (p,r,h)=>h.bets_pct="36", (p,r,h)=>h.handle_pct=-1,
    (p,r,h)=>h.bets_pct=101, (p,r,h)=>h.handle_pct=96, (p,r,h)=>h.price=70,
    (p,r,h)=>h.price=150, (p,r,h)=>h.last_change_at=iso(now), (p,r,h,a)=>a.last_change_at=null
  ];
  for(const mutate of bad){
    const p=payload(nfl),r=p.games[0];mutate(p,r,r.markets.moneyline[0],r.markets.moneyline[1]);
    assert.notEqual(validate(nfl,p).reason,"captured",String(mutate));
  }
  assert.equal(validate(nfl,{...payload(nfl),count:0,games:[],source_updated_at:null}).reason,"empty slate");
});

test("NBA permits only a unique, verified +10 minute event and never extends cutoff",()=>{
  const p=payload(nba),r=p.games[0];
  r.commence_time=iso(Date.parse(start)+10*minute);
  assert.equal(validate(nba,p).reason,"captured");
  assert.equal(validateSlate(nba,quoteAt(nba,snap(nba),now)!,null,p,now,now,Date.parse(start)-10*minute).reason,"event conflict");
  assert.notEqual(validate(nba,p,Date.parse(start),Date.parse(start)).reason,"captured");
  r.commence_time=iso(Date.parse(start)+9*minute);
  assert.notEqual(validate(nba,p).reason,"captured");
  r.commence_time=start;r.away_team="Lakers";
  assert.notEqual(validate(nba,p).reason,"captured");
  r.away_team="LA Lakers"; r.home_team_id="nba:1610612747";
  assert.notEqual(validate(nba,p).reason,"captured");
});

test("MLB requires official gamePk, game number and exact ordered teams for both games",()=>{
  const one={...mlb,start:"2026-09-22T17:05:00Z"},two={...mlb,start:"2026-09-22T23:05:00Z",event:"night"};
  const a=schedule(one,823543,1,"S"),b=schedule(two,823494,2,"S");
  const slate=scheduleFor(one,[b,a]);
  assert.equal(officialGame(one,slate)?.gamePk,823543);
  assert.equal(officialGame(two,slate)?.gamePk,823494);
  assert.equal(officialGame(two,slate)?.gameNumber,2);
  const at=Date.parse(two.start)-60*minute, p=payload(two,at);
  p.games.push({...payload(one,at).games[0],event_id:992,dk_event_id:"993"});p.count++;
  const price=quoteAt(two,snap(two,at),at)!;
  assert.equal(validateSlate(two,price,officialGame(two,slate),p,at,at).reason,"captured");
  assert.notEqual(validateSlate(two,price,null,p,at,at).reason,"captured");
  for (const changes of [{gamePk:null},{gameNumber:1},{gameDate:one.start},{resumedFrom:one.start},
    {resumeDate:two.start},{rescheduledFrom:one.start},{status:{...b.status,startTimeTBD:true}},
    ...["Postponed","Suspended","Final","In Progress"].map(detailedState=>({status:{...b.status,detailedState}}))]) {
    assert.equal(officialGame(two,scheduleFor(two,[a,{...b,...changes}])),null);
  }
  assert.equal(officialGame(two,scheduleFor(two,[b])),null);
  assert.equal(officialGame({...two,away:two.home,home:two.away},slate),null);
});

test("only a fresh two-way full-game DraftKings price can open a window",()=>{
  assert.equal(quoteAt(nfl,snap(nfl),now)?.window,"early");
  assert.equal(quoteAt({...nfl,start:iso(now+7*minute)},snap(nfl),now)?.window,"close");
  assert.equal(quoteAt({...nfl,start:iso(now+20*minute)},snap(nfl),now),null);
  assert.equal(quoteAt(nfl,snap(nfl,now-12*minute),now),null);
  for(const market of ["spreads","totals","h2h_1st_5_innings"]){
    const s=snap(mlb);s.bookmakers[0].markets[0].key=market;
    assert.equal(quoteAt(mlb,s,now),null);
  }
  const partial=snap(nfl); partial.bookmakers[0].markets[0].outcomes.pop();
  assert.equal(quoteAt(nfl,partial,now),null);
  const stale=snap(nfl);stale.bookmakers[0].markets[0].lastUpdate=iso(now-31*minute);
  assert.equal(quoteAt(nfl,stale,now),null);
});

test("disabled feed makes no queries and private diagnostics reject anonymous and member access", async()=>{
  delete process.env.PROPLINE_API_KEY;
  const {signJWT}=await import("./auth");
  const app=express();let calls=0;
  startPropLine(app,async()=>{calls++;return {rows:[]};});
  const server=app.listen(0,"127.0.0.1");await new Promise(resolve=>server.once("listening",resolve));
  try {
    const url="http://127.0.0.1:"+(server.address() as any).port+"/api/owner/moneyline/propline";
    const headers=(isOwner:boolean)=>({authorization:"Bearer "+signJWT({userId:1,email:"test@example.invalid",tier:"basic",isOwner})});
    assert.equal((await fetch(url)).status,401);
    assert.equal((await fetch(url,{headers:headers(false)})).status,403);
    const r=await fetch(url,{headers:headers(true)});
    assert.equal(r.status,200);assert.match(r.headers.get("cache-control")!,/no-store/);
    assert.deepEqual(await r.json(),{active:false,ready:false,delayed:false,lastRun:null,report:null});
    assert.equal(calls,0);
  } finally {server.close();}
});

const url=process.env.TEST_DATABASE_URL;
function postgres(name:string,fn:(q:MLQuery)=>Promise<void>) {
  test("Postgres: "+name,{skip:!url&&"set TEST_DATABASE_URL"},async()=>{
    const schema="pl_"+randomBytes(8).toString("hex");
    const pool=new Pool({connectionString:url,options:"-c search_path="+schema});
    const q:MLQuery=(sql,args)=>pool.query(sql,args);
    try{
      await q("CREATE SCHEMA "+schema);
      for(const ddl of [...mlDDL,...propLineDDL])await q(ddl);
      await fn(q);
    }finally{await q("DROP SCHEMA IF EXISTS "+schema+" CASCADE");await pool.end();}
  });
}
async function store(q:MLQuery,g:Game,plan:string,at=now,market="h2h") {
  const s=snap(g,at);s.bookmakers[0].markets[0].key=market;
  await q(`INSERT INTO odds_api_calls(plan_key,sport,kind,month,status) VALUES($1,$2,'early','2026-12','ok')
    ON CONFLICT DO NOTHING`,[plan,g.sport]);
  await q(`INSERT INTO odds_api_snapshots(plan_key,sport,event_id,commence_time,home_team,away_team,
    captured_at,minutes_to_start,is_close,bookmakers) VALUES($1,$2,$3,$4,$5,$6,$7,0,false,$8)`,
    [plan,g.sport,g.event,g.start,g.home,g.away,s.captured_at,JSON.stringify(s.bookmakers)]);
}
const noSchedule=async()=>assert.fail("unexpected MLB lookup");
const {captureComparisons,auditDDL,reportFrames,propPoint,playbookPoint,paperTest,registerAudit}=await import("./ml-split-audit");
const {runWindows}=await import("./ml-runner");
const {append,fixtureKey}=await import("./ml-evidence");
postgres("NHL upgrades the old constraint, preserves one audit and grades once by official game ID",async q=>{
  const {resultDDL,gradeTrials}=await import("./ml-runner");
  const {performance,strategyEvents}=await import("./ml-performance");
  const {captureSplits}=await import("./ml-evidence");
  await q(auditDDL[0].replace(",'nhl'",""));
  for(const ddl of [...auditDDL,...auditDDL,resultDDL])await q(ddl);
  const g={sport:"nhl",away:"Boston Bruins",home:"New Jersey Devils",start,event:"nhl-1"} as const;
  const books=["draftkings","fanduel","betmgm","pinnacle","circasports"].map(key=>({key,
    markets:[{key:"h2h",lastUpdate:iso(now-minute),outcomes:[{name:g.home,price:145},{name:g.away,price:-160}]}]}));
  await q("INSERT INTO odds_api_calls(plan_key,sport,kind,month,status) VALUES('h','nhl','early','2026-12','ok')");
  await q(`INSERT INTO odds_api_snapshots(plan_key,sport,event_id,commence_time,home_team,away_team,
    captured_at,minutes_to_start,is_close,bookmakers) VALUES('h','nhl',$1,$2,$3,$4,$5,115,false,$6)`,
    [g.event,g.start,g.home,g.away,iso(now),JSON.stringify(books)]);
  const load=async()=>[{gameId:1,league:"NHL",awayTeamName:g.away,homeTeamName:g.home,startTime:start,updatedAt:iso(now-minute),
    splits:{moneyline:{bets:{homePercent:55,awayPercent:45},money:{homePercent:40,awayPercent:60}}}}];
  await captureSplits(q,"nhl",now,load);
  await captureSplits(q,"nhl",now,async()=>assert.fail("duplicate call"));
  const report={at:iso(now),players:[],out:0,uncertain:0};
  await runWindows(q,Date.now(),async()=>({margin:0,rest:1,checked:iso(now),stop:"Starting goalies not confirmed",
    home:report,away:report,hockey:{id:111,away:null,home:null}}),[]);
  await captureComparisons(q,Date.now()+200);await captureComparisons(q,Date.now()+300);
  const f={sport:"nhl",feed:"play",window:"early",terms:"action",paired:false} as const;
  const at=Date.parse(start)+180*minute;
  let calls=0;
  const grade=()=>gradeTrials(q,at,async()=>assert.fail("wrong league"),async(_,id)=>{
    calls++;assert.equal(id,111);return {id:String(id),away:4,home:3};
  });
  await grade();await grade();assert.equal(calls,1);
  const rows=await strategyEvents(q,f);assert.equal(rows.length,1);
  const dash=performance(rows,f,at);
  assert.equal(dash.games,1);assert.equal(dash.rows[0].stats.w,1);
  assert.equal(dash.rows[1].stats.w,1);assert.equal(dash.rows[3].stats.missing,1);
  assert.equal(dash.rows[5].stats.missing,1);
  assert.equal(dash.history.gap.w,195);
  await assert.rejects(q("DELETE FROM ml_split_audits"),/insert-only/);
});
test("independent clocks, prices, identity and cutoff gate the favorite",()=>{
  const v=validate(nfl);
  assert.equal(v.reason,"captured");
  const row={id:"x",fixture:fixtureKey(nfl),sport:"nfl",capture_window:"early",odds_event:nfl.event,
    checked:iso(now),cutoff:start,reason:"captured",evidence:{...v.evidence,game:nfl}};
  const read=(r:any)=>propPoint(r,nfl,snap(nfl),Date.parse(start),now);
  const feed=read(row);
  assert.ok(feed.point);
  assert.equal(paperTest(true,true,"ok",feed,"away").screen,true);
  assert.equal(paperTest(true,true,"ok",feed,"home").screen,false);
  assert.equal(paperTest(false,true,"injury",feed,"away").screen,false);
  for(const patch of [{sourceUpdated:iso(now+minute)},{sourceUpdated:iso(now-31*minute)},
    {received:iso(now-4*minute)},{eventId:null},{home:{...v.evidence.home,price:142}},
    {odds:{...v.evidence.odds,snapshot:"99"}},{game:{...nfl,event:"changed"}}])
    assert.equal(read({...row,evidence:{...row.evidence,...patch}}).point,null);
  assert.equal(propPoint(row,nfl,snap(nfl),now,now).point,null);
  assert.equal(playbookPoint({observed:iso(now),fixture:fixtureKey(nfl),evidence:{game:nfl,data:{
    source:"Playbook",event:"pb",tickets:20,money:25,awayTickets:80,awayMoney:75}}},nfl,now).point,null);
});
for(const g of [nba,nfl])postgres(g.sport+" split audit handles either order, reruns, originals and independent movement",async q=>{
  for(const ddl of auditDDL)await q(ddl);
  await store(q,g,"test");
  const book=snap(g).bookmakers[0];
  await q("UPDATE odds_api_snapshots SET bookmakers=$1",[JSON.stringify(["fanduel","betmgm","draftkings"].map(key=>({...book,key})))]);
  const offset=g.sport==="nba"?10*minute:0;
  const card:any={sport:g.sport,permanentId:"locked",matchup:g.away+" @ "+g.home,grade:{side:"away",market:"ml"},
    gameTime:iso(Date.parse(g.start)-offset),odds:"-180"};
  await boardAudit(q,[card],now-90_000);
  await boardAudit(q,[{...card,odds:"-200"}],now-60_000);
  const capture=()=>capturePropLine(q,Date.now(),{schedule:noSchedule,slate:async()=>({status:200,data:payload(g)})},[]);
  const audit=()=>captureComparisons(q,Date.now()+100);
  const rows=async()=>(await q("SELECT * FROM ml_split_audits ORDER BY stored")).rows;
  if(offset)await capture();
  const report={at:iso(now),players:[],out:0,uncertain:0};
  await runWindows(q,Date.now(),async()=>({margin:-8,rest:0,checked:iso(now),stop:null,home:report,away:report}),[]);
  const before=(await q("SELECT * FROM ml_trial_events ORDER BY id")).rows;
  await audit();
  if(!offset){
    assert.equal((await rows())[0].evidence.prop.point,null);
    await capture();
  }
  await Promise.all([audit(),audit()]);
  assert.deepEqual((await q("SELECT * FROM ml_trial_events ORDER BY id")).rows,before);
  await append(q,g,"split","test",Date.now(),{source:"Playbook",event:"pb",providerTime:iso(now-minute),
    tickets:40,money:42,awayTickets:60,awayMoney:58});
  await audit();await audit();
  const saved=await rows();
  assert.equal(saved.length,offset?2:3);
  const last=saved.at(-1),f=last.evidence;
  assert.equal(+last.cutoff,Date.parse(start)-offset);
  assert.equal(f.prop.point.awayTickets,64);
  assert.equal(f.edge.version,"favorite-edge-v1");
  assert.equal(f.edge.read.prop.gap,true);
  assert.equal(f.edge.read.play.gap,false);
  assert.equal(f.edge.read.prop.combined,false);
  assert.equal(f.edge.read.move,null);
  const {strategyEvents,performance}=await import("./ml-performance");
  const {resultDDL}=await import("./ml-runner");
  await q(resultDDL);
  const filter={sport:g.sport,feed:"prop",window:"early",terms:"action",paired:false} as const;
  const history=await strategyEvents(q,filter);
  assert.equal(history.length,saved.length);
  const dash=performance(history,filter,Date.now()+1000);
  assert.equal(dash.games,1);
  assert.equal(dash.rows.find(r=>r.key==="gap")!.stats.pending,1);
  assert.equal(performance(history,{...filter,feed:"play"},Date.now()+1000).rows[1].stats.passes,1);
  assert.equal(f.play.point.awayMoney,58);
  assert.equal(f.side,"away");assert.equal(f.cards[0].price,-180);
  assert.equal(f.price,-160);assert.equal(f.cards[0].id,"locked");
  const late=structuredClone(f);late.window="late";late.prop.point.at=iso(now);
  late.prop.point.awayTickets=66;late.prop.point.awayMoney=68;
  const result=reportFrames([...saved.map(x=>x.evidence),late]);
  assert.equal(result.length,1);assert.deepEqual(result[0].prop.delta,{tickets:2,money:-5});
  assert.equal(result[0].play.delta,null);
  late.prop.point.event="other";
  assert.equal(reportFrames([f,late])[0].prop.delta,null);
  await captureComparisons(q,now+11*minute);
  assert.equal((await rows()).length,saved.length);
  // A valid vendor closing window can still be past the earlier NBA board cutoff.
  const close=Date.parse(g.start)-7*minute;
  await store(q,g,"closing",close+minute);
  const freshBook=snap(g,close+minute).bookmakers[0];
  await q("UPDATE odds_api_snapshots SET is_close=true,bookmakers=$1 WHERE plan_key='closing'",
    [JSON.stringify([{...freshBook,key:"pinnacle"},{...freshBook,key:"circasports"}])]);
  const fairHome=(1/2.45)/(1/2.45+1/1.625);
  await q("INSERT INTO ml_trial_results(fixture,provider_id,away,home,close_home,close_at) VALUES($1,'test',2,1,$2,$3)",
    [fixtureKey(g),fairHome,iso(close)]);
  const settled=performance(await strategyEvents(q,filter),filter,Date.parse(g.start)+minute).rows[0].stats;
  assert.equal(settled.w,1);
  assert.equal(settled.closes,offset?0:1);
  if(!offset)assert.ok(Math.abs(settled.clv!-((1-fairHome)*1.625-1))<1e-8);
  await q("UPDATE odds_api_snapshots SET bookmakers=$1 WHERE plan_key='closing'",
    [JSON.stringify([{...freshBook,key:"pinnacle"},{...book,key:"circasports"}])]);
  assert.equal(performance(await strategyEvents(q,filter),filter,Date.parse(g.start)+minute).rows[0].stats.closes,0);
  for(const op of ["DELETE FROM","TRUNCATE","UPDATE"])await assert.rejects(q(op+" ml_split_audits"+(op==="UPDATE"?" SET id='x'":"")),/insert-only/);
});
test("only owners can read league-specific split audits",async()=>{
  const {signJWT}=await import("./auth");
  const app=express();registerAudit(app,async()=>({rows:[]}),()=>true);
  const server=app.listen(0,"127.0.0.1");await new Promise(resolve=>server.once("listening",resolve));
  try{
    const url="http://127.0.0.1:"+(server.address() as any).port+"/api/owner/moneyline/split-audit?sport=";
    const opts=(isOwner:boolean)=>({headers:{authorization:"Bearer "+signJWT({userId:1,email:"test@example.invalid",tier:"basic",isOwner})}});
    assert.equal((await fetch(url+"nba")).status,401);
    assert.equal((await fetch(url+"nba",opts(false))).status,403);
    assert.equal((await fetch(url+"mlb",opts(true))).status,400);
    const r=await fetch(url+"nfl",opts(true));
    assert.equal(r.status,200);assert.match(r.headers.get("cache-control")!,/no-store/);
  }finally{server.close();}
});
postgres("one league call across windows, restart safe, originals immutable and no Playbook side effects",async q=>{
  const second={...nfl,home:"Buffalo Bills",away:"Miami Dolphins",event:"mia-buf",start:iso(now+7*minute)};
  await store(q,nfl,"slate");await store(q,second,"slate");
  const c:any={sport:"NFL",permanentId:"original",matchup:nfl.away+" @ "+nfl.home,grade:{side:"away",market:"ml"},gameTime:start,odds:"-180"};
  await boardAudit(q,[c],now-90_000);await boardAudit(q,[{...c,odds:"-200"}],now-60_000);
  const before=(await q("SELECT * FROM ml_trial_events ORDER BY id")).rows;
  let calls=0;
  const read={schedule:noSchedule,slate:async(sport:League)=>{
    calls++;assert.equal(sport,"nfl");
    const data=payload(nfl),r=payload(second).games[0];
    Object.assign(r,{event_id:76,dk_event_id:"302",home_team:second.home,away_team:second.away,home_team_id:"espn.nfl:2",away_team_id:"espn.nfl:15"});
    r.markets.moneyline[0].team_id=r.home_team_id;r.markets.moneyline[1].team_id=r.away_team_id;
    data.games.push(r);data.count=2;return {status:200,data};
  }};
  await Promise.all([capturePropLine(q,now,read,[]),capturePropLine(q,now,read,[])]);
  await capturePropLine(q,now,read,[]);
  assert.equal(calls,1);
  const rows=(await q("SELECT * FROM ml_propline_checks ORDER BY capture_window")).rows;
  assert.deepEqual(rows.map(r=>r.reason),["captured","captured"]);
  assert.deepEqual(rows[1].original_ids,["original"]);assert.equal(rows[1].evidence.originals[0].price,-180);
  assert.equal(rows[1].evidence.away.price,-160);assert.notEqual(rows[0].id,rows[1].id);
  assert.deepEqual((await q("SELECT * FROM ml_trial_events ORDER BY id")).rows,before);
  assert.equal((await q("SELECT * FROM ml_trial_calls")).rows.length,0);
  assert.equal((await propLineReport(q)).leagues.find(l=>l.sport==="nfl")?.captured,2);
  for (const sql of ["UPDATE ml_propline_checks SET reason='new'","DELETE FROM ml_propline_checks","TRUNCATE ml_propline_checks"])
    await assert.rejects(q(sql),/insert-only/);
  await assert.rejects(q(`INSERT INTO ml_propline_checks VALUES ('x','nba','fake','bad','early',now()-interval '1 second',
    now()-interval '1 minute',DEFAULT,'late','{}','{}')`),/check constraint/);
});
postgres("attempts consume the same daily allowance, duplicates and concurrent claims cannot exceed 100",async q=>{
  await q(`INSERT INTO ml_propline_calls(slot,sport,windows,day,ordinal)
    SELECT 's'||n,'nba',ARRAY['s'||n],(now() AT TIME ZONE 'UTC')::date,n FROM generate_series(1,99)n`);
  assert.equal(await claimSlate(q,"nba",["s1"]),undefined);
  const last=await Promise.all([claimSlate(q,"mlb",["a"]),claimSlate(q,"nfl",["b"])]);
  assert.equal(last.filter(Boolean).length,1);
  assert.equal(await claimSlate(q,"nba",["c"]),undefined);
  const r=await propLineReport(q);assert.equal(r.used,100);assert.equal(r.stopped,true);
});
postgres("an outage counts once, a quota response stops subsequent leagues and survives restart",async q=>{
  await store(q,nfl,"nfl");await store(q,nba,"nba");await store(q,mlb,"mlb");
  const calls:string[]=[];
  const read={schedule:async()=>scheduleFor(mlb,[schedule(mlb)]),slate:async(s:League)=>{
    calls.push(s);if(s==="nfl")throw Error("unavailable");return {status:429};
  }};
  await capturePropLine(q,now,read,[]);await capturePropLine(q,now,read,[]);
  assert.deepEqual(calls,["nfl","nba"]);
  assert.equal((await propLineReport(q)).used,2);
  const rows=(await q("SELECT reason FROM ml_propline_checks ORDER BY sport")).rows;
  assert.deepEqual(rows.map(r=>r.reason),["daily stop","provider stop","unavailable"]);
});
postgres("no calls for totals, gaps, ambiguous matches, changed starts or unverified MLB",async q=>{
  await store(q,mlb,"totals",now,"totals");await store(q,nfl,"nfl");await store(q,nba,"nba");
  const close={...nba,event:"no-quote",home:"Oklahoma City Thunder",start:iso(now+3*minute)};
  const read={schedule:async()=>null,slate:async()=>assert.fail("no eligible slate")};
  await capturePropLine(q,now,read,[close,{...nfl,event:"duplicate"},{...nba,start:iso(now+121*minute)}]);
  assert.equal((await propLineReport(q)).used,0);
  assert.deepEqual((await q("SELECT reason FROM ml_propline_checks ORDER BY reason")).rows.map(r=>r.reason),
    ["no fresh DraftKings moneyline","schedule conflict","schedule conflict"]);
  await store(q,mlb,"baseball");
  await capturePropLine(q,now,read,[]);
  assert.equal((await propLineReport(q)).used,0);
  assert.equal((await q("SELECT reason FROM ml_propline_checks WHERE sport='mlb'")).rows[0].reason,"unverified MLB game");
});
postgres("a matched MLB observation is separate from the decision engine",async q=>{
  await store(q,mlb,"baseball");
  await capturePropLine(q,now,{schedule:async()=>scheduleFor(mlb,[schedule(mlb)]),slate:async()=>({status:200,data:payload(mlb)})},[]);
  const row=(await q("SELECT * FROM ml_propline_checks")).rows[0];
  assert.equal(row.fixture,"mlb:gamePk:823543");assert.equal(row.evidence.official.gameNumber,1);
  assert.equal(row.reason,"captured");assert.equal((await q("SELECT * FROM ml_trial_events")).rows.length,0);
});

postgres("a close appends to the same original without changing the early split or relinking a vendor ID",async q=>{
  const g={...nfl,start:iso(now+7*minute)},early=now-70*minute;
  const c:any={sport:"NFL",permanentId:"ticket",matchup:g.away+" @ "+g.home,grade:{side:"away",market:"ml"},gameTime:g.start,odds:"-165"};
  await boardAudit(q,[c],early-3*minute);
  await store(q,g,"early",early);
  const real=Date.now;
  try {
    Date.now=()=>early;
    await capturePropLine(q,early,{schedule:noSchedule,slate:async()=>({status:200,data:payload(g,early)})},[]);
  } finally {Date.now=real;}
  await boardAudit(q,[{...c,odds:"-175"}],now-3*minute);
  await store(q,g,"close");
  const changed=payload(g);
  changed.games[0].markets.moneyline[0].bets_pct=30;
  changed.games[0].markets.moneyline[1].bets_pct=70;
  await capturePropLine(q,now,{schedule:noSchedule,slate:async()=>({status:200,data:changed})},[]);
  const rows=(await q("SELECT * FROM ml_propline_checks WHERE original_ids @> ARRAY['ticket'] ORDER BY checked")).rows;
  assert.deepEqual(rows.map(r=>r.capture_window),["early","close"]);
  assert.deepEqual(rows.map(r=>r.evidence.away.tickets),[64,70]);
  assert.deepEqual(rows.map(r=>r.evidence.originals[0].price),[-165,-165]);
  assert.notEqual(rows[0].id,rows[1].id);
  const other={...nfl,home:"Buffalo Bills",away:"Miami Dolphins",event:"changed"};
  await store(q,other,"other");
  const conflict=payload(other),r=conflict.games[0];
  Object.assign(r,{home_team:other.home,away_team:other.away,home_team_id:"espn.nfl:2",away_team_id:"espn.nfl:15"});
  r.markets.moneyline[0].team_id=r.home_team_id;r.markets.moneyline[1].team_id=r.away_team_id;
  await capturePropLine(q,now,{schedule:noSchedule,slate:async()=>({status:200,data:conflict})},[]);
  assert.equal((await q("SELECT reason FROM ml_propline_checks WHERE odds_event='changed'")).rows[0].reason,"previous identity conflict");
});

postgres("NBA uses the earlier board cutoff even when both external clocks run ten minutes later",async q=>{
  const g={...nba,start:iso(now+8*minute)};
  const c:any={sport:"NBA",permanentId:"early",matchup:g.away+" @ "+g.home,grade:{side:"away",market:"ml"},gameTime:iso(now-2*minute),odds:"-165"};
  await q(`INSERT INTO ml_trial_events(id,fixture,sport,kind,observed,kickoff,evidence,stored)
    VALUES ('nba1','f','nba','board',$1,$2,$3,$1)`,[iso(now-4*minute),c.gameTime,
    JSON.stringify({game:{...g,start:c.gameTime},data:{cards:[{id:c.permanentId}]}})]);
  await store(q,g,"tip");
  await capturePropLine(q,now,{schedule:noSchedule,slate:async()=>assert.fail("earlier game already started")},[]);
  assert.equal((await propLineReport(q)).used,0);
  assert.equal((await q("SELECT id FROM ml_propline_checks")).rows.length,0);
});
