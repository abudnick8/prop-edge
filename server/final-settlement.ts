import {clubKey} from "./pick-identity";
// Read-only final results. Share requests across workers; never infer Final from elapsed time.
const paths: Record<string,string> = { NFL:"football/nfl", NBA:"basketball/nba", NHL:"hockey/nhl", MLB:"baseball/mlb" };
const cache = new Map<string,{until:number, data:Promise<any>}>();
async function json(url:string) {
  const now=Date.now();
  for(const [k,v] of Array.from(cache.entries())) if(v.until<=now) cache.delete(k);
  if(!cache.has(url)) cache.set(url,{until:now+45_000,data:fetch(url,{signal:AbortSignal.timeout(8000)}).then(r=>r.ok?r.json():null).catch(()=>null)});
  return cache.get(url)!.data;
}
const clean=(s:any)=>String(s??"").toLowerCase().replace(/[^a-z0-9]/g,"");
const number=(s:any)=> (typeof s==="number" || (typeof s==="string" && s.trim()!=="")) && Number.isFinite(Number(s)) ? Number(s) : null;
const named=(c:any,n:string)=>[c.team?.displayName,c.team?.shortDisplayName,c.team?.abbreviation,c.team?.name,
  c.team?.displayName?.replace(/^Los Angeles /,"LA "),c.team?.displayName?.replace(/^LA /,"Los Angeles ")].some(s=>s && clean(s)===clean(n));
