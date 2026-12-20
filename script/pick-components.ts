// Component checks only. No inferred weather, confirmed starters, price
// timestamps, purchases or hypothetical returns without an archived price.
import {readFileSync} from "node:fs";
import {matchupPoints,nbaProbability,playerKey,scheduleLoad,volumeRates} from "../server/pick-models";
import {central,clubKey} from "../server/pick-identity";
import {decimal,priceCheck,validPrice} from "../shared/ticket-guidance";
type Pass={year:number;week:number;game:string;player:string;team:string;opponent:string;
  prior:{value:number;opportunities:number}[];actual:number};
type Side={offense:number;defense:number;pace:number;days:number[];absent:number;actual:number};
type Price={line:number|null;first:number;second:number;won:boolean};
type Game={year:number;day:string;home:Side;away:Side;prices:Partial<Record<"ml"|"total",Price>>};
const {qb,nba}:{qb:Pass[];nba:Game[]}=JSON.parse(readFileSync(0,"utf8"));
const mean=(x:number[])=>x.length?x.reduce((s,n)=>s+n,0)/x.length:null;
const mae=(rows:{actual:number;estimate:number}[])=>mean(rows.map(r=>Math.abs(r.actual-r.estimate)));
const passing=qb.map(r=>{
  const v=volumeRates(r.prior);
  return {...r,season:v.season,last:v.last5,estimate:v.opportunities*v.efficiency};
});
for(const year of [2024,2025,2026,"all"]){
  const rows=passing.filter(x=>(year==="all"||x.year===year)&&(x.year!==2026||x.week<=14));
  console.log({year,appearances:rows.length,seasonMAE:mae(rows.map(r=>({...r,estimate:r.season}))),
    lastFiveMAE:mae(rows.map(r=>({...r,estimate:r.last}))),usageMAE:mae(rows)});
}
for(const year of [2025,2026,"all"]){
  const rows=nba.filter(x=>year==="all"||x.year===year);
  for(const adjust of [false,true]){
    const form=(r:Side)=>({pace:r.pace,offense:r.offense,defense:r.defense,
      fatigue:scheduleLoad(r.days),absent:adjust?r.absent:0,change:0});
    const bets=rows.map(({home:h,away:a,prices,day})=>{
      const {margin,total}=matchupPoints(form(h),form(a),false);
      return {margin,total,day,prices,y:h.actual-a.actual,z:h.actual+a.actual};
    });
    console.log({endingYear:year,absenceAdjustment:adjust,games:bets.length,
      marginMAE:mae(bets.map(x=>({actual:x.y,estimate:x.margin}))),
      totalMAE:mae(bets.map(x=>({actual:x.z,estimate:x.total})))});
    for(const market of ["ml","total"] as const){
      // One book has no three-way consensus and no execution timestamp.
      // Check every matched price, then separately the favorite-only screen.
      let conflicts=0;
      const paired=bets.flatMap(x=>{
        const q=x.prices[market];
        if(!q||!validPrice(q.first)||!validPrice(q.second))return [];
        const a=1/decimal(q.first),b=1/decimal(q.second);
        if(a+b<.99999||a+b>1.12)return [];
        const p=nbaProbability(x.margin,x.total,q.line),book=a/(a+b);
        const first=book>.5,odds=first?q.first:q.second,probability=first?p:1-p;
        const test=book!==.5&&probability>.5&&priceCheck(odds,probability).clears;
        const won=q.line===null?x.y>0:x.z>q.line;
        if(won!==q.won){conflicts++;return [];}
        return [{day:x.day,modelLoss:(p-Number(won))**2,marketLoss:(book-Number(won))**2,
          test,hit:first===won,net:first===won?decimal(odds)-1:-1}];
      });
      if(!paired.length)continue;
      const sample=paired.filter(x=>x.test),units=sample.reduce((u,x)=>u+x.net,0);
      console.log({endingYear:year,absenceAdjustment:adjust,market,archive:"single book, no entry time",
        from:paired[0].day,through:paired.at(-1)!.day,matched:paired.length,conflicts,
        brier:mean(paired.map(x=>x.modelLoss)),bookBrier:mean(paired.map(x=>x.marketLoss)),
        favoritesAt2pct:sample.length,w:sample.filter(x=>x.hit).length,units,roi:sample.length?units/sample.length:null});
    }
  }
}

// Optional: compare directions at actual saved passing lines. A player,
// opponent, team, and Central game day must unambiguously identify one row.
const [schedule,...files]=process.argv.slice(2);
if(schedule&&files.length){
  const dates=new Map(readFileSync(schedule,"utf8").trim().split(/\r?\n/).slice(1).map(s=>{
    const [game,,,,day]=s.split(",");
    return [game,day] as const;
  }));
  const records=files.flatMap(path=>{
    const q=JSON.parse(readFileSync(path,"utf8"));
    return (q.props??q.rows).map((r:any)=>({...r,loggedAt:r.loggedAt??q.cachedAt}));
  }).filter(r=>r.market==="Pass Yds O/U"&&r.onDraftKings!==false&&r.line%1===.5&&
    Date.parse(r.loggedAt)<Date.parse(r.gameTime)&&["Over","Under"].includes(r.pickSide))
    .sort((a,b)=>Date.parse(a.loggedAt)-Date.parse(b.loggedAt));
  const key=(code:string)=>clubKey("nfl",code);
  const seen=new Set<string>();
  let old=0,usage=0;
  for(const r of records){
    const match=passing.filter(x=>key(r.team)&&key(r.opponent)&&key(x.team)===key(r.team)&&key(x.opponent)===key(r.opponent)&&
      playerKey(x.player)===playerKey(r.playerName)&&dates.get(x.game)===central(Date.parse(r.gameTime)));
    if(match.length!==1)continue;
    const x=match[0],id=x.game+"|"+x.player;
    if(seen.has(id))continue;
    seen.add(id);
    if(r.actual!=null&&r.actual!==x.actual)throw Error("Conflicting game grade");
    if((r.pickSide==="Over")===(x.actual>r.line))old++;
    if((x.estimate>r.line)===(x.actual>r.line))usage++;
  }
  console.log({lineRows:records.length,pairedLines:seen.size,originalCorrect:old,usageOnlyCorrect:usage,profit:null});
}
