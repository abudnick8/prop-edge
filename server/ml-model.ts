import type { Fixture, Side } from "./ml-evidence";
import archive from "./data/ml-history.json";
import { club, decimal, iso, minute, priceCheck, validPrice } from "./ml-pricing";

export const version="pregame-v1";
export const modelVersion=(sport:string)=>sport==="nhl"?"nhl-form-v1":version;
export type Quote={book:string;home:number;away:number;updated:string;fair:number};
export type Reports={at:string;out:number|null;uncertain:number|null;players:{name:string;status:string;date:string;minutes:number|null}[]};
export type Inputs={margin:number|null;rest:number|null;home:Reports|null;away:Reports|null;
  official?:{id:string;start:string;venue:string|null;neutral:boolean|null};
  checked:string;stop:string|null;sleeperAt?:string|null;hockey?:{id:number;away:string|null;home:string|null}};
export type Split={source:string;providerTime:string|null;received:string;tickets:number;money:number;awayTickets:number;awayMoney:number};
export const strategies=["market","calibrated","form","news","sharp","split","combined","agreement"] as const;
export type Strategy=typeof strategies[number];
const retail=new Set(["draftkings","fanduel","betmgm","williamhill_us","betrivers"]);
export const fresh=(value:string|null|undefined,now:number,ttl:number)=>!!value && Date.parse(value)<=now && now-Date.parse(value)<=ttl*minute;
export function quotes(game:Fixture,books:any[],captured:number,now:number) {
  const result:Quote[]=[];
  if(!(captured<=now && now-captured<=10*minute && Date.parse(game.start)>now))return result;
  for(const b of books){
    if(!b.key || books.filter(x=>x.key===b.key).length!==1)continue;
    const list=b.markets?.filter((x:any)=>x.key==="h2h");
    if(list?.length!==1)continue;
    const m=list[0], updated=m.lastUpdate??b.lastUpdate;
    if(m.outcomes?.length!==2|| !fresh(updated,now,30) || Date.parse(updated)>captured)continue;
    const read=(team:string)=>m.outcomes.find((o:any)=>o.point==null && club(o.name)===club(team))?.price;
    const home=read(game.home),away=read(game.away);
    if(!validPrice(home)||!validPrice(away))continue;
    const sum=1/decimal(home)+1/decimal(away);
    if(sum<.99999||sum>1.12)continue;
    result.push({book:b.key,updated,home,away,fair:1/decimal(home)/sum});
  }
  return result;
}
export function median(numbers:number[]){
  if(!numbers.length)return null;
  const a=numbers.slice().sort((a,b)=>a-b);
  return (a[Math.floor(a.length/2)]+a[Math.floor((a.length-1)/2)])/2;
}
export function retailMarket(books:Quote[]){
  const offers=books.filter(b=>retail.has(b.book));
  const all=median(offers.map(b=>b.fair));
  if(offers.length<3||all==null||Math.abs(all-.5)<1e-8)return null;
  const side:Side=all>.5?"home":"away";
  const best=offers.slice().sort((a,b)=>decimal(b[side])-decimal(a[side])||a.book.localeCompare(b.book))[0];
  const market=median(offers.filter(b=>b!==best).map(b=>b.fair))!;
  if((market-.5)*(all-.5)<=0 || (best.fair-.5)*(all-.5)<=0)return null;
  return {market,best,side,price:best[side]};
}
// Fitted home-logit offsets, exported in original units. See docs/moneyline-trial.md.
const weights={
  nba:{calibrated:[.000930253,-.006516948],form:[.006673461,-.022119889,.002371563,-.025029260],
    news:[.012094212,-.036073720,.002953023,-.027733032,-.000559761,-.002323856],
    split:[-.011621992,-.075541452,.002792727,-.028470322,.000506821,-.004806864],
    combined:[-.006805148,-.093413007,.003246951,-.031046856,-.000495582,-.002318279,.000693158,-.004728837]},
  nfl:{calibrated:[-.019730078,.027339332],form:[-.040227953,.120358920,-.015245996,.001287089],
    split:[-.020559128,.112251071,-.016475205,.002766022,.001273510,.003607235]}
};
export function adjust(market:number,weights:number[],features:number[]){
  const z=Math.log(market/(1-market)),x=[1,z,...features];
  if(x.length!==weights.length||!x.every(Number.isFinite))return null;
  return 1/(1+Math.exp(-weights.reduce((acc,w,i)=>acc+w*x[i],z)));
}
export function compare(game:Fixture,books:Quote[],signals:Inputs|null,split:Split|null,conflict:boolean,now:number){
  const hockey=game.sport==="nhl";
  if(!hockey&&game.sport!=="nba"&&game.sport!=="nfl")throw Error("No pregame-v1 model for this league");
  const offer=retailMarket(books),side=offer?.side??null,base=offer?.market??null,price=offer?.price??null;
  const nba=game.sport==="nba", w=nba?weights.nba:weights.nfl;
  const sharpPair=["pinnacle","circasports"].map(key=>books.find(b=>b.book===key));
  const sharp=sharpPair.every(Boolean)?median(sharpPair.map(b=>b!.fair)):null;
  const team=signals?.margin!=null && signals.rest!=null?[signals.margin,signals.rest]:null;
  const h=signals?.home,a=signals?.away;
  const news=h?.out!=null && a?.out!=null && h.uncertain!=null && a.uncertain!=null ? [h.out-a.out,h.uncertain-a.uncertain]:null;
  const publicData=split?.source==="Playbook" && [split.tickets,split.money,split.awayTickets,split.awayMoney].every(x=>Number.isFinite(x)&&x>=0&&x<=100)
    && Math.abs(split.tickets+split.awayTickets-100)<=1 && Math.abs(split.money+split.awayMoney-100)<=1
    && fresh(split.providerTime,now,30) && fresh(split.received,now,30)
    && Date.parse(split.providerTime!)<=Date.parse(split.received)?[split.tickets-50,split.money-split.tickets]:null;
  const reason=conflict?"Conflicting sides or game identities":!offer?"No clear favorite with three fresh two-sided retail quotes":
    !signals || !fresh(signals.checked,now,10)?"Fresh team and player checks unavailable":
    signals.stop || (!h||!a||![h,a].every(x=>fresh(x.at,now,nba?24*60:72*60))?"Missing or stale injury report":null);
  const prob=(p:number|null)=>p==null||!side?null:side==="home"?p:1-p;
  const forecast=(name:Strategy,scenario?:number[])=>{
    if(base==null)return null;
    if(name==="market")return base;
    if(hockey){
      if(name==="sharp")return sharp;
      if(!team||name==="calibrated")return null;
      const [bias,margin,rest]=archive.hockey.weights;
      return adjust(base,[bias,0,margin,rest],team);
    }
    if(name==="calibrated")return adjust(base,w.calibrated,[]);
    if(name==="sharp")return sharp;
    if(!team)return null;
    if(name==="form"||(!nba && name==="news"))return adjust(base,w.form,team);
    if(name==="split"||!nba)return publicData?adjust(base,w.split,[...team,...publicData]):null;
    if(!news)return null;
    const features=[...team,...(scenario??news)];
    if(name==="news")return adjust(base,weights.nba.news,features);
    return publicData?adjust(base,weights.nba.combined,[...features,...publicData]):null;
  };
  const rows=strategies.map(strategy=>{
    const p=prob(forecast(strategy)),check=priceCheck(price,p);
    const usesNews=["news","combined","agreement"].includes(strategy);
    const cases=nba&&usesNews&&news&&h&&a&&p!=null?
      [0,h.uncertain!,-a.uncertain!,news[1]].map(change=>prob(forecast(strategy,[news[0]+change,0]))!):[];
    const missing=strategy==="sharp"&&sharp==null?"Both sharp books required":
      !team&&!["market","calibrated","sharp"].includes(strategy)?"Prior game data missing":
      nba&&usesNews&&!news?"Rotation minutes unavailable":
      ["split","combined","agreement"].includes(strategy)&&!publicData?"No fresh timestamped moneyline split":
      strategy==="agreement"&&sharp==null?"Both sharp books required":null;
    const goalie=hockey&&(!signals?.hockey?.home||!signals.hockey.away)?"Starting goalies not confirmed":null;
    const blocker=reason||goalie||missing||(!p?"Forecast unavailable":null);
    const objection=hockey&&["combined","agreement","split"].includes(strategy)&&publicData&&
      (side==="home"?publicData[1]<=0:split!.awayMoney<=split!.awayTickets)?"No positive money gap":
      cases.some(n=>priceCheck(price,n).clears!==check.clears)?"Player status changes the decision":
      strategy==="agreement"&&!priceCheck(price,prob(sharp)).clears?"Sharp books do not confirm the price":
      p!=null&&p<=.5?"Forecast does not favor the market favorite":!check.clears?"Expected return below 2%":null;
    return {strategy,p,...check,eligible:!blocker,action:!blocker&&!objection?"BET" as const:"PASS" as const,
      reason:blocker||objection||"Favorite clears the 2% return test",range:cases.length?[Math.min(...cases),Math.max(...cases)]:null};
  });
  return {version:modelVersion(game.sport),market:prob(base),sharp:prob(sharp),side,price,book:offer?.best.book??null,books,signals,split,rows,at:iso(now)};
}
export type Comparison=ReturnType<typeof compare>;
