import axios from "axios";
import {decimal,validPrice} from "../shared/ticket-guidance";
import type {Signal,Stored} from "./edge-study";

export const catalog=[
  ["NFL","E opening anchor","Favorite price drop","12–5 · 70.59%"],
  ["NHL","Goalie capped","Rested save advantage, price capped","2024–26: 306–145 (67.85%) · 2025: 130–52 (71.43%) · 2026: 41–19 (68.33%)"],
  ["NHL","Goalie both","Save rate and GSAx agree","38–17 · 69.09%"],
  ["NHL","Goalie saves","Save-rate advantage","522–259 · 66.84%"],
  ["NHL","Goalie rested","Rested save-rate advantage","423–211 · 66.72%"],
  ["NHL","Goalie matched","GSAx advantage with save samples","54–27 · 66.67%"],
  ["NHL","Goalie GSAx","GSAx advantage","56–30 · 65.12%"]
] as const;
const pct=(a:number)=>1/decimal(a);
const day=(t:number)=>new Date(t).toLocaleDateString("en-CA",{timeZone:"America/Chicago"});
const prev=(date:string)=>new Date(Date.parse(date)-86400000).toISOString().slice(0,10);
const cache=new Map<string,{expires:number,data:Promise<any>}>();
async function load(url:string,ttl:number){
  const at=Date.now();
  for(const [key,r] of Array.from(cache))if(r.expires<=at)cache.delete(key);
  if(!cache.has(url))cache.set(url,{expires:at+ttl,data:axios.get(url,{timeout:6500,maxContentLength:5000000})
    .then(r=>r.data).catch(()=>{cache.delete(url);return null;})});
  return cache.get(url)!.data;
}
const missingReport="Goalie injury check unavailable";
export async function goalieFeed(date:string){
  const score=(d:string)=>"https://api-web.nhle.com/v1/score/"+d;
  const [stats,schedule,yesterday,injuries]=await Promise.all([
    load("https://pucknightly.com/api/open?part=goalie-games",900000),
    load(score(date),90000),load(score(prev(date)),900000),
    load("https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/injuries",180000)]);
  if(!Array.isArray(stats?.data)||!Array.isArray(schedule?.games)||!Array.isArray(yesterday?.games)||
    schedule.currentDate!==date||yesterday.currentDate!==prev(date)||stats.part!=="goalie-games")return null;
  // A second public ESPN response can flag a conflict, never authorize a ticket.
  const conflictReport=injuryVeto(injuries,[],Date.now())===missingReport?
    await load("https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/injuries?limit=100",180000):null;
  return {stats,schedule,yesterday,injuries,conflictReport};
}
type Feed=Omit<NonNullable<Awaited<ReturnType<typeof goalieFeed>>>,"conflictReport">&{conflictReport?:any};
const normalized=(s:string)=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z]/g,"");
export function injuryVeto(report:any,players:string[],now:number){
  const stamped=Date.parse(report?.timestamp);
  if(!Array.isArray(report?.injuries)||!report.injuries.length||!(stamped<=now&&now-stamped<1800000))
    return "Goalie injury check unavailable";
  // A league-wide absence is not a starter confirmation. Match by full player name
  // so a trade or alternate team spelling cannot hide an unavailable goalie.
  for(const team of report.injuries){
    if(!Array.isArray(team.injuries))return "Goalie injury check unavailable";
    for(const item of team.injuries){
      const n=item.athlete?.displayName;
      if(typeof n==="string"&&players.some(p=>normalized(p)===normalized(n))&&
         !/^(active|available)$/i.test(item.status??""))return n+" listed on ESPN injury report";
    }
  }
  return null;
}
export function project(rows:any[],team:string,date:string){
  const prior=rows.filter(r=>r.game_type===2&&r.date<date).sort((a,b)=>b.date.localeCompare(a.date));
  const last=prior.filter(r=>r.team===team&&r.started===true).slice(0,5);
  if(last.length<5||new Set(last.map(r=>r.date)).size!==5)return null;
  const player=last.find(r=>last.filter(s=>s.player_id===r.player_id).length>=3)?.player_id;
  if(!Number.isInteger(player)||player<=0)return null;
  const personal=prior.filter(r=>r.player_id===player);
  const starts=personal.filter(r=>r.started===true).slice(0,10),apps=personal.slice(0,10);
  if(personal[0].team!==team||!personal[0].name||new Set(personal.map(r=>r.date)).size!==personal.length)return null;
  const shots=starts.reduce((n,r)=>n+r.shots_against,0);
  const attempts=apps.reduce((n,r)=>n+r.unblocked_shots_faced,0);
  const sv=starts.length>=5&&shots>=120&&starts.every(r=>Number.isInteger(r.shots_against)&&Number.isInteger(r.saves)&&
    r.saves>=0&&r.saves<=r.shots_against)?starts.reduce((n,r)=>n+r.saves,0)/shots:null;
  const rate=apps.length>=5&&attempts>=150&&apps.every(r=>Number.isInteger(r.unblocked_shots_faced)&&
    r.unblocked_shots_faced>=0&&Number.isFinite(r.gsax))?apps.reduce((n,r)=>n+Math.round(1000*r.gsax),0)/(10*attempts):null;
  return {player,name:personal[0].name,sv,rate,rotation:last.map(r=>r.game_id),starts:starts.map(r=>r.game_id),
    appearances:apps.map(r=>r.game_id),through:personal[0].date};
}

