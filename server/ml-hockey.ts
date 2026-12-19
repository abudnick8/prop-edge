import {NHL_TEAMS,nhlGamesFromScore,isFinal} from "./lead-capture-nhl";
import type {Inputs,Reports} from "./ml-model";
import type {Fixture} from "./ml-evidence";
import {club,iso,minute} from "./ml-pricing";
import {etDay} from "./odds-snapshots";

type Load=(url:string,minutes:number)=>Promise<any>;
const root="https://api-web.nhle.com/v1";
const same=(a:string,b:string)=>!!a&&!!b&&club(a)===club(b);
const code=(name:string)=>Object.keys(NHL_TEAMS).find(k=>same(NHL_TEAMS[k],name))?.replace(/^ARI$/,"UTA");
const day=(s:string)=>Date.parse(s)/86400000;

export function hockeyForm(data:any,abbr:string,date:string,season:number){
  const games=(data?.games??[]).filter((g:any)=>g.season===season&&g.gameType===2&&
    ["OFF","FINAL"].includes(g.gameState)&&g.gameDate<date&&
    [g.awayTeam?.abbrev,g.homeTeam?.abbrev].includes(abbr))
    .sort((a:any,b:any)=>b.gameDate.localeCompare(a.gameDate)).slice(0,10);
  if(games.length!==10||new Set(games.map((g:any)=>g.id)).size!==10)return null;
  let margin=0;
  for(const g of games){
    const h=g.homeTeam?.score,a=g.awayTeam?.score;
    if(!Number.isInteger(h)||!Number.isInteger(a)||h===a||!Number.isInteger(g.id))return null;
    margin+=(h-a)*(g.homeTeam.abbrev===abbr?1:-1);
  }
  const rest=day(date)-day(games[0].gameDate);
  return rest>0?{margin:margin/10,rest:Math.min(4,rest)}:null;
}
export function starter(box:any,id:number,side:"homeTeam"|"awayTeam",abbr:string,start:string){
  if(box?.id!==id||!["FUT","PRE"].includes(box.gameState)||box[side]?.abbrev!==abbr||
     Date.parse(box.startTimeUTC)!==Date.parse(start))return null;
  const goalies=box.playerByGameStats?.[side]?.goalies?.filter((p:any)=>p.starter===true);
  if(goalies?.length!==1||!goalies[0].playerId||!goalies[0].name?.default)return null;
  return String(goalies[0].name.default);
}
function injuries(data:any,name:string,now:number):Reports|null{
  const teams=data?.injuries?.filter((t:any)=>same(t.displayName,name));
  const list=teams?.length===1?teams[0].injuries:null;
  if(!list?.length||list.some((r:any)=>!r.athlete?.displayName||!r.status||!(Date.parse(r.date)<=now)))return null;
  const players=list.map((r:any)=>({name:r.athlete.displayName,status:String(r.status),date:r.date,minutes:null}));
  return {at:iso(Math.max(...players.map((p:any)=>Date.parse(p.date)))),players,
    out:players.filter((p:any)=>/^(out|injured reserve|ir)$/i.test(p.status)).length,
    uncertain:players.filter((p:any)=>!/^(out|injured reserve|ir|active|available)$/i.test(p.status)).length};
}
export async function hockeyInputs(g:Fixture,read:Load):Promise<Inputs>{
  const start=Date.parse(g.start),date=etDay(start),h=code(g.home),a=code(g.away);
  const games=await read(root+"/score/"+date,1);
  const rows=games?.games?.filter((x:any)=>x.homeTeam?.abbrev===h&&x.awayTeam?.abbrev===a);
  const game=rows?.length===1?rows[0]:null;
  if(!h||!a||!Number.isInteger(game?.id)||game.gameType!==2||game.gameScheduleState!=="OK"||
    !["FUT","PRE"].includes(game.gameState)||game.gameDate!==date||Date.parse(game.startTimeUTC)!==start||start<=Date.now())
    throw Error("Unverified NHL game");
  const schedule=(abbr:string)=>read(root+"/club-schedule-season/"+abbr+"/"+game.season,60);
  const [home,away,box,report]=await Promise.all([schedule(h),schedule(a),
    read(root+"/gamecenter/"+game.id+"/boxscore",1),
    read("https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/injuries",3)]);
  const now=Date.now(),hf=hockeyForm(home,h,date,game.season),af=hockeyForm(away,a,date,game.season);
  const hockey={id:game.id,home:starter(box,game.id,"homeTeam",h,g.start),away:starter(box,game.id,"awayTeam",a,g.start)};
  const hr=injuries(report,g.home,now),ar=injuries(report,g.away,now);
  const conflict=(r:Reports,starter:string)=>r.players.some(p=>
    !/^(available|active)$/i.test(p.status)&&club(p.name.split(" ").at(-1)!)===club(starter.split(" ").at(-1)!));
  const stop=!hf||!af?"Need ten prior regular-season games per team":
    !hockey.home||!hockey.away?"Starting goalies not confirmed":
    !hr||!ar||[hr,ar].some(r=>now-Date.parse(r.at)>72*60*minute)?"Missing or stale injury report":
    conflict(hr,hockey.home)||conflict(ar,hockey.away)?"Goalie injury conflict":
    hr.uncertain||ar.uncertain?"Unresolved NHL player availability":null;
  return {home:hr,away:ar,checked:iso(now),hockey,stop,margin:hf&&af?hf.margin-af.margin:null,rest:hf&&af?hf.rest-af.rest:null};
}
export function hockeyFinal(data:any,g:Fixture,id:number){
  const matches=nhlGamesFromScore(data).filter(x=>x.id===id&&x.gameType===2&&x.schedule==="OK"&&
    same(NHL_TEAMS[x.home],g.home)&&same(NHL_TEAMS[x.away],g.away)&&Date.parse(x.startAt)===Date.parse(g.start));
  const game=matches[0];
  if(matches.length!==1||!isFinal(game)||!["REG","OT","SO"].includes(game.lastPeriodType??""))return null;
  return {id:String(id),home:game.hs!,away:game.as!};
}
