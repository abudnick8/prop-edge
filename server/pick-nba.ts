import type {Fixture} from "./ml-evidence";
import type {Inputs} from "./ml-model";
import {load} from "./ml-inputs";
import {clubKey,central} from "./pick-identity";
import {iso,minute} from "./ml-pricing";
import {playerKey,type Box,type Basketball,type Rotation} from "./pick-models";

type Read=(url:string,ttl:number)=>Promise<any>;
const root="https://site.web.api.espn.com/apis/site/v2/sports/basketball/nba";
const day=(t:number)=>new Date(t).toLocaleDateString("en-CA",{timeZone:"America/New_York"});
const teamId=(name:string)=>Number(clubKey("nba",name)?.split(":")[1]);
export function nbaLineups(raw:any,g:Fixture,received:number){
  if(!Array.isArray(raw?.games)||g.sport!=="nba"||!(received<Date.parse(g.start)))return null;
  const pair=(raw?.games??[]).filter((x:any)=>x.homeTeam?.teamId===teamId(g.home)&&x.awayTeam?.teamId===teamId(g.away));
  if(pair.length!==1||pair[0].gameStatus!==1||!pair[0].gameId||received>=Date.parse(g.start))return null;
  const game=pair[0];
  const listed=new Set<number>();
  function side(t:any){
    if(!Array.isArray(t.players)||t.players.length<8)return null;
    const names:string[]=[],starters:string[]=[],inactive:string[]=[],stamps=new Set<string>();
    for(const p of t.players){
      if(p?.teamId!==t.teamId||!p.personId||listed.has(p.personId)||!p.playerName||p.lineupStatus!=="Confirmed"||
        !["Active","Inactive"].includes(p.rosterStatus)||typeof p.position!=="string"||!p.timestamp)return null;
      // NBA publishes some lineup clocks without an offset. Retain that
      // string, never present it as our capture time or an odds timestamp.
      const raw=String(p.timestamp);
      const stamp=Date.parse(/(Z|[+-]\d\d:\d\d)$/i.test(raw)?raw:raw+"Z");
      if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(raw)||!(stamp<=received&&received-stamp<=12*60*minute))return null;
      const name=playerKey(p.playerName);
      if(!name||names.includes(name))return null;
      if(p.position){
        if(p.rosterStatus!=="Active")return null;
        starters.push(name);
      }
      if(p.rosterStatus==="Inactive")inactive.push(name);
      names.push(name);listed.add(p.personId);stamps.add(raw);
    }
    return starters.length===5?{names,starters,inactive,teamId:t.teamId,listedAt:Array.from(stamps)}:null;
  }
  const away=side(game.awayTeam),home=side(game.homeTeam);
  return away&&home?{away,home,gameId:String(game.gameId),confirmedAt:iso(received)}:null;
}
export function nbaBox(raw:any,id:string,name:string,asOf:number):Box|null{
  const c=raw?.header?.competitions?.[0],teams=raw?.boxscore?.teams;
  if(!c||String(c.id)!==id||c.status?.type?.completed!==true||!/^STATUS_FINAL/.test(c.status.type.name)||
    !(Date.parse(c.date)<asOf-6*60*minute)||!Array.isArray(teams)||teams.length!==2)return null;
  const key=clubKey("nba",name);
  const own=(t:any)=>key&&clubKey("nba",t.team?.displayName)===key;
  const me=c.competitors?.find(own),other=c.competitors?.find((x:any)=>!own(x));
  const players=raw.boxscore.players?.filter(own);
  if(!me?.score||!other?.score||players?.length!==1||teams.filter(own).length!==1||
    c.competitors?.length!==2||!(Number(me.score)>0&&Number(other.score)>0))return null;
  const possessions=teams.map((t:any)=>{
    const value=(stat:string)=>t.statistics?.find((s:any)=>s.name===stat)?.displayValue;
    const attempts=(k:string)=>Number(value(k)?.split("-")[1]);
    return attempts("fieldGoalsMade-fieldGoalsAttempted")+.44*attempts("freeThrowsMade-freeThrowsAttempted")-
      Number(value("offensiveRebounds"))+Number(value("totalTurnovers")??value("turnovers"));
  });
  const poss=(possessions[0]+possessions[1])/2;
  const table=players[0].statistics?.[0],idx=table?.labels?.indexOf("MIN")??-1;
  if(!(poss>0)||idx<0)return null;
  const minutes:Record<string,number>={};
  for(const row of table.athletes??[]){
    if(row.didNotPlay===true||row.active===false&&!row.stats?.length)continue;
    const p=playerKey(row.athlete?.displayName??"");
    const m=row.stats?.[idx];
    if(!p||Object.hasOwn(minutes,p)||m==null||m===""||!Number.isFinite(+m))return null;
    minutes[p]=+m;
  }
  // ESPN's summary often omits status.period. Both scoring lines must
  // agree, including overtime, before adjusting possessions to 48 minutes.
  const periods=Number(c.status?.period??me.linescores?.length);
  if((me.linescores||other.linescores)&&(me.linescores?.length!==periods||other.linescores?.length!==periods))return null;
  if(!Number.isInteger(periods)||periods<4)return null;
  const pace=poss*48/(48+5*(periods-4));
  return {id,start:c.date,pace,offense:Number(me.score)*100/poss,defense:Number(other.score)*100/poss,minutes};
}