export function goalieScreens(g:any,feed:Feed,teams:Readonly<Record<string,string>>,now:number,observed?:string){
  const {stats,schedule,yesterday}=feed;
  const date=day(Date.parse(g.gameTime));
  const late=observed!==undefined,stamp=late?Date.parse(observed):now,start=Date.parse(g.gameTime);
  if(g.sport!=="NHL"||!g.id||g.finalScore||
    (late?!(stamp<start&&start<=now&&date===day(now)):!(start>now&&["scheduled","pre","pregame","not_started"].includes(g.status)))||
    !(Date.parse(g.currentInserted)<=stamp&&stamp-Date.parse(g.currentInserted)<=1800000)||
    date!==schedule.currentDate||yesterday.currentDate!==prev(date)||
    !(Date.parse(stats.dataAsOf)<=now&&now-Date.parse(stats.dataAsOf)<36*3600000))return null;
  const name=(code:string)=>teams[code==="UTA"?"ARI":code];
  const match=schedule.games.filter((r:any)=>r.gameType===2&&r.season===stats.season&&r.gameDate===date&&
    (late?["PRE","LIVE","CRIT","FINAL","OFF"]:["FUT","PRE"]).includes(r.gameState)&&r.gameScheduleState==="OK"&&Date.parse(r.startTimeUTC)===Date.parse(g.gameTime)&&
    name(r.awayTeam.abbrev)===g.awayTeam&&name(r.homeTeam.abbrev)===g.homeTeam);
  if(match.length!==1)return null;
  const official=match[0],home=official.homeTeam.abbrev,away=official.awayTeam.abbrev;
  const prior=stats.data.filter((r:any)=>r.game_type===2&&r.date<date&&
    String(r.game_id).slice(0,6)===String(official.season).slice(0,4)+"02");
  const played=(team:string)=>yesterday.games.filter((x:any)=>x.gameType===2&&
    (x.homeTeam.abbrev===team||x.awayTeam.abbrev===team));
  for(const team of [home,away]){
    const fixtures=played(team);
    const starts=prior.filter((r:any)=>r.date===prev(date)&&r.started===true&&r.team===team);
    if(fixtures.length!==starts.length||fixtures.some((f:any)=>!starts.some((r:any)=>r.game_id===f.id)))return null;
  }
  const books:any[]=g.sourceCheck?.books??[];
  const offers=books.filter(b=>b.book&&books.filter(x=>x.book===b.book).length===1&&
    Number.isFinite(b.awaySpread)&&Math.abs(b.awaySpread)===1.5&&validPrice(b.homeSpreadOdds)&&validPrice(b.awaySpreadOdds))
    .map(b=>{
      const h=pct(b.homeSpreadOdds),a=pct(b.awaySpreadOdds),side=h>a?"home":"away";
      return {side,cost:Math.max(h,a),hold:h+a,line:side==="home"?-b.awaySpread:b.awaySpread,
        price:b[side+"SpreadOdds"],opposite:b[(side==="home"?"away":"home")+"SpreadOdds"],book:b.book};
    }).filter(b=>b.hold>=1-1e-10&&b.hold<=1.12+1e-10&&pct(b.price)>pct(b.opposite));
  if(!offers.length||new Set(offers.map(b=>b.side+":"+b.line)).size!==1)return null;
  const best=offers.sort((a,b)=>a.cost-b.cost||a.book.localeCompare(b.book))[0];
  const us=best.side==="home"?home:away,them=best.side==="home"?away:home;
  const a=project(prior,us,date),b=project(prior,them,date);
  const rested=played(us).length===0,cap=best.cost<=.70;
  const matched=a?.sv!=null&&b?.sv!=null;
  const save=matched&&a.sv!-b.sv!>=.010-1e-12;
  const gsax=a?.rate!=null&&b?.rate!=null&&a.rate>b.rate;
  const screens:Record<string,boolean>={
    "Goalie capped":save&&rested&&cap,"Goalie both":save&&gsax&&rested&&cap,
    "Goalie saves":save,"Goalie rested":save&&rested,"Goalie matched":gsax&&rested&&cap&&matched,
    "Goalie GSAx":gsax&&rested&&cap,"Control expensive":save&&rested&&!cap,
    "Control .910":a?.sv!=null&&a.sv>=.910
  };
  const primary=!late&&a&&b?injuryVeto(feed.injuries,[a.name,b.name],now):null;
  const veto=primary===missingReport&&a&&b?
    injuryVeto(feed.conflictReport,[a.name,b.name],now)??primary:primary;
  const proof={official:official.id,asOf:stats.dataAsOf,version:stats.model_version,us:a,them:b,rested,cap,
    veto,injuriesAt:late?null:feed.injuries?.timestamp??null,
    opposite:best.opposite,current:g.currentInserted};
  const split=g.spread?.current===(best.side==="away"?best.line:-best.line)?g.spread:null;
  return {best,proof,screens,split};
}

