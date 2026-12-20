import assert from "node:assert/strict";
import test from "node:test";
import {randomBytes} from "node:crypto";
import express from "express";
import {Pool} from "pg";
import type {Fixture,MLQuery} from "./ml-evidence";
import type {Inputs} from "./ml-model";
import type {FootballFeeds} from "./pick-nfl";
import type {Basketball,Rotation} from "./pick-models";
import type {BestBet} from "../shared/best-bets-board";
import {iso,minute} from "./ml-pricing";
import {central} from "./pick-identity";
import {NFL_TEAMS} from "./club-directory";
import {protocol,screen} from "./pick-price";
import {basketball,football} from "./pick-models";
import {nflCases,seasonUsage} from "./pick-nfl";
import {forward,freezeStudy,playerToken} from "./pick-study";
import {compare} from "./ml-model";
import {propActual} from "./final-settlement";

process.env.JWT_SECRET=randomBytes(32).toString("hex");
const {signJWT}=await import("./auth");
const {nbaLineups,nbaBox}=await import("./pick-nba");
const {registerScorecard}=await import("./ml-scorecard");
const {registerQuality,captureStudy,gradeStudy,report,watchBoard,gradesDDL}=await import("./pick-trial");
const {fixtureKey,mlDDL,boardAudit}=await import("./ml-evidence");
const {gradeTrials,resultDDL,runWindows}=await import("./ml-runner");
const day=1440*minute;
const start=Date.parse("2026-12-20T02:00:00Z"),at=start-6*minute;
const nba={sport:"nba",away:"Los Angeles Lakers",home:"Denver Nuggets",start:iso(start)};
const nfl={sport:"nfl",away:"Chicago Bears",home:"Buffalo Bills",start:iso(start)};
const ml={event:"game",market:"ml",line:null,player:null};
function evidence(g:Fixture,now:number):Inputs{
  const report={at:iso(now-minute),players:[],out:0,uncertain:0};
  return {checked:iso(now),stop:null,margin:2,rest:1,home:report,away:report,
    official:{id:g.sport+"-test",start:g.start,neutral:false,venue:"Test venue"}};
}
function rotation(teamId:number,time:number,home:boolean):Rotation{
  const names=Array.from("abcdefghi",x=>(home?"host":"visitor")+x);
  return {teamId,names,starters:names.slice(0,5),inactive:[],games:names.concat("j").map((_,i)=>({
    id:teamId+"-"+i,start:iso(time-(2+i*2)*day),offense:home?127:108,defense:home?104:121,pace:100,
    minutes:Object.fromEntries(names.map((n,i)=>[n,[36,34,32,30,28,24,22,18,16][i]]))
  }))};
}
function lineup(time:number):Basketball{
  return {checked:iso(time),confirmedAt:iso(time-minute),gameId:"nba-event",espnId:"nba-test",neutral:false,
    home:rotation(1610612743,time,true),away:rotation(1610612747,time,false)};
}
test("confirmed NBA rosters require five active starters on both teams, distinct IDs and a pregame clock",()=>{
  function players(id:number){
    const team=rotation(id,at,id===1610612743);
    return {teamId:id,players:team.names.map((playerName,i)=>({personId:id*100+i,playerName,teamId:id,
      lineupStatus:"Confirmed",rosterStatus:"Active",position:i<5?"G":"",timestamp:iso(at-minute)}))};
  }
  const g={gameId:"nba-1",gameStatus:1,homeTeam:players(1610612743),awayTeam:players(1610612747)};
  const get=(game:typeof g)=>nbaLineups({games:[game]},nba,at);
  assert.equal(get(g)?.away.starters.length,5);
  for(const patch of [{lineupStatus:"Projected"},{rosterStatus:"Inactive"},{timestamp:"unknown"},
    {timestamp:iso(at+1)},{teamId:1},{position:""},{personId:g.homeTeam.players[2].personId}]){
    const wrong=structuredClone(g);
    Object.assign(wrong.awayTeam.players[0],patch);
    assert.equal(get(wrong),null);
  }
  assert.equal(get({...g,gameStatus:3}),null);
  assert.equal(nbaLineups({games:[g,g]},nba,at),null);
  assert.equal(nbaLineups({games:[g]},nba,start),null);
});
test("ESPN NBA boxes must be complete, prior and uniquely identified; pace is normalized for overtime",()=>{
  const players=rotation(1610612743,at,true).games[0].minutes;
  const teams=[nba.home,nba.away].map(name=>({team:{displayName:name},
    statistics:["fieldGoalsMade-fieldGoalsAttempted","freeThrowsMade-freeThrowsAttempted","offensiveRebounds","totalTurnovers"]
      .map((name,i)=>({name,displayValue:["40-90","15-20","10","12"][i]}))}));
  const c={id:"box",date:iso(at-day),competitors:teams.map((t,i)=>({team:t.team,score:i?"114":"120",linescores:[1,2,3,4,5]})),
    status:{type:{completed:true,name:"STATUS_FINAL"}}};
  const b={header:{competitions:[c]},boxscore:{teams,players:[{team:teams[0].team,statistics:[{labels:["MIN"],
    athletes:Object.entries(players).map(([displayName,m])=>({athlete:{displayName},stats:[String(m)]}))}]}]}};
  const parsed=nbaBox(b,"box",nba.home,at)!;
  assert.ok(Math.abs(parsed.pace-100.8*48/53)<.00001);
  assert.equal(nbaBox(b,"bad",nba.home,at),null);
  assert.equal(nbaBox(b,"box",nba.home,at-day),null);
  c.competitors[0].linescores.pop();assert.equal(nbaBox(b,"box",nba.home,at),null);
  c.competitors[1].linescores.pop();c.status.type.completed=false;
  assert.equal(nbaBox(b,"box",nba.home,at),null);
});
test("NBA totals and moneylines use their own forecasts, missing minutes, changed starters, fatigue, pace and opponent",()=>{
  const b=lineup(at),base=basketball(ml,b,at,start);
  const total={...ml,market:"total",line:217.5};
  assert.ok(base.estimate!.p>.5);
  assert.notEqual(basketball(total,b,at,start).estimate?.p,base.estimate?.p);
  const thin=structuredClone(b);
  thin.home.inactive=[thin.home.names[0]];thin.home.starters=thin.home.names.slice(1,6);
  const loss=basketball(ml,thin,at,start);
  assert.equal(Math.round(loss.values.homeOut),36);assert.ok(loss.estimate!.p<base.estimate!.p);
  const tired=structuredClone(b);tired.home.games[0].start=iso(at-day);
  assert.ok(basketball(ml,tired,at,start).values.homeFatigue>0);
  const slow=structuredClone(b);slow.away.games.forEach(x=>{x.pace=88;x.defense=100;});
  assert.ok(basketball(total,slow,at,start).values.total<base.values.total);
  for(const x of [null,{...b,confirmedAt:iso(at+1)},{...b,checked:iso(at-11*minute)},
    {...b,home:{...b.home,games:b.home.games.slice(1)}},{...b,home:{...b.home,starters:b.home.starters.slice(1)}},
    {...b,home:{...b.home,inactive:b.home.names.slice(5)}}])assert.equal(basketball(ml,x,at,start).estimate,null);
  b.home.games[4].start=iso(at);assert.equal(basketball(total,b,at,start).estimate,null);
});

