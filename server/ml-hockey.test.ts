import test from "node:test";
import assert from "node:assert/strict";
import {hockeyFinal,hockeyForm,hockeyInputs,starter} from "./ml-hockey";
import {iso,minute} from "./ml-pricing";
import {etDay} from "./odds-snapshots";
import {compare,quotes} from "./ml-model";
import {summarize} from "./ml-scorecard";
import archive from "./data/ml-history.json";
const now=Date.now(),start=iso(now+100*minute),date=etDay(Date.parse(start));
const season=20262027;
const g={sport:"nhl",away:"Boston Bruins",home:"New Jersey Devils",start};
const game={id:2026020567,gameState:"FUT",gameScheduleState:"OK",startTimeUTC:start,gameDate:date,gameType:2,season,
  homeTeam:{abbrev:"NJD"},awayTeam:{abbrev:"BOS"}};
const schedule={games:Array.from({length:10},(_,i)=>({...game,id:i+1,gameState:"OFF",gameDate:iso(Date.parse(date)-(i+1)*86400000).slice(0,10),
  homeTeam:{abbrev:"NJD",score:4},awayTeam:{abbrev:"BOS",score:2}}))};
const goalies=(id:number)=>({goalies:[{starter:true,playerId:id,name:{default:"G. Test"+id}}]});
const box={...game,gameState:"PRE",playerByGameStats:{homeTeam:goalies(1),awayTeam:goalies(2)}};
const reports={injuries:[g.away,g.home].map(displayName=>({displayName,injuries:[{status:"Out",athlete:{displayName:"Skater"},date:iso(now-minute)}]}))};
const read=async(url:string)=>url.includes("/score/")?{games:[game]}:url.includes("injuries")?reports:url.includes("boxscore")?box:schedule;
test("NHL last ten excludes same-day scores, unresolved goalies and post-start boxes",async()=>{
  assert.deepEqual(hockeyForm({games:[...schedule.games,{...game,gameState:"OFF"}]},"NJD",date,season),{margin:2,rest:1});
  assert.equal(hockeyForm({games:schedule.games.slice(1)},"BOS",date,season),null);
  assert.equal(starter({...box,gameState:"LIVE"},game.id,"awayTeam","BOS",start),null);
  const good=await hockeyInputs(g,read);
  assert.equal(good.stop,null);assert.equal(good.margin,4);assert.equal(good.rest,0);
  const missing=await hockeyInputs(g,async u=>u.includes("boxscore")?null:read(u));
  assert.match(missing.stop!,/goalies/);
  const uncertain=await hockeyInputs(g,async u=>u.includes("injuries")?null:read(u));
  assert.match(uncertain.stop!,/injury/);
  await assert.rejects(hockeyInputs(g,async()=>({games:[game,game]})));
  const books=quotes(g,["draftkings","fanduel","betmgm"].map((key,i)=>({key,
    markets:[{key:"h2h",lastUpdate:iso(now-minute),outcomes:[{name:g.home,price:i?-240:-160},{name:g.away,price:i?210:145}]}]})),now,now);
  const at=Date.now();
  const d=compare(g,books,good,null,false,at);
  assert.equal(d.version,"nhl-form-v1");
  assert.equal(d.rows.find(r=>r.strategy==="news")!.action,"BET");
  assert.ok(compare(g,books,missing,null,false,at).rows.every(r=>r.action==="PASS"));
  const result=summarize([{id:"1",fixture:"a",observed:iso(at),kind:"decision",evidence:{game:g,data:{...d,captured:iso(now)}},
    home:null,away:null,close_at:null,close_home:null}],{sport:"nhl",version:d.version,strategy:"news",band:"all",book:"all"},at);
  assert.equal(result.live[0].action,"PASS");assert.equal(result.latest.pending,1);
});
test("NHL only grades an exact official final, including OT and SO",()=>{
  for(const lastPeriodType of ["REG","OT","SO"]){
    const f={...game,gameState:"OFF",gameOutcome:{lastPeriodType},homeTeam:{...game.homeTeam,score:2},awayTeam:{...game.awayTeam,score:3}};
    assert.deepEqual(hockeyFinal({games:[f]},g,game.id),{home:2,away:3,id:String(game.id)});
    for(const patch of [{id:1},{gameState:"LIVE"},{gameScheduleState:"PPD"},{startTimeUTC:iso(now)},{homeTeam:{abbrev:"NJD",score:3}}])
      assert.equal(hockeyFinal({games:[{...f,...patch}]},g,game.id),null);
  }
});
test("offline money gap samples remain subsets; published historical counts are fixed",()=>{
  for(const {market,gap} of Object.values(archive.leagues)){
    assert.ok(gap.w<=market.w&&gap.l<=market.l&&gap.from>=market.from&&gap.to<=market.to);
  }
  assert.equal(archive.leagues.nfl.gap.w,294);
  assert.equal(archive.leagues.nba.gap.l,674);
  assert.equal(archive.leagues.nhl.gap.w,195);
  assert.equal(archive.leagues.mlb.gap.l,982);
  assert.equal(archive.hockey.form.w+archive.hockey.form.l,4);
});
