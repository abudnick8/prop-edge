import test from "node:test";
import assert from "node:assert/strict";
import {closedGames} from "./edge-study";
import {goalieScreens,liveBoard,project,injuryVeto} from "./live-rules";
const date="2026-12-22",now=Date.parse(date+"T21:00:00Z"),start="2026-12-23T01:00:00Z";
const iso=(t:number)=>new Date(t).toISOString();
const teams={NSH:"Nashville Predators",WPG:"Winnipeg Jets"};
const books=[{book:"A",awaySpread:1.5,awaySpreadOdds:-180,homeSpreadOdds:155}];
const g={sport:"NHL",id:"game",status:"scheduled",gameTime:start,currentInserted:iso(now-60000),
  awayTeam:teams.WPG,homeTeam:teams.NSH,sourceCheck:{books},spread:{current:1.5}};
const apps=(team:string,player_id:number,saves:number,gsax:number)=>Array.from({length:10},(_,i)=>({
  team,player_id,saves,gsax,name:team+" starter",game_id:2026020100+i,game_type:2,started:true,date:"2026-12-"+(10+i),
  shots_against:30,unblocked_shots_faced:40
}));
const away=apps("WPG",1234567,28,.6),home=apps("NSH",7654321,26,-.4);
const fixture={gameDate:date,id:2026020596,gameType:2,season:20262027,gameState:"PRE",gameScheduleState:"OK",
  startTimeUTC:start,awayTeam:{abbrev:"WPG"},homeTeam:{abbrev:"NSH"}};
const feed={injuries:{timestamp:iso(now-1000),injuries:[{injuries:[]}]},stats:{dataAsOf:iso(now-1000),season:20262027,data:[...away,...home]},
  schedule:{currentDate:date,games:[fixture]},yesterday:{currentDate:"2026-12-21",games:[]}};
