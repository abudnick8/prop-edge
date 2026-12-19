// Offline only. Publish aggregate research, never a synthetic pregame event.
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {parseSavantCsv} from "../server/savant-statcast";
import {decimal,validPrice,priceCheck} from "../server/ml-pricing";
import {positiveGap} from "../server/ml-favorite-edge";
const [nba,nfl,nhl,mlb,lines]=process.argv.slice(2);
const files=[nba,nfl,nhl,mlb,lines].map(path=>readFileSync(path,"utf8"));
type Pick={date:string;price:number;win:boolean;gap:boolean};
function stats(rows:Pick[]){
  if(!rows.length)throw Error("Empty sample");
  const dates=rows.map(x=>x.date).sort(),w=rows.filter(x=>x.win).length;
  const units=rows.reduce((n,x)=>n+(x.win?decimal(x.price)-1:-1),0);
  return {from:dates[0],to:dates.at(-1),w,l:rows.length-w,units:+units.toFixed(3)};
}
function duplicates(xs:string[]){
  const ids=new Set<string>(),bad=new Set<string>();
  for(const x of xs){if(ids.has(x))bad.add(x);ids.add(x);}
  return bad;
}
function replay(raw:string,sport:string){
  const mgm=sport==="nba"||sport==="nfl";
  const rows:any[]=mgm?parseSavantCsv(raw):JSON.parse(raw).games;
  const id=(x:any)=>String(mgm?x.game_id:x.id);
  const bad=duplicates(rows.map(id));
  const fixture=(x:any)=>[x.d,x.at,x.ht].join("|");
  const ambiguous=mgm?new Set():duplicates(rows.map(fixture));
  const sample:Pick[]=[];
  for(const x of rows){
    if(!id(x)||id(x)==="undefined"||bad.has(id(x)))continue;
    const date=mgm?x.game_date.slice(0,10):String(x.d).replace(/^(....)(..)(..)$/,"$1-$2-$3");
    if(!/^20\d\d-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date)))continue;
    if(sport==="nhl"&&date<"2024-10-08")continue; // overseas opener overlaps preseason
    if(!mgm&&(x.lg!==sport||!x.at||!x.ht||x.at===x.ht||ambiguous.has(fixture(x))||
      ![x.ap,x.hp].every(v=>Number.isInteger(v)&&v>=0)||x.ap===x.hp||!x.ml))continue;
    const sides=["away","home"].map((k,i)=>{
      const field=(n:string)=>x["money_"+k+"_"+n];
      const num=(n:string)=>field(n)?.trim()?Number(field(n)):NaN;
      return mgm?{price:num("odds"),money:num("stake_percentage"),tickets:num("wager_percentage"),
        won:field("won")==="True"?true:field("won")==="False"?false:null}:
        {price:x.ml[2+i],tickets:x.ml[4+i],money:x.ml[7+i],won:i?x.hp>x.ap:x.ap>x.hp};
    });
    if(!sides.every(s=>validPrice(s.price)&&s.won!=null&&[s.money,s.tickets].every(v=>Number.isFinite(v)&&v>=0&&v<=100))||
      sides[0].won===sides[1].won||(["money","tickets"] as const).some(k=>Math.abs(sides[0][k]+sides[1][k]-100)>1))continue;
    const [f,d]=sides.sort((a,b)=>decimal(a.price)-decimal(b.price));
    if(decimal(f.price)===decimal(d.price))continue;
    sample.push({date,price:f.price,win:f.won!,gap:positiveGap(f.money,f.tickets)});
  }
  return {market:stats(sample),gap:stats(sample.filter(x=>x.gap))};
}
// Fixed market logit offset plus home intercept, last-ten goal margin and days of rest.
const games=parseSavantCsv(files[4]).filter(r=>r.season_type==="reg"&&+r.season<=2025&&
  !(+r.season===2024&&r.date<"2024-10-08")&&!(+r.season===2025&&r.date<"2025-10-07")).sort((a,b)=>a.date.localeCompare(b.date));
const history=new Map<string,{day:number;diff:number}[]>();
const rows:{x:number[];offset:number;home:boolean;fav:boolean;price:number;date:string;train:boolean}[]=[];
for(const r of games){
  const day=Date.parse(r.date)/86400000;
  if(!r.home_score||!r.away_score||!Number.isInteger(day))continue;
  const diff=+r.home_score- +r.away_score;
  if(!diff||!Number.isInteger(diff))continue;
  const features=[r.home,r.away].map((name,i)=>{
    const key=r.season+":"+name;
    const before=(history.get(key)??[]).filter(x=>x.day<day).slice(-10);
    history.set(key,[...before,{day,diff:i?-diff:diff}]);
    return before.length===10?[before.reduce((a,b)=>a+b.diff,0)/10,Math.min(4,day-before[9].day)]:null;
  });
  const [h,a]=features,ph=+r.ml_close_home,pa=+r.ml_close_away;
  if(!h||!a||!validPrice(ph)||!validPrice(pa)||r.ml_close_suspect!=="False")continue;
  const hp=1/decimal(ph),ap=1/decimal(pa);
  if(hp===ap||hp+ap<1||hp+ap>1.12)continue;
  rows.push({x:[1,h[0]-a[0],h[1]-a[1]],offset:Math.log(hp/ap),home:diff>0,fav:hp>ap,
    price:hp>ap?ph:pa,date:r.date,train:+r.season<=2023});
}
const train=rows.filter(r=>r.train),weights=[0,0,0];
const predict=(r:typeof rows[number])=>1/(1+Math.exp(-r.offset-r.x.reduce((z,v,i)=>z+v*weights[i],0)));
for(let step=0;step<200;step++){
  const grad=[0,0,0];
  for(const r of train){
    const err=Number(r.home)-predict(r);
    r.x.forEach((v,i)=>grad[i]+=v*err);
  }
  grad.forEach((v,i)=>weights[i]+=v/train.length);
}
const test=rows.filter(r=>!r.train).map(r=>({date:r.date,price:r.price,win:r.fav===r.home,gap:false,
  clears:priceCheck(r.price,r.fav?predict(r):1-predict(r)).clears}));
console.log(JSON.stringify({hashes:files.map(s=>createHash("sha256").update(s).digest("hex")),
  leagues:Object.fromEntries(["nba","nfl","nhl","mlb"].map((s,i)=>[s,replay(files[i],s)])),
  hockey:{weights,training:train.length,baseline:stats(test),form:stats(test.filter(x=>x.clears))}},null,2));
