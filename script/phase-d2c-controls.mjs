// Descriptive replay of D2 selections, NOT confirmed goalie recommendations.
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {parseSavantCsv} from "../server/savant-statcast.ts";
import {replay,stats} from "./phase-d2-nhl.mjs";

const [csv,dir]=process.argv.slice(2);
const lines=parseSavantCsv(readFileSync(csv,"utf8")).filter(r=>r.sport==="nhl"&&r.season_type==="reg");
const tests={
  capped:r=>r.flags[8],
  aboveCap:r=>r.flags[7]&&r.p>.70,
  restOnly:r=>r.flags[1],
  teamAndProjected:r=>r.flags[8]&&r.flags[4]
};
const all=[];
function report(label,pool){
  for(const [name,select] of Object.entries(tests)){
    const {n,w,hit,be,units,stress}=stats(pool.filter(select));
    console.log(label,name,n,w,hit,be,units,stress);
  }
}
for(const [first,last] of [[2018,2021],[2022,2023],[2024,2026]]){
  const pool=[];
  for(let y=first;y<=last;y++){
    const starts=JSON.parse(readFileSync(join(dir,"goalies_"+y+(y+1)+".json"),"utf8"));
    const games=lines.filter(r=>Number(r.season)===y);
    if(!games.length||!starts.length) throw Error("Missing season "+y);
    pool.push(...replay(games,starts).favorites);
  }
  report(first+"-"+last,pool);
  all.push(...pool);
}
report("all",all);
