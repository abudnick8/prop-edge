import { club, iso, minute } from "./ml-evidence";
import { parseSavantCsv } from "./savant-statcast";
import { baseballForm, type Final } from "./mlb-trial-form";

const api="https://statsapi.mlb.com/api/v1";
const cache=new Map<string,{until:number;data:Promise<any>}>();
const queue:Array<()=>void>=[];
let running=0;
export type Read=(url:string,ttl:number,csv?:boolean)=>Promise<any>;
async function request(url:string,csv:boolean){
  if(running>=5)await new Promise<void>(go=>queue.push(go));else running++;
  try{
    const response=await fetch(url,{signal:AbortSignal.timeout(8000),redirect:"error"});
    if(!response.ok)return null;
    return csv?parseSavantCsv(await response.text()):await response.json();
  }catch{return null;}
  finally{const next=queue.shift();if(next)next();else running--;}
}
export const cached:Read=(url,ttl,csv=false)=>{
  const now=Date.now();
  for(const [k,v] of Array.from(cache))if(v.until<=now)cache.delete(k);
  // Cache failures only for this pass. Concurrent games share the same slate.
  if(!cache.has(url)){
    const item={until:now+ttl*minute,data:request(url,csv)};
    cache.set(url,item);
    void item.data.then(x=>{if(x==null)item.until=now+minute;});
  }
  return cache.get(url)!.data;
};
export const scheduleUrl=(day:string)=>api+"/schedule?sportId=1&date="+day+"&hydrate=probablePitcher,lineups,linescore";
export const feedUrl=(id:number)=>"https://statsapi.mlb.com/api/v1.1/game/"+id+
  "/feed/live?fields=gamePk,gameData,datetime,originalDate,dateTime,officialDate,game,type,season,gameNumber,status,abstractGameState,detailedState,probablePitchers,teams,home,away,id,fullName,score,weather,condition,temp,wind,venue,name,liveData,boxscore,battingOrder,pitchers,linescore,currentInning,innings,num,runs,plays,allPlays,about,playEvents,isPitch,startTime";
