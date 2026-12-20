import {fresh} from "./ml-model";
import {iso,minute} from "./ml-pricing";
import {protocol,type Estimate,type Terms} from "./pick-price";

const mean=(x:number[])=>x.reduce((a,b)=>a+b,0)/x.length;
const clamp=(x:number,min:number,max:number)=>Math.min(max,Math.max(min,x));
const sd=(x:number[])=>Math.sqrt(x.reduce((s,n)=>s+(n-mean(x))**2,0)/(x.length-1));
const cdf=(z:number)=>clamp(1/(1+Math.exp(-1.5976*z-.070566*z**3)),.001,.999);
const result=(terms:Terms,at:number,p:number,scenarios:number[]):Estimate=>({
  ...terms,at:iso(at),p,low:Math.min(p,...scenarios),high:Math.max(p,...scenarios),model:protocol,
});
export const propMarkets=["Pass Yds O/U","Rush Yds O/U","Rec Yds O/U","Receptions O/U","Anytime TD"] as const;
export type PropMarket=typeof propMarkets[number];
export type Usage={id:string;start:string;value:number;opportunities:number};
export type Football={
  history:Usage[];statsAt:string;contextAt:string;weatherAt:string;espnAt:string;sleeperAt:string;
  active:boolean;teamSpread:number;total:number;scriptAt:string;missingSkill:number;
  // Ratios relative to league. Pressure and explosive are rate DIFFERENCES.
  pace:number;defense:number;pressure:number|null;explosive:number|null;
  wind:number;rain:number;temp:number;position:"QB"|"RB"|"TE"|"WR";dome:boolean;
};
export type Projection={estimate:Estimate|null;reason:string|null;values:Record<string,number>};
const no=(reason:string):Projection=>({estimate:null,reason,values:{}});
const validGames=(games:{id:string;start:string}[],at:number)=>new Set(games.map(g=>g.id)).size===games.length&&
  games.every(g=>!!g.id&&Date.parse(g.start)<at-6*60*minute);

// Expose only the usage arithmetic for partial historical checks. Input is
// newest first; this is not an eligibility check or a betting forecast.
export function volumeRates(log:Pick<Usage,"opportunities"|"value">[]){
  const recent=log.slice(0,5);
  const opportunities=(rows:typeof log)=>mean(rows.map(g=>g.opportunities));
  const season=mean(log.map(g=>g.value)),last5=mean(recent.map(g=>g.value));
  const full=opportunities(log),last=opportunities(recent);
  return {season,last5,opportunities:.65*full+.35*last,
    efficiency:.7*season/Math.max(.1,full)+.3*last5/Math.max(.1,last)};
}

// Prespecified hypotheses, not coefficients fitted to the results under review.
// Keep the entire sample; leave-one-out is a stability check, not data deletion.
export function football(t:Terms,x:Football|null,at:number,cutoff:number):Projection{
  if(!x||!(at<cutoff)||!t.player||t.line==null||!Number.isFinite(t.line)||!propMarkets.some(m=>m===t.market))
    return no("Incomplete player, market or pregame context");
  if(!x.active||!fresh(x.espnAt,at,15)||!fresh(x.sleeperAt,at,360))return no("Sleeper or ESPN availability unresolved");
  if(!fresh(x.statsAt,at,24*60)||!fresh(x.contextAt,at,24*60)||!fresh(x.weatherAt,at,90)||!fresh(x.scriptAt,at,15))
    return no("Stale usage, matchup, weather or game script");
  const history=x.history.slice().sort((a,b)=>Date.parse(b.start)-Date.parse(a.start));
  const pass=t.market===propMarkets[0],rush=t.market===propMarkets[1],catches=t.market===propMarkets[3],td=t.market===propMarkets[4];
  if(history.length<6||!validGames(history,at)||history.some(g=>![g.opportunities,g.value].every(Number.isFinite)||g.opportunities<0)||
    !history.some(g=>g.opportunities>0)||pass&&history.filter(g=>g.opportunities>=15).length<5)
    return no("Need six distinct completed games with verified usage");
  if(![x.pace,x.defense,x.wind,x.rain,x.temp,x.teamSpread,x.total,x.missingSkill].every(Number.isFinite)||
    x.pace<=0||x.defense<=0||x.wind<0||x.rain<0||x.rain>100||x.total<20||x.total>90||
    Math.abs(x.teamSpread)>40||(!rush&&![x.pressure,x.explosive].every(Number.isFinite)))
    return no("Opponent, script or forecast incomplete");
  const calc=(log:Usage[])=>{
    const {season,last5,opportunities,efficiency}=volumeRates(log);
    const script=clamp((rush?-1:1)*x.teamSpread*.005+(x.total-44)*.002,-.07,.07);
    const tempo=clamp((x.pace-1)*.55,-.05,.05);
    const opponent=clamp((x.defense-1)*.23,-.07,.07);
    const pressure=rush?0:clamp(-.35*x.pressure!+.65*x.explosive!,-.06,.06);
    const weather=x.dome?0:clamp(-Math.max(0,x.wind-10)*.004-Math.max(0,x.rain-45)*.0005-Math.max(0,30-x.temp)*.0008,-.11,0);
    const personnel=clamp(x.missingSkill,0,3)*(pass?-.014:.008);
    const expectedVolume=opportunities*(1+script+tempo);
    const rate=efficiency*(1+opponent+pressure+(rush?-.25*weather:weather)+personnel);
    const value=expectedVolume*rate;
    const floor=pass?48:rush?20:catches?1.6:18;
    const scale=Math.max(floor,sd(log.map(g=>g.value)));
    const scoring=clamp((x.total-x.teamSpread)/44,.65,1.5);
    const p=td?clamp((log.filter(g=>g.value>0).length+1)/(log.length+3)*scoring*(1+opponent+personnel+tempo+weather),.02,.95):
      cdf((value-t.line!)/scale);
    return {p,expectedVolume,rate,projection:td?p:value,season,last5,pace:tempo,matchup:opponent+pressure,weather,script,personnel};
  };
  const values=calc(history);
  const scenarios=history.map((_,i)=>calc(history.filter((_,j)=>i!==j)).p);
  return {estimate:result(t,at,values.p,scenarios),values,reason:null};
}

