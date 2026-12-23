export const CONFLICT = "Conflicting signals: money and line movement favor opposite sides";
const leagues = ["NFL","NBA","NHL","MLB"];
const pct = (n:number) => Number.isFinite(n) && n>=0 && n<=100;
function fair(pair:number[]) {
  if(pair.length!==2||!pair.every(n=>Number.isFinite(n)&&Math.abs(n)>=100))return null;
  const [a,b]=pair.map(n=>n<0?-n/(100-n):100/(100+n));
  return a/(a+b);
}

// Positive movement supports away (or over). Normalize both ML prices so
// changes in the bookmaker margin alone do not determine the direction.
export function conflict(g:any,market:string|undefined):boolean {
  if(!leagues.includes(g?.sport)||!market||!["ml","spread","total"].includes(market))return false;
  const line=market==="ml"?g.moneyline??g.ml:g[market];
  if(!line)return false;
  const [a,b]=line.sides??(market==="total"?["over","under"]:["away","home"]).map(k=>({
    tickets:line[k+"Public"],money:line[k+"Money"]
  }));
  if(!a||!b||![a.money,b.money,a.tickets,b.tickets].every(pct)||
    Math.abs(a.money+b.money-100)>1||Math.abs(a.tickets+b.tickets-100)>1)return false;
  const strong=(x:typeof a)=>x.money>=55&&x.tickets<50&&x.money-x.tickets>=15;
  const side=strong(a)?1:strong(b)?-1:0;
  if(!side)return false;
  if(market==="ml"){
    const open=fair(Array.isArray(line.open)?line.open:[line.awayOpen,line.homeOpen]);
    const current=fair(Array.isArray(line.current)?line.current:[line.awayCurrent,line.homeCurrent]);
    return open!==null&&current!==null&&(current-open)*side < -1e-9;
  }
  return Number.isFinite(line.open)&&Number.isFinite(line.current)&&
    (line.current-line.open)*(market==="total"?1:-1)*side<0;
}

export function gameFor(games:any[],sport:string,id:unknown,matchup?:string|null,start?:string|null){
  return games.find(g=>g.sport===sport && (id!=null?g.id===id:
    matchup===g.awayTeam+" @ "+g.homeTeam&&Date.parse(start??"")===Date.parse(g.gameTime)));
}
