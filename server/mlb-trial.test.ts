import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {randomBytes} from "node:crypto";
import {Pool} from "pg";
import type {MLQuery} from "./ml-evidence";
import type {Read} from "./mlb-trial-feeds";

process.env.JWT_SECRET=randomBytes(32).toString("hex");
const {mlDDL,iso,minute,boardAudit,fixtureKey}=await import("./ml-evidence");
const {propLineDDL}=await import("./ml-propline");
const {etDay}=await import("./odds-snapshots");
const {compare,quotes}=await import("./ml-model");
const {afterChange,baseballDDL,baseballWindows,gradeBaseball}=await import("./mlb-trial");
const {baseballInputs}=await import("./mlb-trial-feeds");
const {baseballForm}=await import("./mlb-trial-form");
const {baseballComparison,mlbVersion,linkedSplit,settlement,termResult}=await import("./mlb-trial-model");
const {baseballEvents,summarize,registerScorecard}=await import("./ml-scorecard");
const {signJWT}=await import("./auth");
// The synthetic 11-day history must lie inside one regular season, even on Jan 1.
const now=Date.parse("2026-07-10T18:00:00Z");
const g={sport:"mlb" as const,event:"mlb123",home:"New York Yankees",away:"Tampa Bay Rays",start:iso(now+90*minute)};
const day=etDay(Date.parse(g.start)),season=Number(day.slice(0,4));
const shift=(n:number)=>iso(Date.parse(day)-n*86400000).slice(0,10);
const ids=(n:number)=>Array.from({length:9},(_,i)=>n+i);
const official={gamePk:823494,gameNumber:1,homeId:"mlb:147",awayId:"mlb:139",gameType:"R"};
const raw:any={gamePk:official.gamePk,officialDate:day,gameDate:g.start,gameNumber:1,gameType:"R",doubleHeader:"N",
  scheduledInnings:9,venue:{name:"Yankee Stadium"},status:{abstractGameState:"Preview",detailedState:"Scheduled",startTimeTBD:false},
  lineups:{awayPlayers:ids(10).map(id=>({id})),homePlayers:ids(20).map(id=>({id}))},
  teams:{home:{team:{name:g.home,id:147},probablePitcher:{id:2}},away:{team:{name:g.away,id:139},probablePitcher:{id:1}}}};
const slate=(game:any)=>({dates:[{date:day,games:[game]}]});
const final:any={...raw,status:{abstractGameState:"Final",detailedState:"Final"},linescore:{currentInning:9,teams:{away:{runs:6},home:{runs:1}}},
  teams:{home:{...raw.teams.home,score:1},away:{...raw.teams.away,score:6}}};
