import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type {AddressInfo} from "node:net";
import {createMatchupData,registerMatchups,standingsRows,beforeToday} from "./matchup-data";
import {MATCHUP_TTL} from "../shared/matchup";
const now=Date.parse("2027-01-01T18:00Z"),day="2027-01-01";
const entries=Array.from({length:30},(_,i)=>({team:{displayName:"Team "+i,abbreviation:"T"+i},
  stats:Object.entries({wins:5,losses:5,pointsFor:1100,pointsAgainst:1100}).map(([name,value])=>({name,value}))}));
const table={season:{year:2027},children:[{standings:{season:2027,seasonType:2,entries}}]};
test("MLB current banner with previous standings or empty StatsAPI season is unavailable",async()=>{
  const rows=entries.map(e=>({...e,stats:[...e.stats,{name:"gamesPlayed",value:10}]}));
  const mlb=(season:number)=>({...table,children:[{standings:{season,seasonType:2,entries:rows}}]});
  assert.deepEqual(standingsRows("MLB",2027,mlb(2026)),[]);
  const data=createMatchupData(async path=>path.includes("scoreboard")?{events:[]}:
    path.includes("statsapi")?{records:[]}:mlb(2027),()=>Date.parse("2027-04-02T18:00Z"));
  assert.equal((await data.table("MLB")).data,undefined);
});
const event={date:"2027-01-01T23:00Z",season:{year:2027,type:2},status:{type:{state:"pre"}},
  competitions:[{competitors:entries.slice(0,2).map(({team},i)=>({team,homeAway:i?"home":"away",
    records:[{type:"total",summary:"5-5"}],score:i?"110":"100"}))}]};
test("deduplicates reads, expires tables at TTL, rejects wrong season, no offseason requests",async()=>{
  let clock=now,reads=0;
  const data=createMatchupData(async path=>{reads++;return path.includes("scoreboard")?{events:[event]}:table},()=>clock);
  const [a,b]=await Promise.all([data.slate("NBA",day),data.slate("NBA",day)]);
  assert.equal(reads,4);assert.deepEqual(a,b);
  assert.equal(a.games[0].matchupReview.status,"ok");
  assert.match((await data.slate("MLB",day)).note!,/out of season/);
  assert.equal(reads,4);
  clock+=MATCHUP_TTL;
  await data.table("NBA");assert.equal(reads,7);
  assert.deepEqual(standingsRows("NBA",2026,table),[]);
});
test("standings must precede the two fresh slate checks; partial event lists never populate the league cache",async()=>{
  const paths:string[]=[];
  const data=createMatchupData(async path=>{
    paths.push(path);
    return path.includes("scoreboard")?{events:path.includes("web.api")?[]:[event]}:table;
  },()=>now);
  assert.equal((await data.table("NBA")).data,undefined);
  assert.match(paths[0],/standings/);assert.equal(paths.length,3);
});
test("same-day live, delayed and unverifiable records suppress affected teams only",()=>{
  for(const row of [{...event,status:{type:{state:"in"}}},{...event,date:"2027-01-01T16:00Z"},
    {...event,competitions:[{competitors:event.competitions[0].competitors.map(c=>({...c,records:[]}))}]}]){
    const teams=standingsRows("NBA",2027,table);
    assert.ok(beforeToday("NBA",teams,[row],day,2027,now));
    assert.deepEqual(teams.filter(t=>t.pending).map(t=>t.code),["T0","T1"]);
  }
});
test("today's earlier finals are removed from the baseline, not live games",()=>{
  const teams=standingsRows("NBA",2027,table);
  assert.ok(beforeToday("NBA",teams,[event],day,2027));assert.equal(teams[0].games,10);
  const final={...event,status:{type:{completed:true,state:"post"}}};
  assert.ok(beforeToday("NBA",teams,[final],day,2027));
  assert.equal(teams[0].games,9);assert.equal(teams[0].allowed,990);
  assert.equal(teams[1].scored,990);
});
test("read-only HTTP endpoints return 200 and show unavailability when the table fails",async t=>{
  const data=createMatchupData(async path=>{
    if(path.includes("scoreboard"))return {events:[event]};
    throw Error("offline");
  },()=>now);
  const app=express();registerMatchups(app,data);
  const server=app.listen(0,"127.0.0.1");
  t.after(()=>{server.closeAllConnections();server.close()});
  await new Promise<void>(resolve=>server.once("listening",resolve));
  const base="http://127.0.0.1:"+(server.address() as AddressInfo).port+"/api/matchup";
  for(const q of ["?sport=NBA&day="+day,"/board","?sport=unsupported","?sport=NBA&day=bad"]){
    const res=await fetch(base+q);assert.equal(res.status,200);
    const body=await res.json();assert.doesNotMatch(JSON.stringify(body),/offline/);
    if(q.endsWith(day))assert.equal(body.games[0].matchupReview.status,"unavailable");
  }
});