export type Box={id:string;start:string;offense:number;defense:number;pace:number;minutes:Record<string,number>};
export type Rotation={teamId:number;names:string[];inactive:string[];starters:string[];games:Box[]};
export type Basketball={
  confirmedAt:string;checked:string;gameId:string;espnId:string;home:Rotation;away:Rotation;neutral:boolean;
};
export const playerKey=(s:string)=>s.normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z]/g,"").replace(/(jr|sr|iii|ii|iv)$/,"");
const east=(t:number)=>Date.parse(new Date(t).toLocaleDateString("en-CA",{timeZone:"America/New_York"}))/86400000;
export function scheduleLoad(days:number[]){
  return (days[0]===1?1.25:0)+(days[1]<=3?.55:0);
}
type TeamForm=Pick<Box,"pace"|"offense"|"defense">&{absent:number;change:number;fatigue:number};
export function matchupPoints(h:TeamForm,a:TeamForm,neutral:boolean){
  const penalty=(r:TeamForm)=>Math.min(7,r.absent*.045+r.change*.026)+r.fatigue;
  const pace=(h.pace+a.pace)/2;
  const home=(.55*h.offense+.45*a.defense)*pace/100-penalty(h);
  const away=(.55*a.offense+.45*h.defense)*pace/100-penalty(a);
  return {pace,margin:home-away+(neutral?0:2.1),total:home+away};
}
// Home win for a moneyline, over for a total. Also used by the offline
// component diagnostic without claiming its archive has verified starters.
export function nbaProbability(margin:number,total:number,line:number|null){
  return line===null?cdf(margin/13):cdf((total-line)/17);
}
function teamRates(r:Rotation,at:number,cutoff:number){
  const games=r.games.slice().sort((a,b)=>Date.parse(b.start)-Date.parse(a.start)).slice(0,10);
  const names=new Set(r.names);
  if(!r.teamId||r.starters.length!==5||new Set(r.starters).size!==5||r.starters.some(s=>!s||!names.has(s)||r.inactive.includes(s))||
    names.size!==r.names.length||names.size-r.inactive.length<8||r.inactive.some(s=>!s||!names.has(s))||new Set(r.inactive).size!==r.inactive.length||
    !validGames(games,at)||games.length<10||games.some(g=>!(g.pace>65&&g.pace<140&&g.offense>0&&g.defense>0)))return null;
  const minutes=new Map<string,number>();
  for(const g of games){
    const m=Object.values(g.minutes);
    if(m.some(n=>!(n>=0&&n<80))||!(m.reduce((a,b)=>a+b,0)>=225))return null;
    for(const [player,mins] of Object.entries(g.minutes))minutes.set(player,(minutes.get(player)??0)+mins/games.length);
  }
  // Do not impute zero for an unknown starter, a trade or a name mismatch.
  if(r.starters.some(s=>!(minutes.get(s)!>0))||Array.from(minutes).some(([p,n])=>n>=12&&!names.has(p)))return null;
  const expected=Array.from(minutes).filter(([p])=>names.has(p)).sort((a,b)=>b[1]-a[1]);
  const absent=expected.filter(([p])=>r.inactive.includes(p)).reduce((s,e)=>s+e[1],0);
  const change=expected.filter(([p])=>!r.inactive.includes(p)).slice(0,5).reduce((s,e)=>s+e[1],0)-
    r.starters.reduce((s,p)=>s+minutes.get(p)!,0);
  const days=games.map(g=>east(cutoff)-east(Date.parse(g.start)));
  if(days.some(n=>n<=0)||new Set(days).size!==days.length)return null;
  const fatigue=scheduleLoad(days);
  const pace=mean(games.map(g=>g.pace));
  const offense=mean(games.map(g=>g.offense)),defense=mean(games.map(g=>g.defense));
  return {pace,offense,defense,fatigue,absent,change};
}
export function basketball(t:Terms,x:Basketball|null,at:number,cutoff:number):Projection{
  if(!x||!(at<cutoff)||!x.gameId||!x.espnId||!fresh(x.checked,at,10)||!fresh(x.confirmedAt,at,360)||
    Date.parse(x.confirmedAt)>Date.parse(x.checked)||x.home.teamId===x.away.teamId)
    return no("Waiting for confirmed starting fives and active rosters");
  if(t.player!=null||!(t.market==="ml"&&t.line===null||t.market==="total"&&Number.isFinite(t.line)))
    return no("No NBA forecast for these terms");
  const h=teamRates(x.home,at,cutoff),a=teamRates(x.away,at,cutoff);
  if(!h||!a)return no("Ten complete prior box scores and rotation minutes required");
  const {pace,margin,total}=matchupPoints(h,a,x.neutral);
  // Distinct targets and residual scales. A split is logged as a separate
  // intervention, never used to turn a total into an ML forecast.
  const p=nbaProbability(margin,total,t.line);
  return {estimate:result(t,at,p,[]),reason:null,values:{pace,margin,total,awayOut:a.absent,homeOut:h.absent,
    awayFatigue:a.fatigue,homeFatigue:h.fatigue,awayRotation:a.change,homeRotation:h.change,
    homeOffense:h.offense,awayDefense:a.defense,awayOffense:a.offense,homeDefense:h.defense}};
}
