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
export function matchFinal(events:any[],kick:string,first:string,second:string,ordered=true) {
  if(!first || !second) return null;
  const matches=events.map(e=>{
    const c=e.competitions?.[0], a=c?.competitors?.find((x:any)=>x.homeAway==="away"), h=c?.competitors?.find((x:any)=>x.homeAway==="home");
    if(!a || !h || !(named(a,first)&&named(h,second) || !ordered&&named(a,second)&&named(h,first))) return null;
    return {e,c,a,h};
  }).filter((x): x is NonNullable<typeof x> => x !== null);
  const exact=matches.filter(x=>Math.abs(Date.parse(x.e.date)-Date.parse(kick))<=15*60_000);
  const x=exact.length===1?exact[0]:matches.length===1?matches[0]:null;
  const st=x?.c.status?.type??x?.e.status?.type;
  if(!x || st?.completed!==true || st?.state!=="post" || !/^STATUS_FINAL(?:_|$)/.test(st?.name??"")) return null;
  const away=number(x.a.score),home=number(x.h.score);
  return away==null || home==null ? null : {away,home,id:String(x.e.id)};
}
export async function finalGame(sport:string,kick:string,first:string,second:string,ordered=true) {
  const d=new Date(kick); if(!paths[sport] || !Number.isFinite(+d) || +d>Date.now()) return null;
  const day=d.toLocaleDateString("en-CA",{timeZone:"America/New_York"}).replaceAll("-","");
  const data=await json("https://site.api.espn.com/apis/site/v2/sports/"+paths[sport]+"/scoreboard?limit=100&dates="+day);
  return matchFinal(data?.events??[],kick,first,second,ordered);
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
  const team=(box?.boxscore?.players??[]).find((t:any)=>named(t,p.team));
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
    const v=number(rows[0].stats?.[idx]); if(v==null) return null;
    actual=(actual??0)+v;
  }
  return actual;
}
export async function finalProp(p:any) {
  const g=await finalGame("NFL",p.gameTime,p.team,p.opponent,false);
  if(!g) return null;
  return propActual(await json("https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event="+g.id),p);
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