// Source-shaped fixtures. No past game is supplied with an invented price
// in the real replay. These are synthetic observations for integration only.
function feeds(g:Fixture,now:number):FootballFeeds{
  const clubs=Object.keys(NFL_TEAMS),weeks=[1,2,3,4,5,6];
  const current={week:7,state:"pre",completed:false,id:"nfl-test",home:"BUF",away:"CHI",venue:"Test venue",
    neutral:false,indoor:false,date:g.start};
  const past=weeks.flatMap(w=>clubs.slice(0,16).map((t,i)=>({...current,
    home:t,away:clubs[i+16],week:w,id:w+"-"+i,date:iso(now-(7-w)*7*day),state:"post",completed:true})));
  const prior=past.filter(p=>p.home==="BUF"||p.away==="BUF");
  const allowed=new Map(clubs.flatMap(team=>weeks.map(week=>[team+week,
    {team,week,attempts:32,explosive:team==="CHI"?6:3,pressure:team==="CHI"?5:9,charted:35}] as const)));
  const teams=new Map(clubs.map(t=>[t,{weekly:new Map(weeks.map(w=>[w,{offPlays:t==="BUF"?72:60}]))}]));
  const dvp=Object.fromEntries(clubs.map(t=>[t,{QB:{games:6,observedGames:6,ptsPg:20,ydsPg:t==="CHI"?265:222}}]));
  const prop={market:"Pass Yds O/U",playerName:"Test Quarterback",line:224.5,team:"BUF",opponent:"CHI",
    homeAway:"home",gameTime:g.start,fixtureId:current.id,onDraftKings:true,modelPct:60,pickSide:"Under"};
  const log=prior.map((p,i)=>({id:p.id,date:p.date,stats:{passingAttempts:32+i,passingYards:245+6*i}}));
  const key="PASSING_YARDS";
  const event=central(Date.parse(g.start)).replaceAll("-","")+"-CHI-BUF";
  const line={team:"BUF",opponent:"CHI",home:true,position:"QB",playerId:"book-pp",offers:[
    {book:"draftkings",market:key,player:prop.playerName,line:prop.line,first:-115,second:-105,
      event,updated:null,received:iso(now-minute)}
  ]};
  return {season:2026,schedule:[...past,current],advanced:{season:2026,updatedAt:iso(now),teams,allowed},
    dvp:{teams:dvp,season:2026,weeks,computedAt:iso(now)},props:[prop],sleeperAt:now,
    weather:{fetchedAt:iso(now),games:[{...current,kickoff:g.start,complete:true,isDome:false,
      stadium:current.venue,tempF:34,windSpeed:6,precipitation:10}]},
    board:[{id:1,league:"nfl",status:"scheduled",capturedAt:iso(now),start:g.start,home:"BUF",away:"CHI",
      cur:{spreadHome:-4,total:48}}],
    roster:[{full_name:prop.playerName,team:"BUF",injury_status:null,status:"Active",position:"QB",depth_chart_order:1}],
    player:()=>({id:"77",teamVerified:true,line,key,depthAt:now,statsAt:now,log})} as unknown as FootballFeeds;
}
test("NFL uses prior weeks, position coverage and unique team/player markets, not a future, wrong or stale record",()=>{
  const f=feeds(nfl,at),signals=evidence(nfl,at);
  const run=(x=f)=>nflCases(nfl,signals,x,at,start)[0];
  const base=run(),ctx=base.inputs!,p=base.projection.estimate!.p;
  assert.equal(ctx.history.length,6);assert.equal(base.originalOver,.4);
  assert.ok(ctx.defense>1&&ctx.pace>1&&ctx.pressure!<0&&ctx.explosive!>0);
  assert.notEqual(base.projection.values.last5,base.projection.values.season);
  const predict=(patch:Partial<typeof ctx>)=>football(base.terms,{...ctx,...patch},at,start);
  assert.ok(predict({teamSpread:7}).estimate!.p>p);
  for(const patch of [{wind:30},{missingSkill:2},{pressure:.12},{defense:.75},{pace:.88}])
    assert.ok(predict(patch).estimate!.p<p);
  const player=f.player("","",""),line=player.line!;
  const log=player.log.concat({id:"nfl-test",date:nfl.start,stats:{passingAttempts:51,passingYards:600}});
  assert.deepEqual(seasonUsage(log,f.schedule,7,"Pass Yds O/U",at),ctx.history);
  for(const patch of [{active:false},{sleeperAt:iso(at-361*minute)},{weatherAt:iso(at+1)},
    {scriptAt:iso(at-16*minute)},{pressure:null},{explosive:null},{history:[...ctx.history,ctx.history[0]]}])
    assert.equal(predict(patch).estimate,null);
  for(const patch of [{opponent:"PHI"},{home:false},{playerId:null},{offers:line.offers.map(q=>({...q,event:"20261219-SEA-BUF"}))}])
    assert.equal(run({...f,player:()=>({...player,line:{...line,...patch}})}).projection.estimate,null);
  assert.equal(run({...f,player:()=>({...player,teamVerified:false})}).playerId,null);
  assert.equal(run({...f,weather:null}).projection.estimate,null);
  f.roster[0].injury_status="Questionable";assert.equal(run().projection.estimate,null);
  f.roster[0].injury_status=null;f.dvp!.teams.CHI.QB.observedGames=5;
  assert.equal(run().projection.estimate,null);
});
test("unpriced forecasts get an independent score on the same player and line, never a fictitious return",()=>{
  const f=feeds(nfl,at),signals=evidence(nfl,at);
  const data={...compare(nfl,[],signals,null,false,at),event:"e",conflict:false,identity:null,
    cutoff:nfl.start,slot:"cutoff",window:"late" as const};
  const frame=freezeStudy({id:"d",evidence:{game:nfl,data},snap:null,watch:null},null,f,at)!;
  const d=frame.rows[1].decision;
  assert.ok(d.pass&&d.missing&&d.quotes===0&&d.p!>.5);
  assert.equal(d.side,"over");assert.match(d.reason,/three fresh/);
  const props={[playerToken("Buffalo Bills","Test Quarterback",d.market)]:273};
  const result={event:"nfl-test",away:13,home:30,props};
  const r=forward([{frame,result}],start+day);
  assert.equal(r.last.units,0);assert.equal(r.last.roi,null);assert.equal(r.last.taken,0);
  assert.equal(r.forecasts[0].unpriced,1);assert.equal(r.forecasts[0].paired,1);
  assert.ok(Math.abs(r.forecasts[0].gain!-(.36-(1-d.p!)**2))<1e-9);
  assert.deepEqual(forward([{frame,result}],at).forecasts,[]);
  const x=nflCases(nfl,signals,f,at,start)[0];
  const fragile={...x.projection.estimate!,low:.49};
  const quotes=["draftkings","betmgm","fanduel"].map(book=>({...x.offers[0],updated:iso(at-2*minute),book}));
  assert.match(screen(x.terms,quotes,fragile,at,start).reason,/One prior/);
});
function box(){
  return {header:{competitions:[{id:"nfl-test",status:{type:{completed:true,state:"post",name:"STATUS_FINAL"}}}]},
    boxscore:{players:[{team:{abbreviation:"BUF"},statistics:[{name:"passing",labels:["YDS"],
      athletes:[{athlete:{displayName:"Test Quarterback",id:"77"},stats:["273"]}]}]}]}};
}
test("private prop settlement requires a single matching ESPN team and athlete ID",()=>{
  const b=box(),prop={team:"Buffalo Bills",market:"Pass Yds O/U",playerName:"Test Quarterback",verifiedId:"77"};
  assert.equal(propActual(b,prop),273);
  assert.equal(propActual(b,{...prop,verifiedId:"78"}),null);
  assert.equal(propActual(b,{...prop,team:"CHI"}),null);
  b.boxscore.players[0].team.abbreviation="WSH";
  assert.equal(propActual(b,{...prop,team:"WAS"}),273);
  b.boxscore.players.push(b.boxscore.players[0]);assert.equal(propActual(b,{...prop,team:"WAS"}),null);
});

