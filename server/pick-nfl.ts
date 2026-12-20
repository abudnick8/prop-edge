import type {Fixture} from "./ml-evidence";
import type {Inputs} from "./ml-model";
import {fresh} from "./ml-model";
import {club,iso,minute} from "./ml-pricing";
import type {NflBundle} from "./nfl-advanced";
import type {EspnNflGame,AnGame,NflDvp,NflPos} from "./nfl-live-data";
import {clubKey,central,identity} from "./pick-identity";
import {football,playerKey,propMarkets,type Football,type PropMarket,type Usage} from "./pick-models";
import type {Offer,Terms} from "./pick-price";

export type Log={id:string;date:string;stats:Record<string,number>};
export type PlayerRow={
  playerName:string;team:string;opponent:string;homeAway:string;fixtureId?:string|null;
  market:string;line:number;gameTime:string;onDraftKings?:boolean;modelPct?:number;pickSide?:string;
};
type Line={team:string|null;opponent:string|null;home:boolean|null;position:string|null;playerId:string|null;offers:Offer[]};
type Player={full_name:string;team:string|null;position:string|null;status:string|null;injury_status:string|null;depth_chart_order:number|null};
export type FootballFeeds={
  season:number;schedule:EspnNflGame[];weather:{games:any[];fetchedAt:string}|null;
  board:AnGame[];dvp:NflDvp|null;advanced:NflBundle|null;
  roster:Player[];sleeperAt:number;props:PlayerRow[];
  player:(name:string,team:string,market:string)=>{teamVerified:boolean;id:string|null;depthAt:number;statsAt:number;
    log:Log[];line:Line|undefined;key:string};
};
const team=(code:unknown)=>clubKey("nfl",code);
const match=(code:unknown,other:unknown)=>!!team(code)&&team(code)===team(other);
const avg=(xs:number[])=>xs.reduce((a,b)=>a+b,0)/xs.length;
const one=<T>(xs:T[])=>xs.length===1?xs[0]:null;
const done=(g:EspnNflGame,asOf:number)=>g.completed&&g.state==="post"&&Date.parse(g.date)<asOf-360*minute;

// No projections or opponent data from the current week. Gamelogs can also
// contain preseason rows, a live game or a previous year. Join by game ID.
export function seasonUsage(rows:Log[],schedule:EspnNflGame[],week:number,market:PropMarket,at:number):Usage[]{
  const output:Usage[]=[];
  for(const r of rows){
    const game=one(schedule.filter(g=>String(g.id)===r.id));
    if(!game||game.week>=week||game.week<1||!done(game,at)||Math.abs(Date.parse(r.date)-Date.parse(game.date))>15*minute||!Number.isFinite(Date.parse(r.date)))continue;
    const s=r.stats;
    const [opportunities,value]=market==="Pass Yds O/U"?[s.passingAttempts,s.passingYards]:
      market==="Rush Yds O/U"?[s.rushingAttempts,s.rushingYards]:
      market==="Anytime TD"?[(s.rushingAttempts??0)+(s.receivingTargets??0),
        s.rushingTouchdowns==null&&s.receivingTouchdowns==null?NaN:(s.rushingTouchdowns??0)+(s.receivingTouchdowns??0)]:
      [s.receivingTargets,market==="Receptions O/U"?s.receptions:s.receivingYards];
    if(!Number.isInteger(opportunities)||!Number.isFinite(value))continue;
    output.push({id:r.id,start:game.date,opportunities,value});
  }
  return output;
}

