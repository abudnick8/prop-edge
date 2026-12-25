export type Flag={key:string;enabled:boolean;kill_switch:boolean};
export type Module={slug:WorkspaceSlug;name:string;hint:string;href:string;flag?:string;owner?:boolean;lab?:string;feed?:string};
const tools=[
  {slug:"bts",name:"Beat the Streak",hint:"MLB · BTS hitters and matchups",href:"/bts",flag:"bts",lab:"bts"},
  {slug:"bts",name:"Moneyball",hint:"MLB · Extra picks, grades and results",href:"/bts",flag:"bts",lab:"moneyball"},
  {slug:"bts",name:"Team wins",hint:"MLB · Pick of the day and team picks",href:"/bts",flag:"bts",lab:"teams"},
  {slug:"bts",name:"CIQ streak",hint:"MLB · Double-down history",href:"/bts",flag:"bts",lab:"streak"},
  {slug:"endzone",name:"End Zone",hint:"NFL · Player props, projections and edges",href:"/endzone",feed:"/api/nfl/props"},
  {slug:"pick-of-week",name:"Pick of the Week",hint:"NFL · Matchup and model reasoning",href:"/endzone",feed:"/api/nfl/pick-of-week"},
  {slug:"fantasy",name:"Fantasy",hint:"NFL, MLB, NHL, NBA · News and availability",href:"/fantasy",flag:"fantasy",feed:"/api/fantasy-intel"},
  {slug:"markets",name:"Prediction markets",hint:"Contracts and provider prices",href:"/markets",flag:"markets",feed:"/api/prediction-markets"},
  {slug:"top-traders",name:"Top traders",hint:"Market activity by trader",href:"/markets/top-traders",flag:"markets",feed:"/api/top-traders"},
  {slug:"ml-insights",name:"ML Intel",hint:"Model training sample and outcomes",href:"/ml-insights",flag:"ml_intel",feed:"/api/ml-insights"},
  {slug:"scores",name:"Live scores",hint:"Scoreboard and game status",href:"/scores",flag:"live_scores",feed:"/api/live-scores"},
  {slug:"bets",name:"All picks",hint:"Player and team markets by sport",href:"/bets",flag:"all_picks",feed:"/api/bets"},
  {slug:"dashboard",name:"Dashboard",hint:"Daily overview",href:"/",flag:"dashboard"},
  {slug:"best-bets",name:"Best Bets",hint:"Recommended, lean plays, emerging edges, passes and results",href:"/best-bets"},
  {slug:"results",name:"Results",hint:"Best Bets · Graded picks and track record",href:"/best-bets?view=results"},
  {slug:"line-movement",name:"Line Movement",hint:"Sharp money, splits, public fade and CLV",href:"/line-movement",flag:"line_movement"},
  {slug:"data-breakdown",name:"Data Breakdown",hint:"MLB · Inning and matchup analysis",href:"/data-breakdown"},
  {slug:"intel",name:"Player Intel",hint:"Matchups, spray charts and splits",href:"/intel"},
  {slug:"draftlab",name:"Draft Lab",hint:"NFL · Fantasy draft simulation",href:"/endzone/draftlab"},
  {slug:"parlay",name:"Parlay Check",hint:"Combined odds and break-even price",href:"/best-bets?view=parlay"},
  {slug:"linemate",name:"Props Hub",hint:"Linemate player research",href:"/linemate",flag:"props_hub"},
  {slug:"lotto",name:"Long Shots",hint:"Lotto markets",href:"/lotto",flag:"lotto"},
  {slug:"conviction",name:"Top Plays",hint:"High conviction signals",href:"/conviction",flag:"top_plays"},
  {slug:"bracket",name:"Bracket",hint:"Tournament projections",href:"/bracket",flag:"bracket"},
  {slug:"ask",name:"Ask",hint:"Ask Clubhouse IQ",href:"/ask"},
  {slug:"smart-money",name:"Smart Money",hint:"Best Bets › Smart Money · Paper trial",href:"/best-bets?view=smart-money",owner:true},
  {slug:"book",name:"The Book",hint:"Owner records",href:"/book",owner:true},
  {slug:"insights",name:"App Insights",hint:"Owner analytics",href:"/insights",owner:true},
] as const;
export type WorkspaceSlug = (typeof tools)[number]["slug"];
export const directory: readonly Module[] = tools;
export const workspaceHref = (tool: Module) => "/brain/tool/" + tool.slug;

type FlagInput = Flag[] | Record<string, Omit<Flag,"key"> & {key?:string}> | null;
export function normalizeFlags(flags: FlagInput): Flag[] | null {
  if (!flags || typeof flags !== "object") return null;
  const rows = Array.isArray(flags) ? flags : Object.entries(flags).map(([key,row])=>({...row,key}));
  if (!rows.every(f => typeof f?.key === "string" && typeof f.enabled === "boolean" && typeof f.kill_switch === "boolean")) return null;
  return rows;
}

export function available(flags:FlagInput,owner:boolean): Module[]{
  const values=normalizeFlags(flags);
  return directory.filter(m=>{
    if(m.owner&&!owner)return false;
    if(!m.flag)return true;
    const f=values?.find(x=>x?.key===m.flag);
    return f ? f.enabled&&!f.kill_switch : values!=null;
  });
}
export function searchModules(list:Module[],query:string){
  const norm=(s:string)=>s.toLowerCase().replace(/\s+/g,"");
  return list.filter(m=>norm(m.name+" "+m.hint).includes(norm(query)));
}