async function local(q:MLQuery,fn:(get:(path:string,owner?:boolean,body?:any)=>Promise<Response>)=>Promise<void>){
  const app=express();app.use(express.json());
  registerQuality(app,{range:async()=>[]},async()=>[],q,()=>true);
  registerScorecard(app,q,()=>true);
  const s=app.listen(0,"127.0.0.1");await new Promise(resolve=>s.once("listening",resolve));
  try{
    const base="http://127.0.0.1:"+(s.address() as any).port+"/api/owner/moneyline/";
    await fn((path,owner,body)=>fetch(base+path,{method:body?"POST":"GET",body:JSON.stringify(body),
      headers:{"content-type":"application/json",...(owner==null?{}:{
        authorization:"Bearer "+signJWT({userId:1,email:"test@example.invalid",tier:"basic",isOwner:owner})
      })}}));
  }finally{s.close();}
}
test("owner-only research: no public reads, wrong league or cacheable answers",async()=>{
  let calls=0;
  await local(async()=>{calls++;return {rows:[]};},async get=>{
    const path="pick-quality?sport=nba";
    assert.equal((await get(path)).status,401);assert.equal((await get(path,false)).status,403);
    assert.equal((await get("pick-quality?sport=nhl",true)).status,400);assert.equal(calls,0);
    const ok=await get(path,true);assert.equal(ok.status,200);assert.match(ok.headers.get("cache-control")!,/no-store/);
    assert.equal((await ok.json()).study.games.length,0);assert.equal(calls,1);
  });
});
const url=process.env.TEST_DATABASE_URL;
function postgres(name:string,fn:(q:MLQuery)=>Promise<void>){
  test("Postgres: "+name,{skip:!url&&"set TEST_DATABASE_URL"},async()=>{
    const schema="pq_"+randomBytes(8).toString("hex");
    const pool=new Pool({connectionString:url,options:"-c search_path="+schema});
    const q:MLQuery=(s,args)=>pool.query(s,args);
    try{
      await q("CREATE SCHEMA "+schema);
      for(const ddl of [...mlDDL,resultDDL,gradesDDL])await q(ddl);
      await fn(q);
    }finally{await q("DROP SCHEMA IF EXISTS "+schema+" CASCADE");await pool.end();}
  });
}
const card=(g:Fixture,id:string)=>({sport:g.sport.toUpperCase(),grade:{market:"ml",side:"home",gameId:"lm-1"},
  odds:"-155",permanentId:id,matchup:g.away+" @ "+g.home,gameTime:g.start} as BestBet);
