// Offline only. The input stays outside the repo; never publish player-level
// exports, account details or private trial data.
import {readFileSync} from "node:fs";
import {propIdeas,replay,type Archive} from "../server/pick-replay";
const [file,from,through,sport="all"]=process.argv.slice(2);
if(!file||!from||!through||from>through||!["all","nfl","nba"].includes(sport))throw Error("Use: snapshot.json YYYY-MM-DD YYYY-MM-DD [all|nfl|nba]");
const data:Archive=JSON.parse(readFileSync(file,"utf8"));
const result=replay(data,sport,from,through);
const {protocol,limits,excluded,...arms}=result;
console.log({protocol,limits,from,through,sport,excluded});
console.table(Object.entries(arms).map(([name,{w,l,pending,risk,units,roi,drawdown,worse,games,forecasts,missing,closes}])=>
  ({name,w,l,pending,risk,units,roi:roi?.toFixed(4)??null,drawdown,worse:worse?.toFixed(4)??null,games,forecasts,missing,closes})));
if(data.props&&sport!=="nba")console.log(through,"NFL ideas (no prices)",propIdeas(data.props,through));
