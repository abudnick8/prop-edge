// Cached OpticOdds tick exports only. No network, no synthesized client
// receipt time, opening/closing fields, or claims of executable fills.
import {readFileSync,readdirSync} from "node:fs";
import {join} from "node:path";
import {decimal,iso,minute,priceCheck,validPrice} from "../server/ml-pricing";
import {retailMarket,type Quote} from "../server/ml-model";
import {identity} from "../server/pick-identity";
import {metrics,type Sample} from "../server/pick-replay";

type Game={lg:string;id:string;away:string;home:string;start:string;hs:number;as:number};
type Tick=[number,number|null,number|null,boolean|number];
type Stream={b:string;m:string;n:string;e:Tick[]};
type History={id:string;odds?:Stream[]};
const books:Record<string,string>={draftkings:"DraftKings",fanduel:"FanDuel",betmgm:"BetMGM",
  pinnacle:"Pinnacle",circasports:"Circa Sports"};
const input=process.argv[2];
if(!input)throw Error("Specify an offline tick archive directory");
const read=<T>(name:string):T[]=>JSON.parse(readFileSync(join(input,name),"utf8"));
const games=new Map<string,Game>(),history=new Map<string,Stream[]>();
for(const name of ["sample.json","todo.json","todo_nfl.json"]){
  for(const g of read<Game>(name)){
    const prior=games.get(g.id);
    if(prior&&(["lg","away","home","start","hs","as"] as const).some(k=>prior[k]!==g[k]))throw Error("Conflicting fixture");
    games.set(g.id,g);
  }
}
for(const name of readdirSync(input).filter(n=>/^hist_.*\.json$/.test(n)).sort()){
  for(const h of read<History>(name)){
    if(history.has(h.id))throw Error("Duplicate fixture history");
    history.set(h.id,(h.odds??[]).filter(s=>s.m==="moneyline"));
  }
}

function quote(g:Game,streams:Stream[],book:string,at:number):Quote|null{
  function leg(name:string){
    const rows=streams.filter(s=>s.n===name&&s.b===books[book]);
    if(rows.length!==1)return null;
    // Inspect the last state first. Never roll back through a suspension,
    // a null price or two contradictory updates in the same second.
    const ticks=rows[0].e.filter(x=>x[0]*1000<=at).sort((a,b)=>b[0]-a[0]);
    const t=ticks[0];
    if(!t||t[3]||t[2]!=null||!validPrice(t[1])||at-t[0]*1000>30*minute||
      ticks.some(x=>x[0]===t[0]&&(x[1]!==t[1]||x[2]!=null||x[3])))return null;
    return {p:t[1],ts:t[0]*1000};
  }
  const h=leg(g.home),a=leg(g.away);
  if(!h||!a)return null;
  const x=1/decimal(h.p),total=x+1/decimal(a.p);
  if(total<.99999||total>1.12)return null;
  return {book,home:h.p,away:a.p,updated:iso(Math.min(h.ts,a.ts)),fair:x/total};
}
function reference(g:Game,streams:Stream[],at:number,after=0){
  const p=quote(g,streams,"pinnacle",at),c=quote(g,streams,"circasports",at);
  return p&&c&&[p,c].every(x=>Date.parse(x.updated)>after)?(p.fair+c.fair)/2:null;
}
for(const sport of ["nfl","nba"]){
  const seen=new Set<string>();
  const rows:Sample[]=[];
  let available=0,withTicks=0;
  for(const [id,streams] of history){
    const g=games.get(id);
    if(!g||g.lg!==sport||![g.hs,g.as].every(Number.isInteger))continue;
    available++;
    const key=identity({...g,sport})?.exposure;
    if(!key||seen.has(key))throw Error("Unresolved or duplicate game: "+id);
    seen.add(key);
    const start=Date.parse(g.start),at=start-30*minute,closeAt=start-5*minute;
    if(!streams.some(s=>s.e.some(t=>t[0]*1000<=at)))continue;
    withTicks++;
    const retail=["draftkings","fanduel","betmgm"].map(b=>quote(g,streams,b,at)).filter((q):q is Quote=>q!=null);
    const offer=retailMarket(retail);
    if(!offer)continue;
    const {best,side,price,market}=offer;
    const selected=(p:number|null)=>p==null?null:side==="home"?p:1-p;
    const p=selected(reference(g,streams,at));
    const close=selected(reference(g,streams,closeAt,at));
    // Use the score only after selection. Ties return stake.
    const grade=g.hs===g.as?"push":(g.hs>g.as)===(side==="home")?"won":"lost";
    rows.push({id,event:id,market:"ml",matchup:g.away+" @ "+g.home,sport,side,gameTime:g.start,at:iso(at),
      book:best.book,price,grade,risk:1,marketP:selected(market),p,close,closeAt:iso(closeAt)});
  }
  const paired=rows.filter(x=>x.p!=null);
  const test=paired.filter(x=>x.p!>.5&&priceCheck(x.price,x.p).clears);
  const report=(which:string,group:Sample[])=>{
    const {games,w,l,push,rate,risk,units,roi,drawdown,worse,roiLow,closes,clv,brier,pairedBrierGain}=metrics(group);
    console.log(JSON.stringify({sport,which,available,withTicks,games,w,l,push,rate,risk,units,roi,drawdown,worse,roiLow,closes,clv,brier,pairedBrierGain}));
  };
  report("three-book favorite",rows);
  report("same games with sharp prices",paired);
  report("sharp price hurdle only",test);
}