// Only expose sportsbook fields. Manual quotes and owner evidence never leave the private journal.
export function liveBoard(saved:Stored[],at:number,now:number,delayed:boolean,current:Signal[]){
  const rows=saved.filter(({evidence:d})=>d.venue==="Sportsbook"&&catalog.some(([s,k])=>s===d.sport&&k===d.rule));
  const rules=catalog.map(([sport,key,name,history])=>{
    const settled=rows.filter(({evidence:d,result})=>d.rule===key&&d.action==="PAPER"&&(result==="won"||result==="lost"));
    const w=settled.filter(r=>r.result==="won").length;
    return {sport,name,history,w,l:settled.length-w,units:settled.reduce((sum,r)=>sum+(r.result==="won"?1/r.evidence.cost-1:-1),0)};
  });
  const byGame=new Map<string,Stored[]>();
  for(const row of rows){
    const d=row.evidence;
    if(day(Date.parse(d.start))!==day(now))continue;
    if(!byGame.has(d.game))byGame.set(d.game,[]);
    byGame.get(d.game)!.push(row);
  }
  const games=Array.from(byGame.values(),list=>{
    const {evidence:d,result}=list[0],proof=d.proof as any;
    const matched=list.filter(({evidence:r})=>r.action==="PAPER"||
      (r.sport==="NHL"&&(r.proof as any).screenMatched===true&&(r.proof as any).veto===missingReport));
    const matches=matched.map(r=>catalog.find(x=>x[1]===r.evidence.rule)![2]);
    const refreshed=current.find(x=>x.id===d.id)?.proof as any;
    const veto=proof.veto&&proof.veto!==missingReport?proof.veto:refreshed?.veto||proof.veto;
    // This flag is display-only. Do not change frozen actions, performance or settlement.
    const pendingVerification=d.sport==="NHL"&&veto===missingReport&&Date.parse(d.start)>now&&
      !delayed&&now-at<=180000&&d.cost<=.70&&matched.some(({evidence:r})=>current.some(x=>{
        const p=x.proof as any;
        return x.id===r.id&&x.venue==="Sportsbook"&&x.start===r.start&&x.side===r.side&&x.line===r.line&&
          x.cost<=r.cost+1e-10&&p.screenMatched===true&&(!p.veto||p.veto===missingReport)&&
          !!p.us?.player&&!!p.them?.player&&p.us.player===proof.us?.player&&p.them.player===proof.them?.player;
      }));
    const valid=!veto&&list.some(({evidence:r})=>r.action==="PAPER"&&current.some(x=>x.id===r.id&&x.action==="PAPER"&&
      x.start===r.start&&x.line===r.line&&x.side===r.side&&x.cost<=r.cost+1e-10&&
      (r.sport!=="NHL"||((x.proof as any).us?.player===proof.us?.player&&(x.proof as any).them?.player===proof.them?.player))));
    const reason=veto||(!matches.length?(d.sport==="NFL"?d.reason:!proof.us||!proof.them?"No clear projected starter pair":
      "No qualifying goalie advantage"):d.cost>.70?"Above the 70% price cap":!valid?"Original conditions no longer available":"Tracking only. Not independently validated.");
    return {id:d.game,sport:d.sport,matchup:d.away+" @ "+d.home,start:d.start,pick:d.pick,at:d.at,book:d.book,
      cost:d.cost,price:d.price,status:Date.parse(d.start)<=now?"CLOSED":valid&&d.cost<=.70?"SIGNAL":"PASS",reason,matches,
      pendingVerification,result:list.some(r=>r.evidence.action==="PAPER")?result:null,goalies:d.sport==="NHL"?[proof.us?.name??"Unknown",proof.them?.name??"Unknown"].join(" vs "):null};
  });
  return {at:new Date(at).toISOString(),delayed:delayed||now-at>180000,rules,
    games:games.sort((a,b)=>b.status.localeCompare(a.status)||a.start.localeCompare(b.start))};
}
