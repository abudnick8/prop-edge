// Display aliases only. Never use a human label as a grade key or record ID.
const ids:Record<string,string>={
  "nhl-puck-follow75":"Public puck line",
  "nba-ml-sharp15":"Sharp moneyline",
  "nfl-ml-sharp15":"Sharp moneyline",
  "nfl-ml-fav80":"Public favorite",
  "nba-sp-fade-dog70":"Fade the public underdog",
  "all-tot-contrarian-sharp20":"Sharp totals",
  "nfl-tot-fade-under80":"Fade the public under",
};
const sources:Record<string,string>={
  "Verified Strategy":"Line movement",Favorite:"Favorite price band",
  "NFL Pick of the Week":"Weekly projections","NFL Prop":"Player props",
  "Daily Minimum":"Daily model","Sharp Money":"Sharp money",
};
export function strategyName(p:{id?:string;source?:string;strategyId?:string}){
  const id=Object.keys(ids).find(k=>(p.strategyId??p.id)?.endsWith("-"+k));
  return id?ids[id]:(sources[p.source??""]??p.source??"Other picks");
}
const rules:Record<string,string>={
  "Goalie capped":"Rested save advantage, price capped",
  "Goalie both":"Save rate and GSAx agree",
  "Goalie saves":"Save-rate advantage",
  "Goalie rested":"Rested save-rate advantage",
  "Goalie matched":"GSAx advantage with save samples",
  "Goalie GSAx":"GSAx advantage",
  "E opening anchor":"Favorite price drop","E favorite":"Favorite moneyline",
  "Favorite ML":"Favorite moneyline","G agreement":"Model and market agreement",
  "Control expensive":"Control: above price cap","Control .910":"Control: .910 save rate",
};
export function ruleName(key:string){
  return key.split(" · ").map(k=>rules[k]??k.replace(/^F /,"Line check: ")).join(" · ");
}
export function strategyGroups<T extends {id:string;source:string;sport:string;permanentId?:string}>(bets:T[]){
  const groups=new Map<string,T[]>(),seen=new Set<string>();
  for(const b of bets){
    if(b.permanentId&&seen.has(b.permanentId))continue;
    if(b.permanentId)seen.add(b.permanentId);
    const key=b.sport+" · "+strategyName(b);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push(b);
  }
  return Array.from(groups);
}