function feed(game=raw){
  return {gamePk:game.gamePk,gameData:{game:{type:"R",gameNumber:game.gameNumber},datetime:{dateTime:game.gameDate,officialDate:game.officialDate},
    status:game.status,teams:{away:{id:139},home:{id:147}},weather:{condition:"Cloudy",temp:"65",wind:"13 mph"},
    probablePitchers:{home:game.teams.home.probablePitcher,away:game.teams.away.probablePitcher}},
    liveData:{linescore:game.linescore,boxscore:{teams:{away:{pitchers:[1],battingOrder:ids(10)},home:{pitchers:[2],battingOrder:ids(20)}}},
      plays:{allPlays:[{about:{startTime:game.gameDate},playEvents:[
        {isPitch:false,startTime:iso(Date.parse(game.gameDate)-60*minute)},{isPitch:true,startTime:game.gameDate}
      ]}]}}};
}
const all=[1,2,...ids(10),...ids(20)];
function fake(game=raw):Read{
  return async url=>{
    if(url.includes("hydrate="))return slate(game);
    if(url.includes("/feed/live"))return feed(game);
    if(url.includes("/people?"))return {people:all.map(id=>({id,fullName:"Player "+id,pitchHand:{code:id===2?"L":"R"},batSide:{code:"R"}}))};
    if(url.includes("/injuries"))return {timestamp:iso(now-minute),injuries:[g.home,g.away].map(displayName=>({displayName,injuries:[]}))};
    if(url.includes("baseballsavant"))return all.map(id=>({player_id:id,pa:"120",xwoba:".320",year:String(season-1)}));
    if(url.includes("/boxscore")){
      const team=(id:number)=>({team:{id},pitchers:[1,2],players:{ID2:{stats:{pitching:{numberOfPitches:15}}}}});
      return {teams:{home:team(147),away:team(139)}};
    }
    if(url.includes("startDate="))return {dates:[{games:Array.from({length:12},(_,i)=>({...final,
      officialDate:shift(i),gamePk:i+1,teams:{home:{...final.teams.home,score:i===0?97:3},away:{...final.teams.away,score:2}}}))}]};
    throw Error("unexpected provider");
  };
}
function prices(at=now){
  return ["draftkings","betmgm","fanduel","pinnacle","circasports"].map((key,i)=>({key,
    markets:[{key:"h2h",lastUpdate:iso(at-2*minute),outcomes:[{name:g.home,price:i?-240:-150},{name:g.away,price:i?200:130}]}]}));
}
const books=quotes(g,prices(),now-minute,now);
const opts={sport:"mlb",strategy:"market" as const,version:mlbVersion,band:"all",book:"all",terms:"action" as const};
test("baseball model excludes NFL weights, same-day scores, future games and partial history",async()=>{
  assert.throws(()=>compare(g,books,null,null,false,now),/No pregame/);
  const form=await baseballInputs(raw,now,fake());
  assert.equal(form.reason,null);
  assert.equal(form.form?.margin,2);
  assert.deepEqual(form.form?.homeIds,[2,3,4,5,6,7,8,9,10,11]);
  assert.equal(form.teams?.home.relief?.pitches,45);
  assert.equal(form.teams?.away.platoon,9);assert.equal(form.teams?.home.covered,9);
  assert.equal(form.statcastYear,season-1);assert.equal(form.teams?.away.starterX,.32);
  assert.equal(baseballForm([],day,g.home,g.away),null);
  const c=baseballComparison(books,form,null,now,null);
  assert.equal(c.side,"home");assert.equal(c.price,-150);
  assert.ok(Math.abs(c.market!-.679245283)<1e-7);
  assert.ok(c.rows.find(x=>x.strategy==="form")?.screen);
  assert.ok(c.rows.every(x=>x.action==="PASS"));
  assert.equal(c.rows.find(x=>x.strategy==="combined")?.eligible,false);
  assert.equal(baseballComparison(books.slice(0,2),form,null,now,null).side,null);
});
test("incomplete inputs block baseball only, not the independent retail baseline",async()=>{
  const missing=await baseballInputs({...raw,lineups:null},now,fake());
  assert.match(missing.reason!,/batting orders/);
  const c=baseballComparison(books,missing,null,now,null);
  assert.equal(c.rows.find(r=>r.strategy==="form")?.eligible,false);
  assert.equal(c.rows.find(r=>r.strategy==="market")?.eligible,true);
  for(const path of ["/injuries","/people?","/boxscore","baseballsavant","/feed/live","startDate="]){
    const v=await baseballInputs(raw,now,async (url,ttl)=>url.includes(path)?null:fake()(url,ttl));
    assert.ok(v.reason,path);
  }
  const changed=structuredClone(raw);changed.teams.home.probablePitcher={id:8};
  assert.match((await baseballInputs(changed,now,fake())).reason!,/changed/);
  const out=await baseballInputs(raw,now,async(url,t)=>{
    const r=await fake()(url,t);
    if(url.includes("/injuries"))r.injuries[0].injuries=[{athlete:{displayName:"Player 2"},status:"Out"}];
    return r;
  });
  assert.match(out.reason!,/ESPN availability conflicts/);
});
test("split filters require the precise saved book, game, quote and clocks, never alter probability",async()=>{
  const d:any={game:g,official,providerStart:g.start,odds:{snapshot:"3"},provider:"PropLine",book:"draftkings",market:"moneyline",version:"propline-capture-v1",
    sourceUpdated:iso(now-3*minute),fetched:iso(now-minute),received:iso(now),checked:iso(now),
    home:{teamId:"mlb:147",tickets:52,handle:69,lastChange:iso(now-50*minute),price:-150},
    away:{teamId:"mlb:139",tickets:48,handle:31,lastChange:iso(now-minute),price:130}};
  const split=(e=d)=>linkedSplit({id:"abc",reason:"captured",evidence:e},official,g,"3",books,now);
  const data=split();assert.ok(data);assert.equal(data.recent,false);
  const s=baseballComparison(books,await baseballInputs(raw,now,fake()),data,now,null);
  assert.equal(s.rows.find(r=>r.strategy==="split")!.p,s.market);
  assert.equal(s.rows.find(r=>r.strategy==="combined")!.p,s.baseball);
  assert.equal(s.rows.find(r=>r.strategy==="agreement")!.eligible,false);
  for(const patch of [{provider:"Playbook"},{sourceUpdated:iso(now-31*minute)},{odds:{snapshot:"4"}},
    {official:{...official,gamePk:823543}},{home:{...d.home,price:-145}},{away:{...d.away,tickets:92}},
    {game:{...g,start:iso(now+minute)}},{game:{...g,home:g.away}},{providerStart:iso(now+minute)},
    {checked:iso(now+minute)},{fetched:iso(now-6*minute)}])
    assert.equal(split({...d,...patch}),null);
});
test("a new capture cannot recycle a book's pre-change price",()=>{
  assert.equal(afterChange(books,now-minute).length,0);
  assert.equal(afterChange(books,now-2*minute).length,0);
  assert.equal(afterChange(books,now-3*minute).length,5);
  assert.equal(afterChange(books,null).length,5);
});
test("full-game settlement requires two matching final scores; voids and suspensions are not losses",()=>{
  const ref={game:g,official},v=settlement(final,ref,feed(final));
  assert.equal(typeof v,"object");if(typeof v==="object"){assert.equal(v.home,1);assert.equal(v.away,6);assert.equal(v.first,g.start);}
  const noPitch=feed(final);noPitch.liveData.plays.allPlays[0].playEvents.pop();
  assert.equal(settlement(final,ref,noPitch),"review");
  assert.equal(settlement(raw,ref,null),"wait");
  for(const patch of [{gamePk:823543},{gameNumber:2},{scheduledInnings:7},{resumedFrom:g.start},{resumeDate:g.start},
      {gameDate:iso(now+100*minute)},{status:{detailedState:"Suspended"}},{status:{detailedState:"Postponed"}},
      {teams:{...final.teams,home:{...final.teams.home,score:99}}}]){
    assert.equal(settlement({...final,...patch},ref,feed(final)),"review");
  }
  assert.equal(termResult("action",[1,2],[1,4]),"settle");
  assert.equal(termResult("listed",[1,2],[1,4]),"void");
  assert.equal(termResult("listed",[1,2],[1,2]),"settle");
  assert.equal(termResult("listed",[],[1,2]),"review");
  assert.equal(termResult("unknown",[1,2],[1,2]),"review");
});
test("MLB owner endpoint isolates versions, strategies and paper terms",async()=>{
  const app=express();registerScorecard(app,async()=>({rows:[]}),()=>true);
  const server=app.listen(0,"127.0.0.1");await new Promise(resolve=>server.once("listening",resolve));
  const url="http://127.0.0.1:"+(server.address() as any).port+"/api/owner/moneyline/scorecard?";
  const get=(p:any,isOwner=true)=>fetch(url+new URLSearchParams({...opts,...p}),
    {headers:{authorization:"Bearer "+signJWT({userId:1,email:"owner@example.invalid",tier:"basic",isOwner})}});
  try{
    assert.equal((await fetch(url+"sport=mlb")).status,401);
    assert.equal((await get({},false)).status,403);
    const response=await get({});
    assert.equal(response.status,200);assert.match(response.headers.get("cache-control")!,/no-store/);
    assert.equal((await response.json()).filter.version,mlbVersion);
    const defaults=await fetch(url+"sport=mlb",{headers:{authorization:"Bearer "+signJWT({userId:1,email:"owner@example.invalid",tier:"basic",isOwner:true})}});
    assert.deepEqual((await defaults.json()).filter,opts);
    for(const p of [{terms:"invalid"},{strategy:"news"},{version:"pregame-v1"},{sport:"nba"},{strategy:"__proto__"}])
      assert.equal((await get(p)).status,400);
  }finally{server.close();}
});

