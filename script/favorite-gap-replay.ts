// Descriptive replay only. One BetMGM snapshot per game, not a timed entry.
import {readFileSync} from "node:fs";
import {parseSavantCsv} from "../server/savant-statcast";
import {decimal,validPrice} from "../server/ml-pricing";
import {positiveGap} from "../server/ml-favorite-edge";

for(const path of process.argv.slice(2)){
  const rows=parseSavantCsv(readFileSync(path,"utf8"));
  const ids=new Set<string>(),duplicates=new Set<string>();
  for(const row of rows){
    if(ids.has(row.game_id))duplicates.add(row.game_id);
    ids.add(row.game_id);
  }
  const sample=rows.flatMap(r=>{
    if(!r.game_id||duplicates.has(r.game_id)||!/^20\d\d-/.test(r.game_date))return [];
    const sides=["home","away"].map(side=>{
      const field=(name:string)=>r["money_"+side+"_"+name];
      const num=(name:string)=>field(name)?.trim()?Number(field(name)):NaN;
      return {price:num("odds"),money:num("stake_percentage"),tickets:num("wager_percentage"),won:field("won")};
    });
    if(!sides.every(s=>validPrice(s.price)&&[s.money,s.tickets].every(x=>x>=0&&x<=100)&&
      ["True","False"].includes(s.won))||sides[0].won===sides[1].won||
      ["money","tickets"].some(k=>Math.abs(sides[0][k as "money"|"tickets"]+sides[1][k as "money"|"tickets"]-100)>1))return [];
    const [f,d]=sides.sort((a,b)=>decimal(a.price)-decimal(b.price));
    if(decimal(f.price)===decimal(d.price))return [];
    return [{gap:positiveGap(f.money,f.tickets),profit:f.won==="True"?decimal(f.price)-1:-1,date:r.game_date.slice(0,10)}];
  }).sort((a,b)=>a.date.localeCompare(b.date));
  if(!sample.length)throw Error("No valid moneylines");
  console.log(path,sample[0].date,sample.at(-1)!.date);
  for(const gap of [null,true,false]){
    const picks=sample.filter(x=>gap==null||x.gap===gap);
    const units=picks.reduce((s,p)=>s+p.profit,0),w=picks.filter(p=>p.profit>0).length;
    console.log({gap,n:picks.length,w,l:picks.length-w,win:(100*w/picks.length).toFixed(2),
      units:units.toFixed(2),roi:(100*units/picks.length).toFixed(2)});
  }
}
