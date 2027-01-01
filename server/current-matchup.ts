import {matchupLookup,reviewMatchup,supportedSport,type MatchupBoard,type MatchupPick} from "../shared/matchup";
import type {BestBet} from "../shared/best-bets-board";
import {observedFeed} from "./brain-board";

// Response decoration only, after capture, grading and logging. Read the
// publisher's existing feed; a missing or stale observation is a no-op.
export function currentMatchups(now=Date.now(),read=()=>observedFeed("matchup/board",now)){
  let profiles:MatchupBoard|undefined;
  try{profiles=read() as MatchupBoard}catch{/* publisher not ready */}
  const lookup=matchupLookup(profiles,now);
  const attach=(card:any,sport:string,teams:string[],start:string,pick:MatchupPick)=>{
    if(!card||card.matchupReview||card.matchupDecision||!supportedSport(sport)||!profiles||
      !(Date.parse(start)>now)||teams.length!==2||!teams.every(t=>typeof t==="string"&&t.trim()))return card;
    try{
      const {matchupReview,matchupDecision}=reviewMatchup(lookup,sport,teams[0],teams[1],start,pick);
      if(matchupReview.status!=="ok"||matchupDecision.verdict==="unavailable")return card;
      const note="Current comparison. Added after this pick was saved.";
      return {...card,matchupReview:{...matchupReview,note},
        matchupDecision:{...matchupDecision,text:note+" "+matchupDecision.text}};
    }catch{return card}
  };
  function bet(b:BestBet):BestBet{
    const g=b.grade;
    if(!b.permanentId||!g||!["pow","team"].includes(g.kind)||b.status?.state==="started"||
      !["ml","moneyline","spread","total"].includes(g.market))return b;
    return attach(b,b.sport,(b.matchup??"").split(" @ "),b.gameTime??"",
      {market:g.market==="ml"?"moneyline":g.market,side:g.side,line:g.line});
  }
  function weekly(p:any){
    if(!p||p.finalScore||p.result&&p.result!=="pending"||["final","live","started"].includes(p.status))return p;
    const side=p.pickSide??(p.pickTeam===p.awayTeam?"away":p.pickTeam===p.homeTeam?"home":null);
    return attach(p,"NFL",[p.awayTeam,p.homeTeam],p.commenceTime??p.gameTime,{market:"moneyline",side});
  }
  function week(out:any){
    return {...out,primary:weekly(out.primary),runnerUp:weekly(out.runnerUp),games:out.games.map(weekly)};
  }
  return {bet,week};
}
