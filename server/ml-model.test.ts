import test from "node:test";
import assert from "node:assert/strict";
import {iso,minute} from "./ml-evidence";
import {compare,quotes,retailMarket, type Inputs} from "./ml-model";
import {form,recentMinutes} from "./ml-inputs";
import {windowAt} from "./ml-runner";
import {earlyNBA} from "./odds-snapshots";

const now=Date.now(),start=now+115*minute,g={sport:"nba",home:"Home",away:"Away",start:iso(start)};
const source=["draftkings","fanduel","betmgm","pinnacle","circasports"].map((key,i)=>({
  key,markets:[{key:"h2h",lastUpdate:iso(now-minute),outcomes:[{name:"Home",price:i?-240:-160},{name:"Away",price:i?210:145}]}]
}));
const books=quotes(g,source,now,now);
const report={at:iso(now-10*minute),out:0,uncertain:0,players:[]};
const inputs:Inputs={margin:2,rest:1,home:report,away:report,checked:iso(now),stop:null};
const split={source:"Playbook",providerTime:iso(now-minute),received:iso(now),tickets:63,awayTickets:37,money:55,awayMoney:45};
test("de-vig each book and exclude execution book; sharp is a distinct benchmark",()=>{
  const offer=retailMarket(books)!;
  assert.equal(offer.side,"home");assert.equal(offer.best.book,"draftkings");
  assert.equal(offer.market,books[1].fair);assert.notEqual(offer.market,books[0].fair);
  assert.equal(retailMarket(books.slice(1)),null);
  const d=compare(g,books,inputs,split,false,now);
  assert.ok(d.rows.every(r=>r.eligible));assert.equal(d.rows[0].action,"BET");
  assert.ok(Math.abs(d.rows.find(r=>r.strategy==="combined")!.p!-.6738011268248905)<1e-10);
  const reverse=compare({...g,home:g.away,away:g.home},quotes({...g,home:g.away,away:g.home},source,now,now),inputs,null,false,now);
  assert.equal(reverse.side,"away");assert.ok(Math.abs(d.market!-reverse.market!)<1e-10);
});
test("a stale price, duplicate feed, unmatched side, or third outcome cannot qualify",()=>{
  assert.deepEqual(quotes(g,source,now,now+11*minute),[]);
  assert.deepEqual(quotes(g,source,now-2*minute,now),[]);
  assert.deepEqual(quotes(g,[...source,...source],now,now),[]);
  assert.deepEqual(quotes({...g,away:"Other"},source,now,now),[]);
  const copy=structuredClone(source);copy[0].markets[0].outcomes.push({name:"Draw",price:320});
  assert.equal(quotes(g,copy,now,now).length,4);
  assert.equal(quotes(g,source,now,start).length,0);
});
test("missing data does not silently qualify the full model, conflict stops all",()=>{
  for(const s of [null,{...split,providerTime:null},{...split,providerTime:iso(now-31*minute)}]){
    const d=compare(g,books.slice(0,3),inputs,s,false,now);
    assert.equal(d.rows[0].action,"BET");
    assert.ok(d.rows.filter(r=>["split","sharp","combined","agreement"].includes(r.strategy)).every(r=>r.action==="PASS"&&r.p===null));
  }
  assert.ok(compare(g,books,inputs,split,true,now).rows.every(r=>r.action==="PASS"));
  assert.ok(compare(g,books,{...inputs,home:null},split,false,now).rows.every(r=>r.action==="PASS"));
  assert.ok(compare(g,books,{...inputs,home:{...report,at:iso(now-1441*minute)}},split,false,now).rows.every(r=>r.action==="PASS"));
  assert.ok(compare({...g,sport:"nfl"},books,{...inputs,stop:"QB unresolved"},split,false,now).rows.every(r=>r.action==="PASS"));
});
test("player news scenarios that flip the price decision force a pass",()=>{
  const test=structuredClone(source);
  test[0].markets[0].outcomes=[{name:"Home",price:-190},{name:"Away",price:170}];
  const d=compare(g,quotes(g,test,now,now),{...inputs,home:{...report,uncertain:100}},split,false,now);
  const row=d.rows.find(r=>r.strategy==="news")!;
  assert.ok(row.range);assert.equal(row.action,"PASS");assert.match(row.reason,/Player status/);
});
test("prior game margin and minute exposure never include the same day or a future game",()=>{
  const events=[0,-1,1].map(days=>({date:iso(start+days*1440*minute),id:days,seasonType:{type:2},competitions:[{
    status:{type:{completed:true,name:"STATUS_FINAL"}},competitors:[{team:{displayName:"Home"},score:{value:100}},{team:{displayName:"Away"},score:{value:90}}]
  }]}));
  assert.deepEqual(form({team:{displayName:"Home"},events},g,"Home"),{margin:2,rest:1,ids:["-1"]});
  const log={labels:["MIN"],seasonTypes:[{categories:[{events:[{eventId:"3",stats:["32"]},{eventId:"11",stats:["38"]}]}]}]};
  assert.equal(recentMinutes(log,Array.from({length:10},(_,i)=>String(i))),3.2);
  assert.equal(recentMinutes(null,[]),null);
});
test("fixed windows, no invented close, no after-start capture, and no bonus call on unknown or low budget",()=>{
  assert.equal(windowAt(start,now,now),"early");
  assert.equal(windowAt(start,start-9*minute,now),null);
  assert.equal(windowAt(start,start-9*minute,start-10*minute),"close");
  assert.equal(windowAt(start,start-3*minute,now),"cutoff");
  assert.equal(windowAt(start,start,now),null);
  const time=Date.parse("2026-12-18T21:00:00Z");
  const events=[{id:"1",home_team:"H",away_team:"A",commence_time:iso(time+115*minute)}];
  assert.equal(earlyNBA(events,time,new Set(),0,null),null);
  assert.equal(earlyNBA(events,time,new Set(),400,100),null);
  assert.deepEqual(earlyNBA(events,time,new Set(),10,490)?.markets,["h2h"]);
});
