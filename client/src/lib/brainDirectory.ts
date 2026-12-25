export type Flag={key:string;enabled:boolean;kill_switch:boolean};
export type Module={name:string;hint:string;href:string;flag?:string;owner?:boolean;lab?:string;feed?:string};
export const directory:Module[]=[
  {name:"Beat the Streak",hint:"MLB · BTS hitters and matchups",href:"/bts",flag:"bts",lab:"bts"},
  {name:"Moneyball",hint:"MLB · Extra picks, grades and results",href:"/bts",flag:"bts",lab:"moneyball"},
  {name:"Team wins",hint:"MLB · Pick of the day and team picks",href:"/bts",flag:"bts",lab:"teams"},
  {name:"CIQ streak",hint:"MLB · Double-down history",href:"/bts",flag:"bts",lab:"streak"},
  {name:"End Zone",hint:"NFL · Player props, projections and edges",href:"/endzone",feed:"/api/nfl/props"},
  {name:"Pick of the Week",hint:"NFL · Matchup and model reasoning",href:"/endzone",feed:"/api/nfl/pick-of-week"},
  {name:"Fantasy",hint:"NFL, MLB, NHL, NBA · News and availability",href:"/fantasy",flag:"fantasy",feed:"/api/fantasy-intel"},
  {name:"Prediction markets",hint:"Contracts and provider prices",href:"/markets",flag:"markets",feed:"/api/prediction-markets"},
  {name:"Top traders",hint:"Market activity by trader",href:"/markets/top-traders",flag:"markets",feed:"/api/top-traders"},
  {name:"ML Intel",hint:"Model training sample and outcomes",href:"/ml-insights",flag:"ml_intel",feed:"/api/ml-insights"},
  {name:"Live scores",hint:"Scoreboard and game status",href:"/scores",flag:"live_scores",feed:"/api/live-scores"},
  {name:"All picks",hint:"Player and team markets by sport",href:"/bets",flag:"all_picks",feed:"/api/bets"},
  {name:"Dashboard",hint:"Daily overview",href:"/",flag:"dashboard"},
  {name:"Best Bets",hint:"Recommended, lean plays, emerging edges, passes and results",href:"/best-bets"},
  {name:"Line Movement",hint:"Sharp money, splits, public fade and CLV",href:"/line-movement",flag:"line_movement"},
  {name:"Data Breakdown",hint:"MLB · Inning and matchup analysis",href:"/data-breakdown"},
  {name:"Player Intel",hint:"Matchups, spray charts and splits",href:"/intel"},
  {name:"Draft Lab",hint:"NFL · Fantasy draft simulation",href:"/endzone/draftlab"},
  {name:"Parlay Check",hint:"Combined odds and break-even price",href:"/best-bets?view=parlay"},
  {name:"Props Hub",hint:"Linemate player research",href:"/linemate",flag:"props_hub"},
  {name:"Long Shots",hint:"Lotto markets",href:"/lotto",flag:"lotto"},
  {name:"Top Plays",hint:"High conviction signals",href:"/conviction",flag:"top_plays"},
  {name:"Bracket",hint:"Tournament projections",href:"/bracket",flag:"bracket"},
  {name:"Ask",hint:"Ask Clubhouse IQ",href:"/ask"},
  {name:"Smart Money",hint:"Best Bets › Smart Money · Paper trial",href:"/best-bets",owner:true},
  {name:"The Book",hint:"Owner records",href:"/book",owner:true},
  {name:"App Insights",hint:"Owner analytics",href:"/insights",owner:true},
];

export function available(flags:Flag[]|Record<string,Flag>|null,owner:boolean){
  const values=Object.values(flags??{});
  return directory.filter(m=>{
    if(m.owner&&!owner)return false;
    if(!m.flag)return true;
    const f=values.find(x=>x?.key===m.flag);
    return f ? f.enabled&&!f.kill_switch : flags!=null;
  });
}
export function searchModules(list:Module[],query:string){
  const norm=(s:string)=>s.toLowerCase().replace(/\s+/g,"");
  return list.filter(m=>norm(m.name+" "+m.hint).includes(norm(query)));
}