// No injury designation is treated as a confirmed starter. Check NBA IDs,
// league day, ESPN matchup/venue, schedule status and *prior* completed boxes.
export async function nbaInputs(g:Fixture,signals:Inputs|null,read:Read=load):Promise<Basketball|null>{
  const official=signals?.official;
  if(!official||!official.venue||official.neutral==null||!signals?.home||!signals.away||g.sport!=="nba"||
    !teamId(g.home)||!teamId(g.away)||!signals.checked||signals.stop&&signals.stop!=="Stale player status")return null;
  const cutoff=Math.min(Date.parse(g.start),Date.parse(official.start));
  const fetched=Date.now();
  if(!(fetched<cutoff&&cutoff-fetched<=245*minute)||central(cutoff)!==central(Date.parse(g.start)))return null;
  const espn=async(path:string,ttl:number)=>await read(root+path,ttl)??await read(root.replace("site.web.","site.")+path,ttl);
  const lineup="https://stats.nba.com/js/data/leaders/00_daily_lineups_"+day(cutoff).replaceAll("-","")+".json";
  const [roster,clubs]=await Promise.all([read(lineup,1),espn("/teams",720)]);
  const data=nbaLineups(roster,g,Date.now());
  if(!data)return null;
  async function team(name:string,rotation:Omit<Rotation,"games">){
    const teams=clubs?.sports?.[0]?.leagues?.[0]?.teams?.filter((t:any)=>teamId(t.team?.displayName)===teamId(name));
    if(teams?.length!==1)return null;
    const schedule=await espn("/teams/"+teams[0].team.id+"/schedule",10);
    if(teamId(schedule?.team?.displayName)!==teamId(name))return null;
    const history=(schedule?.events??[]).filter((e:any)=>e.id&&[2,3].includes(Number(e.seasonType?.type))&&
      e.competitions?.[0]?.status?.type?.completed&&Date.parse(e.date)<fetched-6*60*minute&&day(Date.parse(e.date))<day(cutoff))
      .sort((a:any,b:any)=>Date.parse(b.date)-Date.parse(a.date)).slice(0,10);
    if(history.length!==10)return null;
    const games=await Promise.all(history.map(async(e:any)=>nbaBox(await espn("/summary?event="+e.id,720),String(e.id),name,fetched)));
    if(games.some(r=>!r))return null;
    return {...rotation,games:games as Box[]};
  }
  const [home,away]=await Promise.all([team(g.home,data.home),team(g.away,data.away)]);
  if(!home||!away||Date.now()>=cutoff)return null;
  return {gameId:data.gameId,espnId:official.id,neutral:official.neutral,confirmedAt:data.confirmedAt,checked:iso(Date.now()),home,away};
}
