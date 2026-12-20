import { club, iso, minute, type Fixture } from "./ml-evidence";
import { etDay } from "./odds-snapshots";
import { fresh, type Inputs, type Reports } from "./ml-model";
import {hockeyInputs,hockeyFinal} from "./ml-hockey";
import {clubKey,central} from "./pick-identity";

export async function gradeHockey(g:Fixture,id:number){
  return hockeyFinal(await load("https://api-web.nhle.com/v1/score/"+etDay(Date.parse(g.start)),1),g,id);
}

type Roster=()=>Promise<{at:number;players:Record<string,any>}>;
type Load=(url:string,minutes:number)=>Promise<any>;
const cache=new Map<string,{expires:number;result:Promise<any>}>();
let running=0;
const queue:Array<()=>void>=[];
async function request(url:string){
  if(running>=5)await new Promise<void>(go=>queue.push(go));else running++;
  try{
    const r=await fetch(url,{signal:AbortSignal.timeout(6500)});
    if(!r.ok)throw Error("Player or team feed delayed");
    return await r.json();
  }finally{const next=queue.shift();if(next)next();else running--;}
}
export const load:Load=async(url,ttl)=>{
  const now=Date.now();
  for(const [key,item] of Array.from(cache))if(item.expires<=now)cache.delete(key);
  if(!cache.has(url))cache.set(url,{expires:now+ttl*minute,result:request(url).catch(()=>{cache.delete(url);return null;})});
  return cache.get(url)!.result;
};
const day=(ms:number)=>Date.parse(etDay(ms))/86400000;
export function form(schedule:any,g:Fixture,name:string){
  const start=Date.parse(g.start),cap=g.sport==="nba"?5:14;
  if(!schedule?.team?.displayName||!clubMatch(g.sport,schedule.team.displayName,name))return null;
  const events:any[]=schedule.events??[];
  const games=events.flatMap(e=>{
    const c=e.competitions?.[0],d=day(Date.parse(e.date));
    if(![2,3].includes(Number(e.seasonType?.type))||!(d<day(start))||!c?.status?.type?.completed||
      !/^STATUS_FINAL/.test(c.status.type.name))return [];
    const team=c.competitors?.find((t:any)=>clubMatch(g.sport,t.team.displayName,name));
    const opp=c.competitors?.find((t:any)=>t!==team);
    const x=team?.score?.value,y=opp?.score?.value;
    return Number.isFinite(x)&&Number.isFinite(y)?[{id:String(e.id),d,margin:x-y}]:[];
  }).sort((a,b)=>b.d-a.d).slice(0,10);
  if(!games.length||new Set(games.map(x=>x.id)).size!==games.length)return null;
  return {margin:games.reduce((s,g)=>s+g.margin,0)/Math.max(5,games.length),rest:Math.min(cap,day(start)-games[0].d),ids:games.map(g=>g.id)};
}
export function recentMinutes(log:any,games:string[]){
  const index=log?.labels?.indexOf("MIN")??-1;
  if(index<0||!log?.seasonTypes?.length||games.length!==10)return null;
  const entries=new Map<string,number>();
  for(const s of log.seasonTypes)for(const c of s.categories??[])for(const e of c.events??[]){
    if(!games.includes(String(e.eventId)))continue;
    const value=e.stats?.[index];
    if(value==null||value===""||!(Number(value)>=0&&Number(value)<80))return null;
    entries.set(String(e.eventId),Number(value));
  }
  // No matched game cannot establish that the player played zero minutes.
  if(!entries.size)return null;
  return Array.from(entries.values()).reduce((a,b)=>a+b,0)/10;
}
const person=(s:string)=>s.toLowerCase().replace(/[^a-z]/g,"");
function clubMatch(sport:string,a:string,b:string){
  if(!a||!b)return false;
  const id=clubKey(sport,a);
  return id?id===clubKey(sport,b):club(a)===club(b);
}
export function newsLoader(roster:Roster,read:Load=load){
  return async(g:Fixture):Promise<Inputs>=>{
    if(g.sport==="nhl")return hockeyInputs(g,read);
    const nba=g.sport==="nba",league=nba?"basketball/nba":"football/nfl";
    const root="https://site.web.api.espn.com/apis/site/v2/sports/"+league;
    const espn=async(path:string,ttl:number)=>await read(root+path,ttl)??await read(root.replace("site.web.","site.")+path,ttl);
    const [clubs,injuries,sleeper]=await Promise.all([espn("/teams",720),espn("/injuries",3),nba?null:roster()]);
    const now=Date.now();
    async function team(name:string){
      const exact=clubs?.sports?.[0]?.leagues?.[0]?.teams?.filter((t:any)=>clubMatch(g.sport,t.team.displayName,name));
      if(exact?.length!==1)return null;
      const {id,abbreviation}=exact[0].team;
      const schedule=await espn("/teams/"+id+"/schedule",10);
      const stats=form(schedule,g,name);
      const matchup=schedule?.events?.filter((e:any)=>Number.isFinite(Date.parse(e.date))&&central(Date.parse(e.date))===central(Date.parse(g.start))&&
        ["away","home"].every(k=>e.competitions?.[0]?.competitors?.some((x:any)=>x.homeAway===k&&clubMatch(g.sport,x.team.displayName,g[k as "home"|"away"]))));
      const fixture=matchup?.length===1?matchup[0]:null,c=fixture?.competitions?.[0];
      const official=fixture?.id&&c?.status?.type?.state==="pre"&&Math.abs(Date.parse(fixture.date)-Date.parse(g.start))<=15*minute&&Date.parse(fixture.date)>now?
        {id:String(fixture.id),start:iso(Date.parse(fixture.date)),venue:c.venue?.fullName??null,neutral:c.neutralSite??null}:undefined;
      let stop:string|null=official?null:"Schedule or start time not verified";
      const items=injuries?.injuries?.filter((r:any)=>clubMatch(g.sport,r.displayName,name));
      const entries:any[]=items?.length===1?items[0].injuries??[]:[];
      if(!entries.length||entries.some(x=>!x.athlete?.displayName||!x.status||!(Date.parse(x.date)<=now)))return {stats,report:null,stop,official};
      const at=iso(Math.max(...entries.map(x=>Date.parse(x.date))));
      const players=await Promise.all(entries.map(async x=>{
        const name=x.athlete.displayName,status=String(x.status),date=x.date;
        const player=x.athlete.id??x.athlete.links?.[0]?.href?.match(/\/id\/(\d+)/)?.[1];
        let minutes:number|null=null;
        if(nba && !/^(out|questionable|doubtful|probable|active|available|day-to-day)$/i.test(status))stop="Unknown player designation";
        if(nba&&stats&&player&&/^(out|questionable|doubtful|day-to-day)$/i.test(status)){
          const year=+g.start.slice(0,4)+(+g.start.slice(5,7)>=9?1:0);
          const log=await read("https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/"+player+"/gamelog?season="+year,360);
          minutes=recentMinutes(log,stats.ids);
        }
        if(nba&&/^(questionable|doubtful|day-to-day)$/i.test(status)&&!fresh(date,now,1440))stop="Stale player status";
        return {name,status,date,minutes};
      }));
      const total=(pattern:RegExp)=>{
        const selected=players.filter(p=>pattern.test(p.status));
        return !nba||selected.some(p=>p.minutes==null)?null:selected.reduce((s,p)=>s+p.minutes!,0);
      };
      if(!nba){
        const starters=Object.values(sleeper?.players??{}).filter(p=>clubMatch("nfl",p.team,abbreviation)&&p.position==="QB"&&p.depth_chart_order===1);
        const qb=starters[0];
        if(starters.length!==1||!sleeper?.at||!fresh(iso(sleeper.at),now,360))stop="Starting QB not verified by Sleeper";
        else {
          const espn=players.find(p=>person(p.name)===person(qb.full_name));
          if(qb.injury_status||qb.status!=="Active"||(espn&&!/^(active|available)$/i.test(espn.status)))stop="Starting QB unavailable or unresolved";
        }
      }
      const report:Reports={at,out:total(/^out$/i),uncertain:total(/^(questionable|doubtful|day-to-day)$/i),players};
      return {stats,report,stop,official};
    }
    const [h,a]=await Promise.all([team(g.home),team(g.away)]);
    const diff=(k:"margin"|"rest")=>h?.stats&&a?.stats?h.stats[k]-a.stats[k]:null;
    const official=h?.official&&a?.official&&JSON.stringify(h.official)===JSON.stringify(a.official)?h.official:undefined;
    return {margin:diff("margin"),rest:diff("rest"),home:h?.report??null,away:a?.report??null,checked:iso(Date.now()),official,
      sleeperAt:sleeper?.at?iso(sleeper.at):null,stop:h?.stop??a?.stop??(!h||!a?"Team identity unavailable":!official?"Schedules do not agree":null)};
  };
}
