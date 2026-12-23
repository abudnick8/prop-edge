export type TrialRow={
  key:string; sport:string; matchup:string; start:string; count:number; last:string;
  markets:{name:string;side:string;gap:number|null;status:string}[];
  signals:{market:string; side:string; line:number|null; at:string; reason:string;
    id:string;book:string;price:number;current:number|null;net:number|null;
    action:string;note:string; quote?:TrialRow["prices"][number];
    tickets:number; money:number; result:"won"|"lost"|"push"|"pending"}[];
  prices:{pick:string; action:string; reason:string; ask?:number; maxAsk?:number|null; edge?:number}[];
};
export function totals(games:TrialRow[]){
  const entries=games.flatMap(g=>g.signals);
  const count=(s:string)=>entries.filter(x=>x.result===s).length;
  const won=count("won"),lost=count("lost");
  const settled=entries.filter(x=>x.net!=null&&x.result!=="push");
  const net=settled.reduce((sum,x)=>sum+x.net!,0);
  return {won,lost,push:count("push"),pending:count("pending"),net,
    roi:settled.length?100*net/settled.length:null,
    rate:won+lost?Math.round(1000*won/(won+lost))/10:null,
    frames:games.reduce((sum,g)=>sum+g.count,0)};
}