export function matchFinal(events:any[],kick:string,first:string,second:string,ordered=true,strictTime=false) {
  if(!first || !second) return null;
  const matches=events.map(e=>{
    const c=e.competitions?.[0], a=c?.competitors?.find((x:any)=>x.homeAway==="away"), h=c?.competitors?.find((x:any)=>x.homeAway==="home");
    if(!a || !h || !(named(a,first)&&named(h,second) || !ordered&&named(a,second)&&named(h,first))) return null;
    return {e,c,a,h};
  }).filter((x): x is NonNullable<typeof x> => x !== null);
  const exact=matches.filter(x=>Math.abs(Date.parse(x.e.date)-Date.parse(kick))<=15*60_000);
  const x=exact.length===1?exact[0]:!strictTime&&matches.length===1?matches[0]:null;
  const st=x?.c.status?.type??x?.e.status?.type;
  if(!x || st?.completed!==true || st?.state!=="post" || !/^STATUS_FINAL(?:_|$)/.test(st?.name??"")) return null;
  const away=number(x.a.score),home=number(x.h.score);
  return away==null || home==null ? null : {away,home,id:String(x.e.id)};
}
// ESPN's public web feed is also used by End Zone on Railway.
const espn="https://site.web.api.espn.com/apis/site/v2/sports/";
// Explicit ESPN-only boundary for studies that must not use fallback feeds.
export function espnScoreboard(sport:string,day:string){
  return json(espn+paths[sport]+"/scoreboard?dates="+day.replaceAll("-","")+"&limit=100");
}
export function anFinalEvents(games:any[], day:string) {
  return games.filter(g=>g.id!=null && Number.isFinite(Date.parse(g.start_time)) &&
    new Date(g.start_time).toLocaleDateString("en-CA",{timeZone:"America/New_York"}).replaceAll("-","")===day).map(g=>{
    const completed=["complete","closed","final"].includes(String(g.status).toLowerCase());
    const competitors=["away","home"].map(side=>{
      const t=g.teams?.find((x:any)=>x.id===g[side+"_team_id"]);
      return {homeAway:side,score:g.boxscore?.["total_"+side+"_points"],team:{displayName:t?.full_name,abbreviation:t?.abbr}};
    });
    return {id:"an-"+g.id,date:g.start_time,competitions:[{competitors,status:{type:{completed,state:completed?"post":"in",name:completed?"STATUS_FINAL":"unsettled"}}}]};
  });
}
export async function finalGame(sport:string,kick:string,first:string,second:string,ordered=true,teamFallback=true,strictTime=false) {
  const d=new Date(kick); if(!paths[sport] || !Number.isFinite(+d) || +d>Date.now()) return null;
  const day=d.toLocaleDateString("en-CA",{timeZone:"America/New_York"}).replaceAll("-","");
  const data=await espnScoreboard(sport,day);
  if(data?.events?.length) return matchFinal(data.events,kick,first,second,ordered,strictTime);
  if(!teamFallback) return null;
  const board=await json("https://api.actionnetwork.com/web/v2/scoreboard/"+sport.toLowerCase()+"?bookIds=15&date="+day+"&periods=event");
  return matchFinal(anFinalEvents(board?.games??[],day),kick,first,second,ordered,strictTime);
}
export function settleSide(e:any,away:number,home:number) {
  const g=e.grade, [a,h]=String(e.matchup??"").split(" @ ");
  const text=String(e.pick??"").replaceAll("−","-");
  const side=g.side??(text===a+" ML"?"away":text===h+" ML"?"home":null);
  const extracted=g.market==="total"?text.match(/^(?:over|under)\s+(\d+(?:\.\d+)?)$/i)?.[1]:text.match(/\s([+-]\d+(?:\.\d+)?)(?:\s|$)/)?.[1];
  const line=number(g.line??extracted);
  let delta:number;
  if(g.market==="total" && (side==="over" || side==="under") && line!=null) delta=(away+home-line)*(side==="over"?1:-1);
  else if((side==="away" || side==="home") && (g.market==="ml" || g.market==="spread"&&line!=null)) delta=(side==="away"?away-home:home-away)+(g.market==="ml"?0:line!);
  else return null;
  return delta===0?"push":delta>0?"won":"lost";
}
const person=(s:any)=>clean(String(s??"").replace(/\s+(?:Jr\.?|Sr\.?|II|III|IV)$/i,""));
export function propActual(box:any,p:any) {
  const sides=box?.boxscore?.players??[];
  const id=p.verifiedId&&clubKey("nfl",p.team);
  const verified=id?sides.filter((t:any)=>clubKey("nfl",t.team?.abbreviation??t.team?.displayName)===id):[];
  // The existing public grader remains name-based. The private study
  // requires an exact athlete ID on a single matching ESPN team.
  const team=p.verifiedId?(verified.length===1?verified[0]:null):sides.find((t:any)=>named(t,p.team));
  const map:Record<string,[string,string]>={"Receptions O/U":["receiving","REC"],"Rec Yds O/U":["receiving","YDS"],"Rush Yds O/U":["rushing","YDS"],"Pass Yds O/U":["passing","YDS"]};
  const spec=map[p.market], td=p.market==="Anytime TD";
  if(!team || !spec&&!td) return null;
  let actual:number|null=null;
  for(const cat of team.statistics??[]){
    if(td?!["rushing","receiving","kickReturns","puntReturns"].includes(cat.name):cat.name!==spec[0]) continue;
    const idx=cat.labels?.indexOf(td?"TD":spec[1])??-1;
    const rows=(cat.athletes??[]).filter((r:any)=>person(r.athlete?.displayName)===person(p.playerName));
    if(!rows.length) continue;
    if(rows.length!==1 || idx<0) return null;
    if(p.verifiedId&&String(rows[0].athlete?.id)!==p.verifiedId)return null;
    const v=number(rows[0].stats?.[idx]); if(v==null) return null;
    actual=(actual??0)+v;
  }
  return actual;
}
export async function finalProp(p:any) {
  const g=await finalGame("NFL",p.gameTime,p.team,p.opponent,false,false);
  if(!g) return null;
  return propActual(await json(espn+"football/nfl/summary?event="+g.id),p);
}
// Old weekly slots could both hold the same play. Keep both underlying records,
// but display/count one play (prefer a non-dropped row, then the earliest).
export function uniqueWeeklyRows(rows:any[]) {
  const out:any[]=[], weekly=new Map<string,any>();
  for(const e of rows) {
    if(e.grade?.kind!=="pow") {out.push(e);continue;}
    const key=JSON.stringify([e.date,e.matchup,e.grade.market,e.pick,e.grade.line??null]);
    const prev=weekly.get(key);
    if(!prev || (!!prev.dropped && !e.dropped) || (!!prev.dropped===!!e.dropped && e.loggedAt<prev.loggedAt)) weekly.set(key,e);
  }
  return out.concat(Array.from(weekly.values()));
}
