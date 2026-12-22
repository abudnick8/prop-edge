import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {join} from "node:path";
import {parseSavantCsv} from "../server/savant-statcast.ts";
import {firstLineRows,PROP_HELD_TRACKING} from "../shared/nfl-prop-rules.ts";
import {decimal,validPrice} from "../shared/ticket-guidance.ts";
import {pair,targets,value} from "../server/edge-study.ts";
import {stats} from "./phase-d2-nhl.mjs";
const [dir,props]=process.argv.slice(2);
const read=f=>{
  const b=readFileSync(f);
  console.log(f,createHash("sha256").update(b).digest("hex"));
  return b.toString();
};
const cost=a=>1/decimal(a);
const result=(date,win,p)=>({date,win,p,net:win?1/p-1:-1,stress:win?1/Math.min(1,p+.02)-1:-1});
function show(name,rows){
  const s=stats(rows);
  console.log(name,s.w,s.n-s.w,...[s.hit,s.be,s.units,s.stress].map(x=>x==null?"NA":x.toFixed(4)));
}
for(const [sport,line] of Object.entries(targets)){
  const rows=parseSavantCsv(read(join(dir,sport.toLowerCase()+"_lines.csv")))
    .filter(g=>g.sport===sport.toLowerCase()&&g.season_type==="reg");
  const key=r=>[r.date,r.home,r.away].join("|");
  const counts=new Map();
  for(const r of rows)counts.set(key(r),(counts.get(key(r))??0)+1);
  for(const [lo,hi] of [[2018,2021],[2022,2023],[2024,2026]]){
    const e=[],f=[],capped=[];
    let eligible=0;
    for(const r of rows){
      if(+r.season<lo||+r.season>hi||counts.get(key(r))!==1||
        ![r.home_score,r.away_score].every(s=>/^\d+$/.test(s)))continue;
      const margin=+r.home_score- +r.away_score;
      const [h,a,oh,oa,sh,sa]=[r.ml_close_home,r.ml_close_away,r.ml_open_home,r.ml_open_away,
        r.spread_close_price_home,r.spread_close_price_away].map(Number);
      if(margin!==0&&r.ml_close_suspect!=="True"&&pair(h,a)&&pair(oh,oa)&&
        (cost(h)-cost(a))*(cost(oh)-cost(oa))>0){
        eligible++;
        const p=Math.max(cost(h),cost(a)),estimated=Math.max(cost(oh),cost(oa))/(cost(oh)+cost(oa));
        if(value(estimated,p)===null)e.push(result(r.date,(cost(h)>cost(a)?margin:-margin)>0,p));
      }
      if(Math.abs(+r.spread_close_home)!==line||!pair(sh,sa))continue;
      const home=+r.spread_close_home>0,p=cost(home?sh:sa);
      if(p<=cost(home?sa:sh))continue;
      const x=result(r.date,(home?margin:-margin)+line>0,p);
      f.push(x);if(p<=.70)capped.push(x);
    }
    console.log(sport,lo,eligible);
    show("E-open",e);show("F-listed",f);show("F-cap",capped);
  }
}
const raw=JSON.parse(read(props)).recent;
const first=firstLineRows(raw).filter(r=>Date.parse(r.loggedAt)<Date.parse(r.gameTime)&&
  Date.parse(r.gradedAt)>=Date.parse(r.gameTime)&&["win","loss"].includes(r.result)&&validPrice(r.priceAmerican));
const convert=r=>result(r.gameTime.slice(0,10),r.result==="win",cost(r.priceAmerican));
show("priced props",first.map(convert));
show("F-prop",first.filter(r=>r.onDraftKings===true&&!PROP_HELD_TRACKING.includes(r.market+"|"+r.pickSide)&&
  Number.isFinite(r.modelPct)&&value(r.modelPct/100,cost(r.priceAmerican))===null).map(convert));
show("F-prop favorite",first.filter(r=>r.onDraftKings===true&&r.bookPct>50&&r.bookPct<100&&
  !PROP_HELD_TRACKING.includes(r.market+"|"+r.pickSide)&&Number.isFinite(r.modelPct)&&
  value(r.modelPct/100,cost(r.priceAmerican))===null).map(convert));
