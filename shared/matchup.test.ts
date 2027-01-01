import test from "node:test";
import assert from "node:assert/strict";
import fixtures from "./matchup-fixtures.json";
import {MATCHUP_TTL,leagueComparison,matchupLookup,matchupSeason,matchupVerdict,
  projectMatchup,unavailableMatchup,type MatchupSport,type LeagueProfiles} from "./matchup";

for(const x of fixtures)test(x.sport+" "+x.away.team+" at "+x.home.team+" "+x.date,()=>{
  const sport=x.sport as MatchupSport,e=x.expected;
  const p=projectMatchup(sport,x.leagueAvg,x.away,x.home);
  const m={...unavailableMatchup(sport,x.away.team,x.home.team,""),status:"ok" as const,projected:p};
  for(const [a,b] of [[p.home,e.home],[p.away,e.away],[p.margin,e.homeMargin],[p.total,e.total]])
    assert.ok(Math.abs(a-b)<.00011,JSON.stringify({a,b}));
  for(const [decision,label] of [
    [matchupVerdict(m,{market:"moneyline",side:"home"}),e.homeVerdict],
    [matchupVerdict(m,{market:"moneyline",side:"away"}),e.awayVerdict],
    [matchupVerdict(m,{market:"spread",side:"home",line:x.homeHandicap}),e.homeSpreadVerdict],
    [matchupVerdict(m,{market:"total",side:"over",line:x.bookTotal}),e.overVerdict],
  ] as const)assert.equal(decision.verdict.toUpperCase(),label);
});
const now=Date.parse("2027-01-01T17:00Z"),start=new Date(now+3600000).toISOString();
function make():LeagueProfiles{
  const teams=Array.from({length:32},(_,i)=>({code:"T"+i,name:"Team "+i,games:10,scored:200,allowed:200}));
  teams[0].scored=250;teams[1].scored=150;teams[2].allowed=250;teams[3].allowed=150;
  return {teams,sport:"NFL",season:2026,asOf:new Date(now).toISOString(),sources:["https://www.espn.com/nfl/standings"]};
}
test("opposing defense, best ranks and symmetry",()=>{
  const d=make(),get=leagueComparison(d),[a,b,c,e]=d.teams;
  const r=get(a,e,now),mirror=get(e,a,now);
  assert.equal(r.away.expected,18.75);
  assert.equal(r.away.offense.rank,1);
  assert.equal(r.away.opposingDefense.rank,1);
  assert.equal(r.projected?.margin,-mirror.projected!.margin);
  assert.ok(get(a,c,now).away.expected!>r.away.expected!);
  assert.equal(get(a,b,now).home.expected,15);
});
test("minimum games, stale/future, conflicts, unknown names and post-start",()=>{
  const d=make(),get=leagueComparison(d),[a,b]=d.teams;
  assert.equal(get(a,b,now-1).status,"unavailable");
  assert.equal(get(a,b,now+MATCHUP_TTL).status,"unavailable");
  const lookup=matchupLookup({leagues:{NFL:d},notes:{}},now);
  assert.equal(lookup("NFL","Team 0","T1",start).status,"ok");
  assert.equal(lookup("NFL","Team","T1",start).status,"unavailable");
  assert.equal(lookup("NFL","Team 0","T1",d.asOf).status,"unavailable");
  a.conflict=true;
  assert.equal(get(a,b,now).status,"unavailable");
  a.conflict=false;a.games=b.games=3;
  assert.equal(leagueComparison(d)(a,b,now).status,"limited");
  assert.equal(leagueComparison(d)(a,b,now).projected,null);
  assert.equal(matchupSeason("MLB",now),null);
  assert.equal(matchupSeason("NBA",now),2027);
  assert.equal(matchupSeason("NFL",now),2026);
});
test("inclusive thresholds; no prop or missing-line signal",()=>{
  const d=make(),r=leagueComparison(d)(d.teams[0],d.teams[1],now);
  const p=r.projected!;
  p.margin=6.5;
  assert.equal(matchupVerdict(r,{market:"moneyline",side:"away"}).verdict,"against");
  assert.equal(matchupVerdict(r,{market:"spread",side:"home",line:-2.5}).verdict,"supports");
  assert.equal(matchupVerdict(r,{market:"spread",side:"home",line:-3}).verdict,"neutral");
  assert.equal(matchupVerdict(r,{market:"spread",side:"away",line:2.5}).verdict,"against");
  assert.equal(matchupVerdict(r,{market:"total",side:"under",line:p.total+3.5}).verdict,"supports");
  assert.equal(matchupVerdict(r,{market:"total",side:"over",line:p.total+3.5}).verdict,"against");
  assert.equal(matchupVerdict(r,{market:"spread",side:"away"}).verdict,"unavailable");
  assert.equal(matchupVerdict(r,{market:"prop",side:"under",line:1}).verdict,"unavailable");
});