export function matchup(f:FootballFeeds,game:EspnNflGame,code:string,opp:string,pos:NflPos,asOf:number){
  const {dvp,advanced:b,season}=f;
  if(!dvp||!b||dvp.season!==season||b.season!==season||!dvp.weeks.length||
     !dvp.weeks.every(w=>w>0&&w<game.week)||!fresh(b.updatedAt,asOf,1440)||!fresh(dvp.computedAt,asOf,1440))return null;
  const prior=f.schedule.filter(g=>g.week<game.week&&dvp.weeks.includes(g.week));
  if(!prior.length||prior.some(g=>!done(g,asOf)))return null;
  const played=new Set(prior.flatMap(g=>[g.home,g.away].map(t=>team(t)+":"+g.week)));
  const has=(key:string,week:number)=>!!team(key)&&played.has(team(key)+":"+week);
  // A failed Sleeper week is not a shutout. Only use complete position
  // histories and a sufficiently broad league reference.
  const dvpRows=Object.entries(dvp.teams).map(([c,v])=>({c,stats:v[pos]}))
    .filter(x=>x.stats?.games>=5&&x.stats.games===x.stats.observedGames&&x.stats.ptsPg>0&&x.stats.ydsPg>0);
  const opponent=one(dvpRows.filter(x=>match(x.c,opp)))?.stats;
  if(!opponent||dvpRows.length<24)return null;
  const ppr=opponent.ptsPg/avg(dvpRows.map(x=>x.stats.ptsPg));
  const yds=opponent.ydsPg/avg(dvpRows.map(x=>x.stats.ydsPg));
  const defense=.65*yds+.35*ppr;
  const rates=(rows:typeof items)=>{
    let attempts=0,explosive=0,charted=0,pressures=0;
    for(const r of rows){attempts+=r.attempts;explosive+=r.explosive;charted+=r.charted;pressures+=r.pressure;}
    return {explosive:attempts>=100?explosive/attempts:null,pressure:charted>=100?pressures/charted:null};
  };
  const items=Array.from(b.allowed.values()).filter(x=>has(x.team,x.week));
  const league=rates(items),against=rates(items.filter(x=>match(x.team,opp)));
  const plays=Array.from(b.teams.entries()).flatMap(([c,t])=>Array.from(t.weekly.entries())
    .flatMap(([w,r])=>has(c,w)&&r.offPlays>0?[{c,n:r.offPlays}]:[]));
  const own=plays.filter(t=>match(t.c,code)),other=plays.filter(t=>match(t.c,opp));
  if(own.length<5||other.length<5||plays.length<120)return null;
  const pace=(.6*avg(own.map(x=>x.n))+.4*avg(other.map(x=>x.n)))/avg(plays.map(x=>x.n));
  return {defense,pace,contextAt:iso(Math.min(Date.parse(b.updatedAt),Date.parse(dvp.computedAt))),
    pressure:against.pressure!=null&&league.pressure!=null?against.pressure-league.pressure:null,
    explosive:against.explosive!=null&&league.explosive!=null?against.explosive-league.explosive:null};
}

// A player-name match by itself can never attach another game's price.
export function propOffers(r:PlayerRow,line:Line|undefined,key:string,game:EspnNflGame){
  const home=r.homeAway==="home";
  if(!line?.playerId||!key||!r.onDraftKings||line.home!==home||!["away","home"].includes(r.homeAway)||
    !match(r.team,home?game.home:game.away)||!match(r.opponent,home?game.away:game.home)||
    !match(r.team,line.team)||!match(r.opponent,line.opponent)||String(r.fixtureId)!==String(game.id))return [];
  return line.offers.filter(q=>{
    const [day,away,host,...rest]=q.event.split("-");
    return !rest.length&&day===central(Date.parse(game.date)).replaceAll("-","")&&match(away,game.away)&&match(host,game.home)&&
      q.market===key&&q.player&&playerKey(q.player)===playerKey(r.playerName)&&q.line===r.line;
  }).map(q=>({...q,market:r.market,player:r.playerName}));
}

