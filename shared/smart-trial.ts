export type TrialRow={
  key:string; sport:string; matchup:string; start:string; count:number; last:string;
  signals:{market:string; side:string; line:number|null; at:string; reason:string;
    tickets:number; money:number; result:"won"|"lost"|"push"|"pending"}[];
  prices:{pick:string; action:string; reason:string; ask?:number; maxAsk?:number|null; edge?:number}[];
};
export function totals(games:TrialRow[]){
  const entries=games.flatMap(g=>g.signals);
  const count=(s:string)=>entries.filter(x=>x.result===s).length;
  const won=count("won"),lost=count("lost");
  return {won,lost,push:count("push"),pending:count("pending"),
    rate:won+lost?Math.round(1000*won/(won+lost))/10:null,
    frames:games.reduce((sum,g)=>sum+g.count,0)};
}