test("late checks require a real prior observation and ignore target scores and starters",()=>{
  const t=Date.parse(start)+60000;
  for(const gameState of ["PRE","LIVE","FINAL","OFF"]){
    const f={...feed,schedule:{...feed.schedule,games:[{...fixture,gameState,score:12}]},
      stats:{...feed.stats,data:[...feed.stats.data,{...away[0],date,saves:0}]}};
    assert.equal(goalieScreens(g,f,teams,t),null);
    assert.equal(goalieScreens(g,f,teams,t,start),null);
    assert.equal(goalieScreens({...g,currentInserted:start},f,teams,t,iso(now)),null);
    const replay=goalieScreens(g,f,teams,t,iso(now))!;
    assert.equal(replay.proof.us?.sv,28/30);
    assert.equal(replay.proof.injuriesAt,null);
  }
});
test("closed games preserve originals separately, exclude private records and expire at CT midnight",()=>{
  const p={permanentId:"one",grade:{gameId:g.id},sport:g.sport,gameTime:start,loggedAt:iso(now),odds:"-190",
    matchup:g.awayTeam+" @ "+g.homeTeam,boardStatus:"not_recommended",pick:"Winnipeg +1.5",result:"won"};
  const logs=[p,{...p,privateTracking:true,odds:"secret"}];
  const view=closedGames([],logs,[g],Date.parse(start));
  assert.equal(view.length,1);assert.equal(view[0].picks.length,1);
  assert.match(view[0].picks[0].result,/Withdrawn.*won/);
  assert.doesNotMatch(JSON.stringify(view),/secret/);
  assert.equal(closedGames([],logs,[g],Date.parse("2026-12-23T06:00Z")).length,0);
});
test("an injury or stale report stops a new signal, not the frozen grade",()=>{
  const report={timestamp:iso(now-500),injuries:[{injuries:[{athlete:{displayName:"Yaroslav Askarov"},status:"Injured Reserve"}]}]};
  assert.match(injuryVeto(report,["Yaroslav Askarov"],now)!,/ESPN/);
  assert.equal(injuryVeto(report,["Juuse Saros"],now),null);
  assert.ok(injuryVeto(report,["Juuse Saros"],now+1800000));
});
test("a second report can identify an injury but never clear a missing primary report",()=>{
  const missing={...feed,injuries:null,conflictReport:feed.injuries};
  assert.equal(goalieScreens(g,missing,teams,now)?.proof.veto,"Goalie injury check unavailable");
  const conflictReport={timestamp:iso(now-1000),injuries:[{injuries:[{athlete:{displayName:away[0].name},status:"Out"}]}]};
  assert.match(goalieScreens(g,{...missing,conflictReport},teams,now)?.proof.veto??"",/listed on ESPN/);
});
test("pending research requires a current match, unchanged goalies and price, never a graded win",()=>{
  const proof={us:{player:1},them:{player:2},screenMatched:true,veto:"Goalie injury check unavailable"};
  const d:any={id:"screen",game:"fixture",sport:"NHL",rule:"Goalie both",start,side:"home",line:1.5,price:"-150",cost:.6,
    venue:"Sportsbook",action:"PASS",proof};
  const view=(changes:any={},delayed=false)=>liveBoard([{id:d.id,evidence:d,result:null}],now,now,delayed,[{...d,...changes}]);
  assert.equal(view().games[0].pendingVerification,true);
  assert.equal(view().games[0].status,"PASS");
  assert.equal(view().rules.some(r=>r.w+r.l>0),false);
  assert.equal(view({},true).games[0].pendingVerification,false);
  for(const patch of [{cost:.65},{side:"away"},{proof:{...proof,screenMatched:false}},
    {proof:{...proof,us:{player:3}}},{proof:{...proof,veto:"Goalie listed on ESPN injury report"}}])
    assert.equal(view(patch).games[0].pendingVerification,false);
});
test("rotation uses earlier starts, GSAx includes relief, no actual starter leakage",()=>{
  const prior=project(away,"WPG",date)!;
  assert.equal(prior.sv,28/30);assert.equal(prior.rate,1.5);
  assert.deepEqual(project([...away,{...away[0],date,saves:0,gsax:-10}],"WPG",date),prior);
  assert.equal(project(away.map((a,i)=>({...a,player_id:i+1})),"WPG",date),null);
  assert.equal(project(away.slice(0,4),"WPG",date),null);
  const extra={...away[0],started:false,date:"2026-12-20",gsax:0,saves:0};
  const relief=project([...away,extra],"WPG",date)!;
  assert.equal(relief.sv,prior.sv);assert.ok(relief.rate!<prior.rate!);
  assert.equal(project([...away,{...extra,gsax:null}],"WPG",date)?.rate,null);
});
test("six independent NHL cohorts, controls and rest rules",()=>{
  const x=goalieScreens(g,feed,teams,now)!;
  assert.equal(x.best.side,"away");assert.equal(x.best.line,1.5);
  assert.equal(Object.entries(x.screens).filter(([k,v])=>k.startsWith("Goalie")&&v).length,6);
  const pricey=goalieScreens({...g,sourceCheck:{books:[{...books[0],awaySpreadOdds:-270,homeSpreadOdds:220}]}},feed,teams,now)!;
  assert.equal(pricey.screens["Control expensive"],true);
  assert.equal(pricey.screens["Goalie capped"],false);
  assert.equal(pricey.screens["Goalie both"],false);
  const yesterday={...feed.yesterday,games:[{...fixture,id:2026020588}]};
  assert.equal(goalieScreens(g,{...feed,yesterday},teams,now),null);
  const data=[...feed.stats.data,...[away,home].map(a=>({...a[0],date:"2026-12-21",game_id:2026020588}))];
  const tired=goalieScreens(g,{...feed,yesterday,stats:{...feed.stats,data}},teams,now)!;
  assert.equal(tired.screens["Goalie saves"],true);assert.equal(tired.screens["Goalie rested"],false);
});
test("no price inference, stale feeds, late or ambiguous games",()=>{
  for(const change of [{status:"live"},{homeTeam:"Other"},{currentInserted:iso(now-2000000)},
    {sourceCheck:{books:[{...books[0],awaySpread:2.5}]}},{sourceCheck:{books:[{...books[0],homeSpreadOdds:null}]}}])
    assert.equal(goalieScreens({...g,...change},feed,teams,now),null);
  assert.equal(goalieScreens(g,feed,teams,Date.parse(start)),null);
  assert.equal(goalieScreens(g,{...feed,schedule:{...feed.schedule,games:[fixture,fixture]}},teams,now),null);
  assert.equal(goalieScreens(g,{...feed,stats:{...feed.stats,dataAsOf:iso(now+1000)}},teams,now),null);
});
test("one game for overlaps, live withdrawal on worse prices, no private quote leakage and CT rollover",()=>{
  const rows=["Goalie capped","Goalie both","Control .910"].map(rule=>{
    const evidence:any={rule,id:rule,sport:"NHL",venue:"Sportsbook",action:"PAPER",game:"fx",side:"away",
      line:1.5,cost:.62,price:"-163",start,proof:{us:{name:"A"},them:{name:"B"},internal:"secret"}};
    return {id:rule,evidence,result:null};
  });
  const privateRow={...rows[0],evidence:{...rows[0].evidence,venue:"Robinhood",price:"private"}};
  const current=rows.map(r=>r.evidence);
  const live=liveBoard([...rows,privateRow],now,now,false,current);
  assert.equal(live.games.length,1);assert.equal(live.games[0].status,"SIGNAL");assert.equal(live.games[0].matches.length,2);
  assert.doesNotMatch(JSON.stringify(live),/private|secret|Control/);
  assert.equal(liveBoard(rows,now,now,false,current.map(r=>({...r,cost:.64}))).games[0].status,"PASS");
  const finished=rows.map(r=>({...r,result:"won"}));
  const graded=liveBoard(finished,now,Date.parse("2026-12-23T05:59Z"),false,[]);
  assert.equal(graded.games[0].result,"won");assert.equal(graded.rules.filter(r=>r.w===1).length,2);
  assert.equal(liveBoard(finished,now,Date.parse("2026-12-23T06:00Z"),false,[]).games.length,0);
});