const shift=(day:string,n:number)=>iso(Date.parse(day)+86400000*n).slice(0,10);
const positive=(id:any)=>Number.isSafeInteger(id)&&id>0;
const sides=["away","home"] as const;
type Side=typeof sides[number];
export function gamePlayers(g:any){
  const starters=sides.map(side=>g.teams?.[side]?.probablePitcher?.id??null);
  const lineups=sides.map(side=>{
    const list=g.lineups?.[side+"Players"];
    return Array.isArray(list)?list.map((p:any)=>p?.id):[];
  });
  return {starters,lineups};
}
export function matchesFeed(g:any,d:any){
  const gd=d?.gameData;
  return d?.gamePk===g.gamePk && gd?.game?.gameNumber===g.gameNumber && gd.game.type==="R" &&
    gd.datetime?.officialDate===g.officialDate && Date.parse(gd.datetime?.dateTime)===Date.parse(g.gameDate) &&
    sides.every(side=>gd.teams?.[side]?.id===g.teams[side].team.id);
}
function priorFinal(g:any){
  return g?.gameType==="R"&&g.status?.detailedState==="Final"&&!g.resumeDate&&!g.resumedFrom&&
    positive(g.gamePk)&&[g.teams?.home,g.teams?.away].every(t=>t?.team?.name&&Number.isInteger(t.score)&&t.score>=0);
}
async function relief(rows:any[],id:number,day:string,read:Read){
  const recent=rows.filter(r=>r.officialDate>=shift(day,-3)&&r.officialDate<day&&
    sides.some(s=>r.teams?.[s]?.team?.id===id)&&!["Postponed","Cancelled"].includes(r.status?.detailedState));
  if(!recent.every(priorFinal)||new Set(recent.map(r=>r.gamePk)).size!==recent.length)return null;
  const counts=await Promise.all(recent.map(async r=>{
    const side=sides.find(s=>r.teams[s].team.id===id)!;
    const b=(await read(api+"/game/"+r.gamePk+"/boxscore",360))?.teams?.[side];
    if(b?.team?.id!==id||!Array.isArray(b.pitchers)||!b.pitchers.length||new Set(b.pitchers).size!==b.pitchers.length)return null;
    let total=0;
    for(const pitcher of b.pitchers.slice(1)){
      const p=b.players?.["ID"+pitcher]?.stats?.pitching;
      const n=p?.numberOfPitches??p?.pitchesThrown;
      if(!Number.isInteger(n)||n<0)return null;
      total+=n;
    }
    return total;
  }));
  if(counts.some(x=>x==null))return null;
  return {pitches:(counts as number[]).reduce((a,b)=>a+b,0),games:recent.map(r=>r.gamePk)};
}
function expected(rows:any[],id:number,year:number){
  const found=rows.filter(r=>Number(r.player_id)===id&&Number(r.year)===year);
  const v=Number(found[0]?.xwoba);
  return found.length===1&&Number(found[0].pa)>=50&&v>0&&v<1?v:null;
}
const normalized=(s:string)=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z]/g,"");
export async function baseballInputs(g:any,now:number,read:Read=cached){
  const day=g.officialDate as string,year=Number(day.slice(0,4)),prior=year-1;
  const {starters,lineups}=gamePlayers(g);
  const initial={starters,lineups,venue:g.venue?.name??null,checked:iso(now)};
  const stop=(reason:string)=>({...initial,reason,form:null,teams:null,weather:null,availability:null,statcastYear:prior});
  if(!starters.every(positive)||new Set(starters).size!==2)return stop("Starting pitchers unconfirmed");
  const players=lineups.flat();
  if(lineups.some(l=>l.length!==9)||!players.every(positive)||new Set(players).size!==18)return stop("Both batting orders required");
  const ids=Array.from(new Set([...starters,...players]));
  const savant=(type:string)=>read("https://baseballsavant.mlb.com/leaderboard/custom?year="+prior+
    "&type="+type+"&filter=&min=1&selections=pa,xwoba&csv=true",720,true);
  const [history,people,injuries,pitching,batting,feed]=await Promise.all([
    read(api+"/schedule?sportId=1&gameType=R&startDate="+year+"-03-01&endDate="+shift(day,-1)+
      "&fields=dates,games,gamePk,officialDate,gameType,doubleHeader,teams,home,away,score,team,name,id,status,detailedState,resumedFrom,resumeDate",30),
    read(api+"/people?personIds="+ids.join(",")+"&fields=people,id,fullName,pitchHand,batSide,code",360),
    read("https://site.api.espn.com/apis/site/v2/sports/baseball/mlb/injuries",3),savant("pitcher"),savant("batter"),
    read(feedUrl(g.gamePk),.5)
  ]);
  if(!matchesFeed(g,feed)||feed.gameData.status?.abstractGameState!=="Preview"||
      !sides.every((s,i)=>feed.gameData.probablePitchers?.[s]?.id===starters[i]&&
        JSON.stringify(feed.liveData?.boxscore?.teams?.[s]?.battingOrder)===JSON.stringify(lineups[i])))
    return stop("Official starters or lineups changed. Recheck required");
  if(!Array.isArray(history?.dates))return stop("Earlier MLB results unavailable");
  const priorGames=history.dates.flatMap((d:any)=>Array.isArray(d.games)?d.games:[])
    .filter((r:any)=>r?.officialDate<day&&r.officialDate>=year+"-03-01");
  const finals:Final[]=priorGames.filter((r:any)=>priorFinal(r)&&r.doubleHeader==="N").map((r:any)=>({
    day:r.officialDate,id:r.gamePk,home:r.teams.home.team.name,away:r.teams.away.team.name,h:r.teams.home.score,a:r.teams.away.score
  }));
  const form=baseballForm(finals,day,g.teams.home.team.name,g.teams.away.team.name);
  if(!form)return stop("Need 10 earlier regular-season games per team");
  if(!Array.isArray(people?.people)||!ids.every(id=>people.people.filter((p:any)=>p.id===id&&p.fullName).length===1))
    return stop("Player identity missing");
  if(!Array.isArray(injuries?.injuries)||!(Date.parse(injuries.timestamp)<=now&&now-Date.parse(injuries.timestamp)<=30*minute))
    return stop("ESPN availability unavailable or stale");
  if(!Array.isArray(pitching)||!Array.isArray(batting))return stop("Prior-season Statcast unavailable");
  const person=(id:number)=>people.people.find((p:any)=>p.id===id);
  const teams=await Promise.all(sides.map(async (s:Side,i)=>{
    const team=g.teams[s].team,starter=person(starters[i]),opposing=person(starters[1-i]).pitchHand?.code;
    const reports=injuries.injuries.filter((x:any)=>x?.displayName&&club(x.displayName)===club(team.name));
    const report=reports.length===1?reports[0].injuries:null;
    if(!Array.isArray(report)||!["L","R"].includes(opposing))return null;
    const active=[...lineups[i],starters[i]].map((id:number)=>normalized(person(id).fullName));
    const flagged=report.filter(x=>x?.athlete?.displayName&&active.includes(normalized(x.athlete.displayName))&&
      !["Active","Available","Healthy"].includes(x.status)).map(x=>x.athlete.displayName);
    const bats=lineups[i].map((id:number)=>person(id).batSide?.code);
    if(!bats.every((b:string)=>["L","R","S"].includes(b)))return null;
    const lineupX=lineups[i].map((id:number)=>expected(batting,id,prior)).filter((v:number|null)=>v!=null);
    const bullpen=await relief(priorGames,team.id,day,read);
    return {starter:starter.fullName,hand:starter.pitchHand.code,opposing,flagged,relief:bullpen,
      platoon:bats.filter((b:string)=>b!==opposing).length,starterX:expected(pitching,starter.id,prior),
      covered:lineupX.length,lineupX:lineupX.length?lineupX.reduce((a:number,b:number)=>a+b,0)/lineupX.length:null};
  }));
  if(!teams[0]||!teams[1])return stop("ESPN team or handedness unresolved");
  const weather=feed.gameData.weather;
  const reason=teams.some(t=>t!.flagged.length)?"ESPN availability conflicts with confirmed players":
    teams.some(t=>!t!.relief)?"Three-day bullpen workload incomplete":
    teams.some(t=>t!.starterX==null||t!.covered<6)?"Insufficient earlier Statcast coverage":
    !initial.venue||!weather?.condition||!weather.wind||!weather.temp?"Park conditions incomplete":null;
  return {...initial,form,teams:{away:teams[0],home:teams[1]},availability:injuries.timestamp as string,statcastYear:prior,
    weather:weather?{condition:weather.condition,wind:weather.wind,temp:weather.temp}:null,reason};
}
export type BaseballInputs=Awaited<ReturnType<typeof baseballInputs>>;