async function close(q:MLQuery,g:Fixture,now:number){
  const books=["draftkings","fanduel","betmgm"].map((key,i)=>({key,markets:[
    {key:"h2h",lastUpdate:iso(now-2*minute),outcomes:[{name:g.home,price:i?-200:-155},{name:g.away,price:i?180:135}]},
    {key:"totals",lastUpdate:iso(now-2*minute),outcomes:[{name:"Over",price:-120,point:215.5},{name:"Under",price:100,point:215.5}]}
  ]}));
  await q("INSERT INTO odds_api_calls(plan_key,sport,kind,month,status) VALUES('plan',$1,'close','2026-12','ok')",[g.sport]);
  await q(`INSERT INTO odds_api_snapshots(plan_key,sport,event_id,commence_time,home_team,away_team,
    captured_at,minutes_to_start,is_close,bookmakers) VALUES('plan',$1,'odds',$2,$3,$4,$5,9,true,$6)`,
    [g.sport,g.start,g.home,g.away,iso(now-minute),JSON.stringify(books)]);
}
postgres("complete NBA path: merged starts, three books, one stake, repeated captures and a confirmed exit",async q=>{
  const now=Date.now(),cut=now+5*minute,game={...nba,start:iso(cut)};
  const odds={...game,start:iso(central(cut)===central(cut+3*minute)?cut+3*minute:cut)};
  const id="bp_"+"a".repeat(64);
  const lm=[{id:"lm-1",status:"scheduled",gameTime:game.start,sport:"nba",awayTeam:game.away,homeTeam:game.home}];
  const watch=watchBoard(q);
  await watch([],{lm},now-3*minute);
  await watch([],{lm},now-2*minute);
  await boardAudit(q,[card(game,id)],now-2*minute);
  await close(q,odds,now);
  const run=()=>runWindows(q,Date.now()+25,async()=>evidence(game,now),[]);
  await Promise.all([run(),run()]);
  const study=()=>captureStudy(q,Date.now()+25,async()=>assert.fail("NFL lookup"),async()=>lineup(now));
  await Promise.all([study(),study()]);await run();await study();
  const events=async()=>(await q("SELECT * FROM ml_trial_events WHERE kind<>'exit' ORDER BY id")).rows;
  const saved=await events();
  assert.equal(saved.length,4);
  const d=saved.find(x=>x.kind==="decision").evidence.data;
  assert.equal(d.conflict,false);assert.equal(d.cutoff,game.start);
  const frame=saved.find(x=>x.kind===protocol).evidence.data;
  assert.equal(frame.providerId,"lm-1");assert.deepEqual(frame.rows.map((x:any)=>x.risk),[.5,.5]);
  assert.equal(frame.cutoff,game.start);
  await local(q,async get=>{
    const body={id,confirmed:true,net:1.25};
    assert.equal((await get("exit",false,body)).status,403);
    assert.equal((await get("exit",true,{...body,confirmed:false})).status,400);
    assert.equal((await get("exit",true,{...body,net:1.9})).status,409);
    assert.equal((await get("exit",true,body)).status,201);
    assert.equal((await get("exit",true,body)).status,409);
    const score=await (await get("scorecard?sport=nba&strategy=news",true)).json();
    assert.equal(score.live.length,1);assert.equal(score.live[0].exit,1.25);
    const res=await get("pick-quality?sport=nba",true);
    assert.equal(res.status,200);assert.equal((await res.json()).study.last.pending,2);
  });
  const final=now+4*60*minute;
  const settle=()=>gradeTrials(q,final,async()=>({id:"nba-test",home:132,away:101}));
  await settle();await settle();await gradeStudy(q,final);await gradeStudy(q,final);
  const view=await report(q,{range:async()=>[]},[],"nba",final);
  assert.deepEqual(await events(),saved);assert.equal(view.study.last.w,2);
  assert.equal(view.study.last.risk,1);assert.equal(view.study.uncapped.risk,2);
  assert.equal((await q("SELECT * FROM pick_quality_finals")).rows.length,1);
});
postgres("NFL passes without a quote clock, waits for the right final ID and never resettles",async q=>{
  const now=Date.now(),g={...nfl,start:iso(now+8*minute)};
  await close(q,g,now);
  await runWindows(q,now,async()=>evidence(g,now),[]);
  await captureStudy(q,Date.now()+25,async()=>feeds(g,now));
  const final=now+4*60*minute;
  const settle=(id:string)=>gradeTrials(q,final,async()=>({id,home:34,away:28}));
  await settle("other");
  assert.equal((await q("SELECT * FROM ml_trial_results")).rows.length,0);
  await settle("nfl-test");
  const wrong=box();wrong.header.competitions[0].id="other";
  await gradeStudy(q,final,async()=>wrong);
  assert.equal((await q("SELECT * FROM pick_quality_finals")).rows.length,0);
  await gradeStudy(q,final,async()=>box());
  await gradeStudy(q,final,async()=>assert.fail("already graded"));
  const result=await report(q,{range:async()=>[]},[],"nfl",final);
  const passing=result.study.forecasts.find(x=>x.market==="Pass Yds O/U")!;
  assert.equal(passing.n,1);assert.equal(passing.unpriced,1);
  assert.equal(result.study.byMarket.find(x=>x.market===passing.market)?.stats.risk,0);
});
postgres("a removed watch stays removed after a restart, including provider start changes",async q=>{
  const now=Date.now(),g={...nba,start:iso(now+90*minute)};
  const lm=[{id:"lm-1",status:"scheduled",gameTime:g.start,sport:"nba",awayTeam:g.away,homeTeam:g.home}];
  await watchBoard(q)([],{lm},now-2*minute);
  const later=watchBoard(q);
  await later([],{lm:[{...lm[0],gameTime:iso(now+91*minute)}]},now-minute);
  await later([],{lm:[]},now);
  const rows=(await q("SELECT DISTINCT ON(fixture) fixture,evidence FROM ml_trial_events ORDER BY fixture,observed DESC")).rows;
  assert.equal(rows.length,2);assert.ok(rows.every(r=>r.evidence.data.removed===true));
  assert.ok(rows.some(r=>r.fixture===fixtureKey(g)));
});
