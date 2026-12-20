import type {Fixture} from "./ml-evidence";
import {club,iso,minute} from "./ml-pricing";
import {NFL_TEAMS,team} from "./club-directory";

type League="nba"|"nfl";
export const qualityLeague=(sport:string):sport is League=>sport==="nba"||sport==="nfl";
const short:Record<string,string>={JAC:"JAX",WSH:"WAS",LAR:"LA"};
const code=(s:string)=>short[s]??s;
export function clubKey(sport:string,name:unknown) {
  if(typeof name!=="string"||!name.trim()||!qualityLeague(sport))return null;
  const key=name.trim();
  // NFL abbreviations are allowed ONLY in structured fields/keyed prop rows.
  const full=sport==="nfl"&&Object.hasOwn(NFL_TEAMS,code(key))?NFL_TEAMS[code(key)]:key;
  return team(sport,full)??null;
}
export const central=(t:number)=>new Date(t).toLocaleDateString("en-CA",{timeZone:"America/Chicago"});
export function identity(g:Fixture) {
  const away=clubKey(g.sport,g.away),home=clubKey(g.sport,g.home),t=Date.parse(g.start);
  if(!away||!home||away===home||!Number.isFinite(t))return null;
  return {away,home,day:central(t),ordered:[g.sport,central(t),away,home].join("|"),
    exposure:[g.sport,central(t),...[away,home].sort()].join("|")};
}
export type Observation={
  game:Fixture; source:"odds"|"split"|"board"|"espn"|"decision"|"lineup"; id?:string|null;
  venue?:string|null; neutral?:boolean|null;
};
export function reconcile(obs:Observation[]) {
  const points=obs.map(o=>({...o,key:identity(o.game),ms:Date.parse(o.game.start)}));
  const times=points.map(o=>o.ms),cutoff=Math.min(...times);
  const result=(issue:string|null)=>({cutoff,issue,starts:Array.from(new Set(times)).sort((a,b)=>a-b).map(iso),
    sources:obs.map(o=>({source:o.source,id:o.id??null,start:o.game.start,venue:o.venue??null,neutral:o.neutral??null}))});
  if(!points.length||!times.every(Number.isFinite))return {cutoff:NaN,issue:"Start unknown",starts:[],sources:[]};
  if(!points[0].key||points.some(p=>p.key?.ordered!==points[0].key!.ordered))
    return result("Team, league or game day mismatch");
  if(Math.max(...times)-cutoff>15*minute)return result("Start times differ by more than 15 minutes");
  if(new Set(points.filter(p=>p.venue).map(p=>club(p.venue!))).size>1||
    new Set(points.filter(p=>p.neutral!=null).map(p=>p.neutral)).size>1)
    return result("Venue mismatch");
  for(const source of ["odds","split","espn","board","lineup"] as const){
    const entries=points.filter(o=>o.source===source);
    if(entries.some(p=>!p.id)||new Set(entries.map(o=>o.id)).size>1)return result("Ambiguous "+source+" event");
  }
  // A stable odds event plus a second identified feed is required for a drift
  // join. A prior decision is evidence of a cutoff, never a second provider.
  if(new Set(times).size>1){
    const ids=points.filter(p=>p.id&&p.source!=="decision");
    if(!ids.some(p=>p.source==="odds")||
      !(new Set(ids.map(p=>p.source)).size>1||new Set(ids.filter(p=>p.source==="odds").map(p=>p.ms)).size>1))
      return result("No verified event for time change");
  }
  return result(null);
}

// Prop labels are in player-team order, not necessarily away/home. Never
// infer venue or team side from a "vs" label. It is enough to reserve risk.
export type Ticket={id:string;sport:string;market:string;side:string;gameTime:string;matchup?:string|null;
  athlete?:string|number|null;event?:string|number|null;line?:number|null;source?:string;homeAway?:string|null};
export function ticketGame(r:Ticket) {
  const [first,second,...rest]=String(r.matchup??"").split(/ @ | vs\.? /);
  const fixed=r.matchup?.includes(" @ ")||r.homeAway==="away"||r.homeAway==="home";
  if(!first||!second||rest.length||!fixed&&!r.athlete)return null;
  const reverse=!r.matchup?.includes(" @ ")&&r.homeAway==="home";
  const game={sport:r.sport.toLowerCase(),start:r.gameTime,away:reverse?second:first,home:reverse?first:second};
  const pair=identity(game);
  return pair?{...pair,fixed,game}:null;
}
export function allocate(rows:Ticket[]) {
  const decisions=new Map<string,{stake:number;reason:string|null}>();
  const groups=new Map<string,Ticket[]>();
  const reject=(r:Ticket,reason:string)=>decisions.set(r.id,{stake:0,reason});
  const keys=new Map<string,string>();
  const duplicate=new Set<string>();
  for(const r of rows){
    const key=ticketGame(r)?.exposure;
    const signature=JSON.stringify([key,r.market,r.side,r.athlete,r.event,r.line]);
    if(keys.has(r.id)&&keys.get(r.id)!==signature)duplicate.add(r.id);
    keys.set(r.id,signature);
    if(!key||!r.id){reject(r,"Unverified matchup");continue;}
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push(r);
  }
  for(const members of Array.from(groups.values())){
    const starts=members.map(r=>Date.parse(r.gameTime));
    const venues=new Set(members.map(ticketGame).filter(p=>p?.fixed).map(p=>p!.ordered));
    const ids=(kind:"prop"|"team")=>new Set(members.filter(r=>r.event&&
      (kind==="prop"?r.athlete:!r.athlete&&r.source!=="NFL Pick of the Week")).map(r=>r.event));
    const ambiguous=members.some(r=>duplicate.has(r.id))||Math.max(...starts)-Math.min(...starts)>15*minute||
      venues.size>1||ids("prop").size>1||ids("team").size>1;
    const positions=new Map<string,Set<string>>();
    const unique=new Map<string,Ticket>();
    for(const r of members){
      const key=r.athlete?club(String(r.athlete))+"|"+r.market:r.market==="total"?"total":"team";
      const side=String(r.side??"").toLowerCase();
      if(!(key==="team"?["home","away"]:["over","under"]).includes(side)){reject(r,"Unknown market side");continue;}
      if(!positions.has(key))positions.set(key,new Set());
      positions.get(key)!.add(side);
      const idea=[key,r.market,side].join("|");
      if(unique.has(idea))reject(r,"Already represented by the first ticket");
      else unique.set(idea,r);
    }
    const conflict=Array.from(positions.values()).some(set=>set.size>1);
    for(const r of Array.from(unique.values())){
      if(ambiguous||conflict)reject(r,ambiguous?"Ambiguous game identity":"Opposing sides in this game");
      else decisions.set(r.id,{stake:1/unique.size,reason:null});
    }
  }
  return decisions;
}
