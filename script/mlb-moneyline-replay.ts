// Run with node --import tsx script/mlb-moneyline-replay.ts /path/to/mlb-odds.json
// The archive is not redistributed. No closing price, same-day result,
// postgame starter, current lineup or retrospectively reconstructed split is an input.
import {readFileSync} from "node:fs";
import {adjust,retailMarket,type Quote} from "../server/ml-model";
import {club,decimal,priceCheck,validPrice} from "../server/ml-pricing";
import {baseballForm,type Final} from "../server/mlb-trial-form";

const archive=JSON.parse(readFileSync(process.argv[2],"utf8"));
const examples:{season:number;x:number[];y:number;side:string;price:number;market:number}[]=[];
for(const year of [2021,2022,2023]){
  const url="https://statsapi.mlb.com/api/v1/schedule?sportId=1&season="+year+
    "&gameType=R&fields=dates,games,gamePk,officialDate,gameType,doubleHeader,teams,home,away,score,team,name,id,status,detailedState,resumedFrom,resumeDate";
  const local=process.argv[3];
  const raw:any[]=local?JSON.parse(readFileSync(local+"/"+year+".json","utf8")):
    (await (await fetch(url)).json()).dates.flatMap((d:any)=>d.games).filter((g:any)=>g.status.detailedState==="Final"&&
      !g.resumedFrom&&!g.resumeDate&&g.gameType==="R").map((g:any)=>[g.officialDate,g.gamePk,g.doubleHeader,
      g.teams.home.team.name,g.teams.away.team.name,g.teams.home.score,g.teams.away.score]);
  const results:Final[]=raw.filter(r=>r[2]==="N").map(([day,id,_,home,away,h,a])=>({day,id,home,away,h,a}));
  for(const g of results){
    const matching=(archive[g.day]??[]).filter((e:any)=>e.gameView?.gameType==="R" &&
      club(e.gameView.homeTeam.fullName)===club(g.home)&&club(e.gameView.awayTeam.fullName)===club(g.away));
    if(matching.length!==1||matching[0].gameView.homeTeamScore!==g.h||matching[0].gameView.awayTeamScore!==g.a)continue;
    const books:Quote[]=[];
    for(const m of matching[0].odds.moneyline??[]){
      const home=m.openingLine?.homeOdds,away=m.openingLine?.awayOdds;
      if(!validPrice(home)||!validPrice(away))continue;
      const sum=1/decimal(home)+1/decimal(away);
      if(sum<1||sum>1.12)continue;
      books.push({book:m.sportsbook==="caesars"?"williamhill_us":m.sportsbook,home,away,fair:1/decimal(home)/sum,updated:""});
    }
    const offer=retailMarket(books),form=baseballForm(results,g.day,g.home,g.away);
    if(!offer||!form||new Set(books.map(b=>b.book)).size!==books.length)continue;
    const {market,price,side}=offer;
    examples.push({season:year,x:[1,Math.log(market/(1-market)),form.margin,form.rest],market,price,side,y:Number(g.h>g.a)});
  }
}
// Logistic offset from the independent market price. Four coefficients,
// fitted once on 2021 and 2022, with 2023 held out.
const train=examples.filter(e=>e.season<2023),test=examples.filter(e=>e.season===2023);
const coef=[0,0,0,0];
for(let step=0;step<1200;step++){
  const grad=[0,0,0,0];
  for(const e of train){
    const p=adjust(e.market,coef,e.x.slice(2))!;
    grad.forEach((_,j)=>grad[j]+=(e.y-p)*e.x[j]);
  }
  coef.forEach((_,j)=>coef[j]+=.1*grad[j]/train.length);
}
console.log({train:train.length,holdout:test.length,coef});
for(const model of ["market","baseball"]){
  let n=0,w=0,units=0,brier=0,loss=0,allWins=0,allUnits=0;
  for(const e of test){
    const home=model==="market"?e.market:adjust(e.market,coef,e.x.slice(2))!;
    const p=e.side==="home"?home:1-home, win=e.side==="home"?e.y:1-e.y;
    brier+=(p-win)**2;loss-=Math.log(win?p:1-p);
    const net=win?decimal(e.price)-1:-1;
    allWins+=win;allUnits+=net;
    if(p<=.5||!priceCheck(e.price,p).clears)continue;
    n++;w+=win;units+=net;
  }
  console.log({model,allWins,allUnits,n,w,units,brier:brier/test.length,logLoss:loss/test.length});
}