export function nflCases(g:Fixture,signals:Inputs|null,f:FootballFeeds|null,at:number,cutoff:number){
  if(!f||g.sport!=="nfl")return [];
  const official=signals?.official;
  const game=one(f.schedule.filter(x=>x.id===official?.id&&x.state==="pre"&&!x.completed&&match(g.home,x.home)&&
    match(g.away,x.away)&&Date.parse(x.date)===Date.parse(official.start)));
  if(!game||!official?.venue||!game.venue||club(official.venue)!==club(game.venue)||game.neutral!==official.neutral)return [];
  const script=one(f.board.filter(x=>x.league==="nfl"&&["scheduled","pregame","pre","not_started"].includes(x.status)&&
    identity({sport:"nfl",home:x.home,away:x.away,start:x.start})?.ordered===identity(g)?.ordered&&
    Date.parse(x.start)>=cutoff&&Math.abs(Date.parse(x.start)-Date.parse(game.date))<=15*minute));
  const weather=one(f.weather?.games.filter(x=>match(game.away,x.away)&&match(game.home,x.home)&&
    Date.parse(x.kickoff)===Date.parse(game.date)&&club(x.stadium??"")===club(game.venue!))??[]);
  // A roof assumed closed by a static stadium list is not a verified forecast.
  const indoor=game.indoor===true;
  const knownWeather=indoor||weather?.complete===true&&!weather.isDome;
  const context=new Map<string,ReturnType<typeof matchup>>();
  return f.props.filter(r=>String(r.fixtureId)===game.id&&Date.parse(r.gameTime)===Date.parse(game.date)&&
    propMarkets.some(m=>m===r.market)).map(r=>{
    const name=r.playerName,side=r.homeAway==="home"?"home":"away",market=r.market as PropMarket;
    const {line,id,teamVerified,depthAt,statsAt,log,key}=f.player(name,r.team,market);
    const offers=propOffers(r,line,key,game);
    const terms:Terms={event:offers[0]?.event??"",player:name,line:r.line,market};
    const roster=f.roster.filter(x=>match(x.team,r.team));
    const player=one(roster.filter(x=>playerKey(x.full_name)===playerKey(name)));
    const pos=player?.position as NflPos|undefined;
    const report=signals?.[side];
    const statuses=(n:string)=>report?.players.filter(x=>playerKey(x.name)===playerKey(n))??[];
    const skill=roster.filter(x=>["RB","WR","TE"].includes(x.position??"")&&x.depth_chart_order!=null&&x.depth_chart_order<=2);
    const changes=skill.map(x=>({name:x.full_name,out:/^(out|ir|injured reserve)$/i.test(x.injury_status??"")||
      statuses(x.full_name).some(d=>/^out$/i.test(d.status))}));
    const unavailable=changes.filter(x=>x.out).map(x=>x.name);
    const active=!!(id&&teamVerified&&depthAt&&fresh(iso(depthAt),at,360)&&player?.status==="Active"&&!player.injury_status&&
      pos===line?.position&&report&&signals?.home&&signals.away&&!signals.stop&&
      [signals.home,signals.away].every(x=>fresh(x.at,at,72*60))&&
      statuses(name).every(x=>/^(active|available)$/i.test(x.status))&&
      (pos!=="QB"||player.depth_chart_order===1));
    const ck=r.team+":"+pos;
    if(!context.has(ck))context.set(ck,pos&&["RB","WR","TE","QB"].includes(pos)?matchup(f,game,r.team,r.opponent,pos,at):null);
    const m=context.get(ck);
    const x:Football|null=pos&&script?.capturedAt&&script.cur.spreadHome!=null&&script.cur.total!=null&&
      statsAt&&f.sleeperAt&&signals?.checked&&m&&knownWeather?{
        ...m,history:seasonUsage(log,f.schedule,game.week,market,at),active,position:pos,
        weatherAt:indoor?signals.checked:f.weather!.fetchedAt,espnAt:signals.checked,sleeperAt:iso(f.sleeperAt),
        statsAt:iso(statsAt),scriptAt:script.capturedAt,teamSpread:script.cur.spreadHome*(side==="home"?1:-1),
        total:script.cur.total,missingSkill:unavailable.length,dome:indoor,
        wind:indoor?0:weather.windSpeed,rain:indoor?0:weather.precipitation,temp:indoor?72:weather.tempF,
      }:null;
    // A timely feed receipt anchors the forecast to a posted line. It is
    // not the provider update time and cannot qualify a bet on its own.
    const posted=offers.filter(o=>o.book==="draftkings"&&fresh(o.received,at,20));
    const stop=posted.length!==1?"No unique recent line for this player and game":
      (market==="Pass Yds O/U"&&pos!=="QB"||market==="Anytime TD"&&r.line!==.5)?"Player or market mismatch":
      !active?"Sleeper or ESPN status unresolved":!knownWeather?"Kickoff weather unavailable":
      !m?"Completed-week pace or opponent data missing":!x?"Game script or usage unknown":null;
    const forecast=football(terms,x,at,cutoff);
    const originalOver=r.modelPct!=null&&r.modelPct>0&&r.modelPct<100&&posted.length===1?
      r.pickSide==="Over"?r.modelPct/100:r.pickSide==="Under"?1-r.modelPct/100:null:null;
    return {terms,offers,team:r.team,playerId:teamVerified?id:null,inputs:x,unavailable,bookPlayer:line?.playerId??null,script:script?.id??null,
      originalOver,projection:{...forecast,reason:stop??forecast.reason,estimate:stop?null:forecast.estimate}};
  });
}
