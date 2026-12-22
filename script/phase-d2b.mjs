// Offline study. Never writes picks or requests prices.
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import {parseSavantCsv} from "../server/savant-statcast.ts";
import {decimal} from "../shared/ticket-guidance.ts";
import {history,prices,signals,grade,stats} from "./phase-d2-nhl.mjs";

export const release="8e703cc56bcd7fdc2c31c1110e625bbec69d2482";
const published="2026-12-21T10:05:37Z";
const digest="86f5e0a2a8927cab826273c7d4e404cdbab5f14ec79bdba912442ab5528057a8";
const sha=x=>createHash("sha256").update(x).digest("hex");
const day=x=>typeof x==="string" && /^2026-\d\d-\d\d$/.test(x) &&
  Number.isFinite(Date.parse(x)) && new Date(x).toISOString().startsWith(x);
const utc=x=>typeof x==="string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(x) &&
  Number.isFinite(Date.parse(x)) && new Date(x).toISOString()===x.replace("Z",".000Z");
const id=x=>Number.isInteger(x)&&x>=1000000&&x<=9999999;
const sides=["home","away"];

export function forms(rows){
  const players=new Map(),keys=new Set();
  for(const r of rows){
    if(r.game_type!=="2"||r.season!=="20262027") continue;
    const player=Number(r.player_id),key=r.game_id+"/"+player;
    if(!/^202602\d{4}$/.test(r.game_id)||!day(r.date)||!id(player)||keys.has(key))
      throw Error("Invalid or duplicate appearance "+key);
    keys.add(key);
    if(!players.has(player)) players.set(player,[]);
    players.get(player).push(r);
  }
  for(const group of players.values()) group.sort((a,b)=>a.date.localeCompare(b.date));
  return (player,date,team,name)=>{
    const prior=(players.get(player)??[]).filter(r=>r.date<date).slice(-10);
    if(prior.length<5 || new Set(prior.map(r=>r.date)).size!==prior.length ||
       prior.at(-1).team!==team || (name!==undefined && prior.at(-1).name!==name)) return null;
    let shots=0,total=0;
    for(const r of prior){
      if(!/^\d+$/.test(r.unblocked_shots_faced)||!/^-?\d+(\.\d{1,3})?$/.test(r.gsax)) return null;
      shots+=Number(r.unblocked_shots_faced); total+=Math.round(Number(r.gsax)*1000);
    }
    return shots>=150?{n:prior.length,shots,total:total/1000,rate:total/(10*shots),through:prior.at(-1).date}:null;
  };
}

