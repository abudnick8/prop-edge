import {americanOrNull,consensus,impliedProb,medianPrice,nflGradeSpread,payout,
  quotesFromOddsApi,RETAIL_BOOKS,summarize,type Grade} from "./lead-rules";

export const tests={
  NFL_LATE_MOVE:{
    name:"NFL late spread move",description:"Follow a move of at least half a point from the day before kickoff to the close.",
    backtest:"Backtest 2017 to 2022: 288-250-10 (53.5%), +3.0% and +5.2% in the two periods, about zero at a slightly worse price. Failed the test."
  },
  NBA_VS_B2B:{
    name:"NBA rested team",description:"When only one team played yesterday, track the other team to win at the morning price.",
    backtest:"Backtest 2021 to 2023: 345-243 (58.7%), +10.4% in the first period, -1.3% in the later one. Failed the test."
  }
};
export type Rule=keyof typeof tests;
export const notRunning=[
  "Favorite limit order 2 cents lower: needs Robinhood venue trade files, which the app may not store.",
  "NHL shot quality rule: its data source is non-commercial.",
  "NBA high-price prop rule: no allowed live prop price source.",
  "NFL Under against a stingy defense: no allowed price source for the No side."
];
export type QuoteRow={home_team:string;away_team:string;bookmakers:any[]};
export type Side="home"|"away";
export function moneyline(r:QuoteRow){
  const pairs=new Map<string,{home:number;away:number}>();
  for(const b of r.bookmakers){
    const m=b?.markets?.find((x:any)=>x.key==="h2h");
    if(!b?.key||pairs.has(b.key)||m?.outcomes?.length!==2)continue;
    const price=(name:string)=>americanOrNull(m.outcomes.find((o:any)=>o.name===name)?.price);
    const home=price(r.home_team),away=price(r.away_team);
    if(home!==null&&away!==null)pairs.set(b.key,{home,away});
  }
  const values=Array.from(pairs.values());
  const home=medianPrice(values.map(x=>x.home)),away=medianPrice(values.map(x=>x.away));
  const homePct=home&&away?100*impliedProb(home)/(impliedProb(home)+impliedProb(away)):null;
  return {home,away,homePct,books:pairs.size};
}
export function homeSpread(r:QuoteRow){
  const c=consensus(quotesFromOddsApi(r.bookmakers,"spreads",r.home_team),lines=>lines[0]);
  return c.ok?c:null;
}
export type Entry={rule:Rule;side:Side;line:number|null;price:number;books:number;inputs:Record<string,unknown>};
export function lateMove(early:QuoteRow,close:QuoteRow,earlyMinutes:number,closeMinutes:number):Entry|null{
  if(!(earlyMinutes>=1320&&earlyMinutes<=1560&&closeMinutes>=5&&closeMinutes<=10))return null;
  const a=homeSpread(early),b=homeSpread(close);
  if(!a||!b)return null;
  // A split may only produce an entry if every pairing clears the
  // threshold in the same direction. Use the better handicap at close.
  const home=Math.max(...b.tiedLines)<=Math.min(...a.tiedLines)-0.5;
  if(!home&&Math.min(...b.tiedLines)<Math.max(...a.tiedLines)+0.5)return null;
  const side=home?"home":"away",line=home?Math.max(...b.tiedLines):-Math.min(...b.tiedLines);
  const prices=new Map<string,number>();
  for(const q of quotesFromOddsApi(close.bookmakers,"spreads",home?close.home_team:close.away_team)){
    if((RETAIL_BOOKS as readonly string[]).includes(q.book)&&q.line===line&&q.price!=null&&!prices.has(q.book))
      prices.set(q.book,q.price);
  }
  const price=medianPrice(Array.from(prices.values()));
  return price==null?null:{rule:"NFL_LATE_MOVE",side,line,price,books:prices.size,
    inputs:{earlyLines:a.tiedLines,closeLines:b.tiedLines,earlyMinutes,closeMinutes}};
}
export function restedTeam(r:QuoteRow,homePlayed:boolean,awayPlayed:boolean):Entry|null{
  if(homePlayed===awayPlayed)return null;
  const ml=moneyline(r),side=homePlayed?"away":"home",price=ml[side];
  if(ml.books<3||price==null||ml.homePct==null)return null;
  return {rule:"NBA_VS_B2B",side,price,line:null,books:ml.books,
    inputs:{homePlayed,awayPlayed,entryPct:side==="home"?ml.homePct:100-ml.homePct}};
}
export function paperGrade(p:Pick<Entry,"rule"|"side"|"line"|"price">,score:{away:number;home:number}|"void"):Grade{
  if(score==="void")return {outcome:"VOID",units:0};
  const gap=score.home-score.away;
  if(p.rule==="NFL_LATE_MOVE")return nflGradeSpread(p.side,p.side==="home"?-p.line!:p.line!,gap,p.price);
  const win=p.side==="home"?gap>0:gap<0;
  return win?{outcome:"WIN",units:Math.round(payout(p.price)*10000)/10000}:{outcome:"LOSS",units:-1};
}
export function paperStats(grades:(Grade&{clv:number|null})[]){
  const record=summarize(grades),n=record.decided;
  const values=grades.flatMap(g=>g.outcome!=="VOID"&&g.clv!=null?[g.clv]:[]);
  return {record,n,target:300,averageClv:values.length?values.reduce((a,b)=>a+b,0)/values.length:null,
    status:n>=200&&record.roi!=null&&record.roi< -0.05?"Retire":n>=300?"Review":"Collecting"};
}
export type TapePoint={checkpoint:string;label:string;capturedAt:string;minutesToStart:number;books:number;
  home:number|null;away:number|null;homePct:number|null;homeSpread:number|null};
export type TapeGame={eventId:string;sport:string;home:string;away:string;start:string;points:TapePoint[]};
export type PaperRow={id:string;away:string;home:string;start:string;side:Side;line:number|null;price:number;
  checkpoint:string;tier:"Tracking";stake:0;result:Grade["outcome"]|null;clv:number|null};
export type PaperReport=ReturnType<typeof paperStats>&typeof tests[Rule]&{rule:Rule;entries:PaperRow[];clvNote:string|null};
