import type {Express} from "express";
import axios from "axios";
import {
  MATCHUP_TTL,matchupDay,matchupLookup,matchupSeason,supportedSport,teamKey,validTable,
  type LeagueProfiles,type MatchupBoard,type MatchupSlate,type MatchupSport,type TeamProfile,
} from "../shared/matchup";

const paths={NFL:"football/nfl",NBA:"basketball/nba",NHL:"hockey/nhl",MLB:"baseball/mlb"};
const espn="https://site.api.espn.com/apis/";
const standings=(s:MatchupSport)=>espn+"v2/sports/"+paths[s]+"/standings";
const schedule=(s:MatchupSport,d:string)=>espn+"site/v2/sports/"+paths[s]+"/scoreboard?dates="+d.replaceAll("-","")+"&limit=100";
const nhl="https://api-web.nhle.com/v1/standings/now";
const mlb=(season:number)=>"https://statsapi.mlb.com/api/v1/standings?leagueId=103,104&season="+season+"&standingsTypes=regularSeason&hydrate=team";
const nfl="https://site.web.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard";
const unavailable="Current regular-season scoring data unavailable.";
type Load=(url:string,sport:MatchupSport)=>Promise<any>;
type NflScoring=()=>Promise<Record<string,{g:number;ppg:number;papg:number}>>;
type Table={data?:LeagueProfiles;note?:string};
const UA="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";
const mirrorUrl=(url:string)=>url.replace("https://site.api.espn.com/","https://site.web.api.espn.com/");

export function createMatchupLoader(clock=Date.now):Load{
  const warnings=new Map<string,number>();
  async function read(url:string,sport:MatchupSport){
    try{
      const {data}=await axios.get(url,{headers:{"User-Agent":UA,Accept:"application/json"},
        timeout:8000,maxContentLength:5*1024*1024,responseType:"json",transitional:{silentJSONParsing:false}});
      // An upstream error page can come back with HTTP 200.
      const rows=url.includes("/scoreboard")?data?.events:url.includes("nhle.com")?data?.standings:
        url.includes("mlb.com")?data?.records:data?.children;
      if(!Array.isArray(rows))throw Object.assign(Error(),{code:"BAD_PAYLOAD"});
      return data;
    }catch(error:any){
      const host=new URL(url).hostname,status=error?.response?.status;
      const code=Number.isInteger(status)?"HTTP_"+status:
        /^[A-Z0-9_]{1,32}$/.test(error?.code)?error.code:"READ_FAILED";
      const key=sport+" "+host+" "+code,now=clock();
      if(now>=(warnings.get(key)??0)){
        warnings.set(key,now+60_000);
        console.warn("[matchup] "+key);
      }
      throw error;
    }
  }
  return async(url,sport)=>{
    try{return await read(url,sport)}
    catch(error){
      const alternate=mirrorUrl(url);
      if(alternate===url)throw error;
      return read(alternate,sport);
    }
  };
}
const required=(n:unknown)=>typeof n==="number"&&Number.isFinite(n)?n:NaN;
const dayMs=86400000;

export function standingsRows(sport:MatchupSport,year:number,d:any):TeamProfile[]{
  if(d?.season?.year!==year||!Array.isArray(d.children))return [];
  const rows:TeamProfile[]=[];
  for(const group of d.children){
    const table=group.standings;
    if(table?.season!==year||table.seasonType!==2||!Array.isArray(table.entries))return [];
    for(const entry of table.entries){
      const value=(key:string)=>required(entry.stats?.find((x:any)=>x.name===key)?.value);
      const games=sport==="NFL"?value("wins")+value("losses")+value("ties"):
        sport==="NBA"?value("wins")+value("losses"):value("gamesPlayed");
      rows.push({name:entry.team.displayName,code:entry.team.abbreviation,games,
        scored:value("pointsFor"),allowed:value("pointsAgainst")});
    }
  }
  return validTable(sport,rows)?rows:[];
}

function fixture(e:any){
  const clubs=e.competitions?.[0]?.competitors;
  const find=(side:string)=>clubs?.find((c:any)=>c.homeAway===side);
  return {away:find("away"),home:find("home")};
}

/** ESPN standings can already include an earlier final from today's slate.
 * Remove those games, including both halves of any doubleheader, only when
 * the reported postgame record proves inclusion. Never subtract a live score. */
