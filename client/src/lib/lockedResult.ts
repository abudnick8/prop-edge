export function resultLabel(result?:string,phase?:string){
  switch(result){
    case "W":case "won":case "win":return "WIN";
    case "L":case "lost":case "loss":return "LOSS";
    case "push":return "PUSH";
    case "void":return "VOID";
    case "live":return "LIVE";
    case "ungraded":return "UNGRADED";
    default:return phase?.startsWith("LIVE")?"LIVE":"PENDING";
  }
}

export function teamResult(data:any,slot:"primary"|"runnerUp"="primary"){
  const p=data?.[slot],saved=data?.history?.[data.week??data.date]?.[slot];
  if(!p||!saved||!p.pickTeam||!p.awayTeam||!p.homeTeam||
    Date.parse(p.commenceTime)!==Date.parse(saved.commenceTime)||
    !["homeTeam","awayTeam","pickTeam","pickSide","pickML"].every(k=>p[k]===saved[k]))return "pending";
  return saved.result??"pending";
}

export function sameProp(a:any,b:any){
  return !!a?.id&&Date.parse(a.gameTime)===Date.parse(b.gameTime)&&
    ["id","player","team","opponent","market","pickSide","line"].every(k=>a[k]===b[k]);
}