const url=process.env.TEST_DATABASE_URL;
function postgres(name:string,fn:(q:MLQuery)=>Promise<void>){
  test("Postgres: "+name,{skip:!url&&"set TEST_DATABASE_URL"},async()=>{
    const schema="mlb_trial_"+randomBytes(8).toString("hex");
    const pool=new Pool({connectionString:url,options:"-c search_path="+schema});
    const q:MLQuery=(sql,args)=>pool.query(sql,args);
    try{
      await q("CREATE SCHEMA "+schema);
      for(const ddl of [...mlDDL,...baseballDDL])await q(ddl);
      await fn(q);
    }finally{await q("DROP SCHEMA IF EXISTS "+schema+" CASCADE");await pool.end();}
  });
}
async function store(q:MLQuery,game=g,at=now,lines=prices(at),plan="snapshot"){
  await q(`INSERT INTO odds_api_calls(plan_key,sport,kind,month,status) VALUES($1,'mlb','early','2026-12','ok')`,[plan]);
  await q(`INSERT INTO odds_api_snapshots(plan_key,sport,event_id,commence_time,home_team,away_team,captured_at,
    minutes_to_start,is_close,bookmakers) VALUES($1,'mlb',$2,$3,$4,$5,$6,90,false,$7)`,
    [plan,game.event,game.start,game.home,game.away,iso(at-minute),JSON.stringify(lines)]);
}
postgres("no games or totals-only snapshots cannot produce a research moneyline",async q=>{
  let reads=0;
  const read=async()=>{reads++;return null;};
  await baseballWindows(q,now,read,[]);
  const totals=prices();for(const b of totals)b.markets[0].key="totals";
  await store(q,g,now,totals);
  await baseballWindows(q,now,read,[g]);
  assert.equal(reads,0);
  assert.equal((await q("SELECT id FROM mlb_trial_frames")).rows.length,0);
});
postgres("unverified identities, conflicting odds IDs and duplicate starts are never joined",async q=>{
  await store(q);
  for(const patch of [{gameDate:iso(now+91*minute)},{status:{...raw.status,detailedState:"Postponed"}},
    {doubleHeader:"S",gameNumber:2},{gameType:"S"},{resumeDate:g.start},{scheduledInnings:7}]){
    await baseballWindows(q,now,fake({...raw,...patch}),[g]);
  }
  await baseballWindows(q,now,fake(),[g,{...g,event:"other"}]);
  await baseballWindows(q,now,fake(),[g,{...g,start:iso(now+95*minute)}]);
  assert.equal((await q("SELECT id FROM mlb_trial_frames")).rows.length,0);
});
postgres("a missed window is a pass, not a replacement for the first real price",async q=>{
  const start=iso(now+28*minute),game={...g,start},officialDate=etDay(Date.parse(start));
  const read:Read=async()=>({dates:[{date:officialDate,games:[{...raw,gameDate:start,officialDate}]}]});
  await baseballWindows(q,now,read,[game]);
  const first=(await q("SELECT * FROM mlb_trial_frames")).rows[0];
  assert.equal(first.evidence.data.slot,"early-missed");
  assert.equal(first.evidence.data.price,null);
  const rows=await baseballEvents(q,opts);
  const second=structuredClone(rows[0]);
  second.id="priced";second.observed=iso(now+20*minute);
  second.evidence.data=baseballComparison(books,null,null,now+20*minute,null);
  const s=summarize([...rows,second],opts,now+21*minute);
  assert.equal(s.first.missing,1);assert.equal(s.priced?.pending,1);assert.equal(s.market.pending,1);
  assert.equal(s.latest.games,1);assert.equal(s.first.games,1);
});
postgres("permanent original, snapshot, recheck after starter change, no duplicate or cross-league writes",async q=>{
  await store(q);
  const c:any={sport:"MLB",permanentId:"frozen-1",matchup:g.away+" @ "+g.home,grade:{market:"ml",side:"home"},gameTime:g.start,odds:"-170"};
  await boardAudit(q,[c],now-4*minute);
  const before=(await q("SELECT * FROM ml_trial_events")).rows;
  await Promise.all([baseballWindows(q,now,fake(),[g]),baseballWindows(q,now,fake(),[g])]);
  const changed=structuredClone(raw);changed.teams.home.probablePitcher.id=6;
  await baseballWindows(q,now,fake(changed),[g]);
  await baseballWindows(q,now,fake(changed),[g]);
  const rows=(await q("SELECT * FROM mlb_trial_frames ORDER BY observed,id")).rows;
  assert.equal(rows.length,2);assert.equal(rows[0].evidence.data.originals[0].id,"frozen-1");
  assert.equal(rows[0].evidence.data.price,-150);
  assert.equal(rows[1].evidence.data.prior,rows[0].id);
  assert.ok(rows[1].evidence.data.edge.notices.includes("Starter changed"));
  assert.equal(rows[1].evidence.data.edge.read,null);
  assert.ok(rows[1].evidence.data.rows.every((r:any)=>!r.screen&&r.reason.includes("Starter changed")));
  assert.deepEqual((await q("SELECT * FROM ml_trial_events")).rows,before);
  const score=summarize(await baseballEvents(q,opts),opts,now);
  assert.equal(score.first.games,1);assert.equal(score.latest.passes,1);
  assert.equal(score.live[0].original?.price,-170);assert.equal(score.live[0].action,"PASS");assert.equal(score.live[0].held,null);
  assert.equal(score.original.review,1);assert.equal(score.tickets.l,0);
  await baseballWindows(q,now,fake(),[g]);
  await baseballWindows(q,now,fake(),[g]);
  const again=(await q("SELECT * FROM mlb_trial_frames ORDER BY observed,id")).rows;
  assert.equal(again.length,3);assert.equal(again[2].evidence.data.prior,rows[1].id);
  assert.equal(again[2].evidence.data.price,null);
  await assert.rejects(q("UPDATE mlb_trial_frames SET version='new'"),/insert-only/);
  await assert.rejects(q("DELETE FROM mlb_trial_frames"),/insert-only/);
});
postgres("exact gamePk grades once, independent closing price, listed pitcher void, missing terms and after-start exclusion",async q=>{
  const start=iso(now-140*minute),game={...g,start};
  const done={...final,gameDate:start,officialDate:etDay(Date.parse(start))};
  const at=now-220*minute;
  const data={...baseballComparison(books,null,null,at,null),players:{starters:[1,99]},captured:iso(at)};
  const ev=JSON.stringify({game,official,data});
  await q(`INSERT INTO mlb_trial_frames(id,game_pk,fixture,event,version,observed,kickoff,evidence,stored)
    VALUES('test',$1,$2,$3,$4,$5,$6,$7,$5)`,[official.gamePk,fixtureKey(game),g.event,mlbVersion,iso(at),start,ev]);
  await assert.rejects(q(`INSERT INTO mlb_trial_frames(id,game_pk,fixture,event,version,observed,kickoff,evidence)
    VALUES('late',$1,$2,$3,$4,$5,$6,$7)`,[official.gamePk,fixtureKey(game),g.event,mlbVersion,iso(at),start,ev]),/check constraint/);
  await store(q,game,now-146*minute);
  await q("UPDATE odds_api_snapshots SET is_close=true");
  const read:Read=async u=>u.includes("/feed/live")?feed(done):{dates:[{date:done.officialDate,games:[done]}]};
  await gradeBaseball(q,now,read);await gradeBaseball(q,now,read);
  assert.equal((await q("SELECT * FROM mlb_trial_grades")).rows.length,1);
  const result=summarize(await baseballEvents(q,opts),opts,now);
  assert.equal(result.first.l,1);assert.equal(result.first.units,-1);assert.equal(result.first.closes,1);
  assert.equal(result.first.forecasts,1);assert.equal(result.recent[0].finalAction,"PASS");
  const listed={...opts,terms:"listed" as const};
  const alt=summarize(await baseballEvents(q,listed),listed,now);
  assert.equal(alt.first.voids,1);assert.equal(alt.first.l,0);assert.equal(alt.first.forecasts,0);
  const earlyPitch=iso(Date.parse(start)-4*minute),received=iso(Date.parse(start)-2*minute);
  await q(`INSERT INTO mlb_trial_frames(id,game_pk,fixture,event,version,observed,kickoff,evidence,stored)
    VALUES('early',$1,$2,$3,$4,$5,$6,$7,$5)`,[823543,fixtureKey(game),g.event,mlbVersion,received,start,
    JSON.stringify({game,official:{...official,gamePk:823543},data})]);
  await q("INSERT INTO mlb_trial_grades(game_pk,status,evidence) VALUES(823543,'final',$1)",[JSON.stringify({first:earlyPitch,home:7,away:4})]);
  assert.equal((await baseballEvents(q,opts)).length,1);
  await assert.rejects(q("TRUNCATE mlb_trial_grades"),/insert-only/);
});
postgres("PropLine is optional and a late matching observation appends without overwriting",async q=>{
  await store(q);
  await baseballWindows(q,now,fake(),[g]);
  for(const ddl of propLineDDL)await q(ddl);
  const split={game:g,official,eventId:53197,bookEventId:"34118079",providerStart:g.start,odds:{snapshot:"1"},provider:"PropLine",book:"draftkings",market:"moneyline",version:"propline-capture-v1",
    sourceUpdated:iso(now-3*minute),fetched:iso(now-minute),received:iso(now),checked:iso(now),
    home:{teamId:"mlb:147",tickets:52,handle:69,lastChange:iso(now-2*minute),price:-150},
    away:{teamId:"mlb:139",tickets:48,handle:31,lastChange:iso(now-minute),price:130}};
  await q(`INSERT INTO ml_propline_checks(id,sport,fixture,odds_event,capture_window,cutoff,checked,reason,original_ids,evidence)
    VALUES('pl1','mlb','mlb:gamePk:823494',$1,'early',$2,$3,'captured','{}',$4)`,[g.event,g.start,iso(now),JSON.stringify(split)]);
  await baseballWindows(q,now,fake(),[g]);
  const s={...opts,strategy:"combined" as const},score=summarize(await baseballEvents(q,s),s,now);
  assert.equal(score.first.missing,1);assert.equal(score.latest.missing,0);assert.equal(score.latest.games,1);
  assert.equal(score.live[0].split?.money,69);assert.equal(score.live[0].research?.splitRecent,true);
  assert.equal(score.live[0].research?.edge?.read?.prop.gap,true);
  assert.equal(score.live[0].research?.edge?.read?.play.gap,null);
  const {strategyEvents,performance}=await import("./ml-performance");
  const filter={sport:"mlb",feed:"prop",window:"early",terms:"action",paired:false} as const;
  const report=performance(await strategyEvents(q,filter),filter);
  assert.equal(report.games,1);assert.equal(report.rows[1].stats.pending,1);
  assert.equal(score.common?.length,6);
  assert.ok(score.common?.every(r=>r.stats.games===1&&r.stats.pending===1));
  assert.equal(score.priced?.missing,1);
});