const recordGames=(c:any)=>{
  const summary=c.records?.find((x:any)=>x.type==="total")?.summary??c.records?.[0]?.summary;
  return /^\d+-\d+(-\d+)?$/.test(summary)?summary.split("-").reduce((sum:number,v:string)=>sum+Number(v),0):NaN;
};
export function beforeToday(sport:MatchupSport,teams:TeamProfile[],events:any[],day:string,year:number,now=0){
  for(const event of events){
    const ms=Date.parse(event.date);
    if(!Number.isFinite(ms))return false;
    if(matchupDay(ms)!==day||event.season?.type===3)continue;
    if(event.season?.year!==year||event.season?.type!==2)return false;
    const status=event.status?.type;
    if(status?.completed===true&&status.state==="post")continue;
    if(status?.completed===true)return false;
    const {away,home}=fixture(event);
    for(const club of [away,home]){
      const row=teams.find(t=>t.code===club?.team?.abbreviation);
      if(!row)return false;
      if(status?.state!=="pre"||ms<=now||row.games!==recordGames(club))row.pending=true;
    }
  }
  const ordered=events.filter(e=>e.season?.year===year&&e.season?.type===2&&e.status?.type?.completed===true&&
    matchupDay(Date.parse(e.date))===day).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date));
  for(const event of ordered){
    const {away,home}=fixture(event);
    if(!away||!home||!/^[0-9]+$/.test(away.score)||!/^[0-9]+$/.test(home.score))return false;
    const sides=[away,home].map(c=>{
      const row=teams.find(t=>t.code===c.team.abbreviation);
      return {row,games:recordGames(c)};
    });
    if(sides.every(({row,games})=>row&&row.games===games-1))continue;
    for(const [i,{row,games}] of Array.from(sides.entries())){
      if(!row||row.games!==games)return false;
      row.games--;
      row.scored-=Number(i?home.score:away.score);
      row.allowed-=Number(i?away.score:home.score);
    }
  }
  return validTable(sport,teams);
}

// Check both ESPN scoreboard surfaces for the identical slate and event
// states. They are one provider, not two independent scoring sources.
function confirmedSchedule(primary:any,mirror:any,day:string){
  const ids=(d:any)=>{
    if(!Array.isArray(d?.events)||d.events.length>=100)return null;
    if(!d.events.length&&d.leagues?.[0]?.calendar?.some((x:any)=>typeof x==="string"&&x.startsWith(day)))return null;
    const keys=d.events.map((e:any)=>{
      const {home,away}=fixture(e);
      return [e.id,e.date,home?.team?.abbreviation,away?.team?.abbreviation,e.status?.type?.state,
        e.status?.type?.completed?home?.score+":"+away?.score:""].join("|");
    });
    return new Set(keys).size===keys.length?JSON.stringify(keys.sort()):null;
  };
  const key=ids(primary);
  return key&&key===ids(mirror)?primary.events:null;
}

function crossCheck(data:LeagueProfiles,alternate:any){
  const {sport,season,teams}=data;
  const entries:{id:string;games:number;scored:number;allowed:number}[]=[];
  if(sport==="NFL"){
    for(const [id,x] of Object.entries(alternate) as [string,any][])
      entries.push({id,games:x.g,scored:x.g*x.ppg,allowed:x.g*x.papg});
  }else if(sport==="NHL"){
    for(const x of alternate.standings??[])if(x.seasonId===(season-1)*10000+season&&x.gameTypeId===2)
      entries.push({id:x.teamAbbrev?.default,games:x.gamesPlayed,scored:x.goalFor,allowed:x.goalAgainst});
  }else if(sport==="MLB"){
    for(const division of alternate.records??[])for(const x of division.teamRecords??[])
      if(Number(x.season??division.season)===season)
        entries.push({id:x.team?.name,games:x.gamesPlayed,scored:x.runsScored,allowed:x.runsAllowed});
  }
  let checked=0;
  for(const row of teams){
    const key=teamKey(sport,sport==="MLB"?row.name:row.code);
    const other=entries.find(x=>x.id&&teamKey(sport,x.id)===key);
    // A feed with a game in hand is not a comparison of the same sample.
    if(!other||row.games!==other.games||![other.scored,other.allowed].every(Number.isFinite)){
      if(sport==="MLB")row.conflict=true;
      continue;
    }
    checked++;
    const tolerance=sport==="NFL"?row.games*0.051:0;
    if(Math.abs(row.scored-other.scored)>tolerance||Math.abs(row.allowed-other.allowed)>tolerance)row.conflict=true;
  }
  if(checked)data.sources.push(sport==="NFL"?nfl:sport==="NHL"?nhl:mlb(season));
  return checked;
}

function memo<T>(clock:()=>number,ttl:number){
  const cache=new Map<string,{until:number;value:Promise<T>}>();
  return (key:string,load:()=>Promise<T>,retry:(v:T)=>boolean)=>{
    const now=clock();
    const hit=cache.get(key);
    if(hit&&hit.until>now)return hit.value;
    for(const [k,v] of Array.from(cache))if(v.until<=now)cache.delete(k);
    // The service owns this promise. A Brain/scan caller can stop waiting
    // without cancelling the upstream request or caching a timeout result.
    const item={until:now+ttl,value:load()};
    cache.set(key,item);
    item.value.then(v=>{if(retry(v))item.until=now+60_000},()=>cache.delete(key));
    return item.value;
  };
}