// Human-reviewed source ledger. URLs and timestamps are checks, not proof of article content.
export function inspect(e,form){
  const q=e.quote,pass=reason=>({action:"PASS",reason});
  if(!q||!day(e.date)||!Number.isInteger(e.id)||!/^202602\d{4}$/.test(e.id)||
     e.record!=="D2B-"+e.id||e.schedule!=="https://api-web.nhle.com/v1/gamecenter/"+e.id+"/boxscore"||
     e.release!==release||![e.observed,e.stored,q.received,e.decision,e.start].every(utc)||
     !(published<=e.observed && e.observed<=e.stored && e.stored<=q.received &&
       q.received<=e.decision && e.decision<e.start && Date.parse(e.decision)-Date.parse(q.received)<=300000)||
     new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York"}).format(new Date(e.start))!==e.date)
    return pass("timing or identity");
  if(sides.some(s=>!id(e[s]?.player)||typeof e[s].name!=="string"||!e[s].name.trim()||e[s].status!=="confirmed"||
       !/^https:\/\/www\.nhl\.com\/(?:[a-z]+\/)?news\/[\w-]+$/.test(e[s].source)||
       e[s].team!==q[s])||e.home.player===e.away.player||q.home===q.away)
    return pass("confirmation");
  if(q.state!=="pre"||q.start!==e.start||q.book!=="DraftKings"||!/^\d+$/.test(q.event)||
     q.source!=="https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard?dates="+e.date.replaceAll("-","")||
     q.awayLine!==-q.homeLine||![q.homeOdds,q.awayOdds,q.homeLine].every(Number.isFinite))
    return pass("quote");
  const market=prices({spread_close_home:q.homeLine,spread_close_price_home:q.homeOdds,spread_close_price_away:q.awayOdds});
  if(!market?.side) return pass("market");
  const side=market.side,other=side==="home"?"away":"home";
  const metrics=Object.fromEntries(sides.map(s=>[s,form(e[s].player,e.date,e[s].team,e[s].name)]));
  const p=1/decimal(market[side]);
  const yesterday=new Date(Date.parse(e.date)-86400000).toISOString().slice(0,10);
  const reason=p>.70?"price":!Array.isArray(e.rested)||!e.rested.includes(q[side])||
    e.restSource!=="https://api-web.nhle.com/v1/score/"+yesterday?"rest":
    !metrics.home||!metrics.away?"sample":metrics[side].rate<=metrics[other].rate?"gap":null;
  return {action:reason?"PASS":"PAPER",reason,market,metrics,p};
}

export function settle(e,result,form){
  const pick=inspect(e,form);
  if(pick.action!=="PAPER"||e.action!==pick.action||e.reason!==pick.reason||
     result?.id!==e.id||result.date!==e.date||result.state!=="OFF"||
     sides.some(s=>result[s]!==e[s].team||!Number.isInteger(result[s+"_score"])||result[s+"_score"]<0)||
     result.home_score===result.away_score) return null;
  return {...grade(result,pick.market,pick.market.side),changed:sides.every(s=>id(result[s+"Starter"]))?
    sides.some(s=>result[s+"Starter"]!==e[s].player):null};
}

export function projected(lines,starts,form){
  const index=history(starts),pool=[],audit={},counts=new Map();
  const key=r=>[r.date,r.home,r.away].join("/");
  for(const r of lines) counts.set(key(r),(counts.get(key(r))??0)+1);
  const skip=k=>{audit[k]=(audit[k]??0)+1;};
  for(const r of lines){
    if(counts.get(key(r))!==1||!index.games.has(key(r))){skip("unmatchedOrDuplicate");continue;}
    if(![r.home_score,r.away_score].every(x=>/^\d+$/.test(x))||+r.home_score===+r.away_score){skip("score");continue;}
    const m=prices(r);
    if(!m?.side){skip("market");continue;}
    const s=m.side,t=s==="home"?"away":"home",p=1/decimal(m[s]);
    const us=index.features(r[s],r.date),them=index.features(r[t],r.date);
    if(!us.rest||p>.70){skip("restOrPrice");continue;}
    if(!us.id||!them.id){skip("rotation");continue;}
    const a=form(us.id,r.date,r[s]),b=form(them.id,r.date,r[t]);
    if(!a||!b){skip("sample");continue;}
    pool.push({...grade(r,m,s),gsax:a.rate>b.rate,d2:signals(us,them,p)[8]});
  }
  const common=pool.filter(x=>x.d2!=null);
  return {input:lines.length,audit,eligible:stats(pool),positive:stats(pool.filter(x=>x.gsax)),
    common:stats(common),rule9:stats(common.filter(x=>x.d2)),pairedGsax:stats(common.filter(x=>x.gsax)),
    both:stats(common.filter(x=>x.d2&&x.gsax)),only9:stats(common.filter(x=>x.d2&&!x.gsax)),
    onlyGsax:stats(common.filter(x=>!x.d2&&x.gsax))};
}

function run(csv,goalies,gsax,ledger){
  const [lines,starts,data,events]=[csv,goalies,gsax,ledger].map(f=>readFileSync(f,"utf8"));
  if(sha(data)!==digest) throw Error("Unpinned GSAx release");
  const rows=parseSavantCsv(data),form=forms(rows),seen=new Set();
  const confirmed=JSON.parse(events).map(e=>{
    if(seen.has(e.id)) throw Error("Duplicate decision");
    seen.add(e.id);
    const decision=inspect(e,form);
    if(e.action!==decision.action||e.reason!==decision.reason) throw Error("Ledger mismatch "+e.id);
    return {record:e.record,...decision};
  });
  const nhl=JSON.parse(starts);
  const matches=new Set(rows.map(r=>[r.game_id,r.date,r.player_id,r.team,r.opponent,r.home].join("/")));
  const joined=nhl.filter(r=>matches.has([r.gameId,r.gameDate,r.playerId,r.teamAbbrev,r.opponentTeamAbbrev,r.homeRoad==="H"].join("/"))).length;
  if(joined!==nhl.length) throw Error("Review NHL appearance coverage "+joined+"/"+nhl.length);
  const games=parseSavantCsv(lines).filter(r=>r.sport==="nhl"&&r.season==="2026"&&r.season_type==="reg");
  console.log(JSON.stringify({hashes:[lines,starts,data,events].map(sha),joined,confirmed,
    retrospectiveOnly:projected(games,nhl,form)},null,2));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) run(...process.argv.slice(2));