export function createMatchupData(load:Load=createMatchupLoader(),clock=Date.now,nflScores?:NflScoring){
  const tables=memo<Table>(clock,MATCHUP_TTL),slates=memo<any[]|null>(clock,5*60_000);
  const events=(sport:MatchupSport,day:string)=>slates(sport+day,async()=>{
    const payload=await load(schedule(sport,day),sport).catch(()=>null);
    return Array.isArray(payload?.events)?payload.events:null;
  },x=>x===null);
  const table=(sport:MatchupSport)=>{
    const now=clock(),year=matchupSeason(sport,now),day=matchupDay(now);
    return tables(sport+day,async()=>{
      if(!year)return {note:sport+" is out of season. No current scoring comparison."};
      try{
        const other=sport==="NHL"?load(nhl,sport):sport==="MLB"?load(mlb(year),sport):
          sport==="NFL"&&nflScores?nflScores():Promise.resolve(null);
        const scheduleUrl=schedule(sport,day);
        // Never pair newly fetched standings with a five-minute-old slate.
        const fresh=load(standings(sport),sport).then(async d=>{
          const [primary,mirror]=await Promise.all([load(scheduleUrl,sport),load(mirrorUrl(scheduleUrl),sport)]);
          return {d,games:confirmedSchedule(primary,mirror,day)};
        });
        const [{d,games},alt]=await Promise.all([fresh,
          Promise.race([other.catch(()=>null),new Promise<null>(resolve=>setTimeout(()=>resolve(null),3500).unref())])]);
        const teams=standingsRows(sport,year,d);
        if(!teams.length||!games)return {note:unavailable};
        const data={sport,teams,season:year,asOf:new Date(now).toISOString(),sources:[standings(sport),schedule(sport,day)]};
        const checked=alt?crossCheck(data,alt):0;
        if(sport==="MLB"&&!checked)return {note:"MLB has no confirmed games for this season."};
        if(!beforeToday(sport,teams,games,day,year,clock()))return {note:"Awaiting a consistent pregame scoring table."};
        return {data};
      }catch{return {note:unavailable}}
    },x=>!x.data);
  };
  async function board(sports:MatchupSport[]=Object.keys(paths) as MatchupSport[]):Promise<MatchupBoard>{
    const out:MatchupBoard={leagues:{},notes:{}};
    await Promise.all(sports.map(async sport=>{
      const result=await table(sport);
      if(result.data)out.leagues[sport]=result.data;
      else out.notes[sport]=result.note;
    }));
    return out;
  }
  async function slate(sport:MatchupSport,day:string):Promise<MatchupSlate>{
    const out:MatchupSlate={day,sport,games:[]};
    const start=Date.parse(day+"T00:00:00Z"),today=Date.parse(matchupDay(clock()));
    if(!Number.isFinite(start)||day!==new Date(start).toISOString().slice(0,10)||start<today||start>today+14*dayMs)
      return {...out,note:"Use a Central date from today through the next 14 days."};
    if(!matchupSeason(sport,clock()))return {...out,note:sport+" is out of season. No current scoring comparison."};
    const [data,list]=await Promise.all([board([sport]),events(sport,day)]);
    const review=matchupLookup(data,clock());
    if(!list)return {...out,note:"Schedule unavailable."};
    for(const e of list){
      const {home,away}=fixture(e),ms=Date.parse(e.date);
      if(!home?.team?.displayName||!away?.team?.displayName||!Number.isFinite(ms)||matchupDay(ms)!==day||
        e.status?.type?.state!=="pre"||ms<=clock()||![2,3].includes(e.season?.type))continue;
      const gameTime=new Date(ms).toISOString(),awayTeam=away.team.displayName,homeTeam=home.team.displayName;
      out.games.push({sport,gameTime,awayTeam,homeTeam,matchupReview:review(sport,awayTeam,homeTeam,gameTime)});
    }
    if(!out.games.length)out.note="No upcoming "+sport+" games on this date.";
    return out;
  }
  return {board,slate,table};
}

export function registerMatchups(app:Express,service:ReturnType<typeof createMatchupData>){
  app.get("/api/matchup/board",async(_req,res)=>{
    try{res.json(await service.board())}catch{res.json({leagues:{},notes:{}})}
  });
  app.get("/api/matchup",async(req,res)=>{
    const sport=String(req.query.sport??"").toUpperCase(),day=String(req.query.day??matchupDay(Date.now()));
    if(!supportedSport(sport))return res.json({games:[],note:"Choose NFL, NBA, NHL or MLB."});
    try{res.json(await service.slate(sport,day))}catch{res.json({sport,day,games:[],note:unavailable})}
  });
}
