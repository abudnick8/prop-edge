/** Pregame team matchup evidence. This is not a price model or a bet grade. */
export type MatchupSport="NFL"|"NBA"|"NHL"|"MLB";
export type MatchupMetric={rank:number|null;of:number;value:number|null;label:string};
export type MatchupGrade="Strong edge"|"Edge"|"Even"|"Disadvantage"|"Strong disadvantage";
export type MatchupSide={
  team:string; offense:MatchupMetric; opposingDefense:MatchupMetric;
  /** Expected score and deviation from league scoring per team. */
  expected:number|null; edge:number|null; grade:MatchupGrade|null;
  factors:{label:string;offense:number;defense:number;lean:"offense"|"defense"|"even"}[];
};
export type Matchup={
  sport:MatchupSport; away:MatchupSide; home:MatchupSide;
  /** Home minus away, irrespective of the selected side. */
  projected:{away:number;home:number;margin:number;total:number}|null;
  games:{away:number;home:number};asOf:string|null;sources:string[];
  status:"ok"|"limited"|"unavailable";note?:string;
};
export type MatchupPick={market:"moneyline"|"spread"|"total"|"prop";side:"away"|"home"|"over"|"under";line?:number|null};
export type MatchupVerdict={verdict:"supports"|"neutral"|"against"|"unavailable";text:string};
export type MatchupEvidence={matchupReview?:Matchup;matchupDecision?:MatchupVerdict};
export type MatchupGame={sport:MatchupSport;gameTime:string;awayTeam:string;homeTeam:string;matchupReview:Matchup};
export type MatchupSlate={day:string;sport:MatchupSport;games:MatchupGame[];note?:string};

// Descriptive bands in points, goals or runs. No tier or stake effects here.
export const MATCHUP_BANDS={
  NFL:{minGames:5,side:3,total:4},NBA:{minGames:10,side:4,total:6},
  NHL:{minGames:10,side:0.4,total:0.6},MLB:{minGames:15,side:0.5,total:1},
} as const;
export const matchupUnit=(sport:MatchupSport)=>sport==="MLB"?"runs":sport==="NHL"?"goals":"points";
const decimal=(n:number)=>String(Number(n.toFixed(2)));
const signed=(n:number)=>(n>0?"+":"")+decimal(n);

export function matchupVerdict(m:Matchup|null|undefined,pick:MatchupPick):MatchupVerdict{
  const no=(text:string):MatchupVerdict=>({verdict:"unavailable",text});
  if(pick.market==="prop")return no("Team scoring is context only, not a player projection.");
  if(!m||m.status!=="ok"||!m.projected||!Object.values(m.projected).every(Number.isFinite))
    return no(m?.note||"No reliable pregame matchup comparison.");
  const total=pick.market==="total",line=pick.line;
  if(pick.market!=="moneyline"&&!Number.isFinite(line))return no("No verified line for this market.");
  if(total?!["over","under"].includes(pick.side):!["away","home"].includes(pick.side))
    return no("Selection does not match this market.");
  const band=MATCHUP_BANDS[m.sport],p=m.projected;
  const margin=pick.side==="home"?p.margin:-p.margin;
  const difference=total?(p.total-line!)*(pick.side==="over"?1:-1):
    margin+(pick.market==="spread"?line!:0);
  const threshold=total?band.total:band.side;
  const verdict=Math.abs(difference)<threshold?"neutral":difference>0?"supports":"against";
  const team=pick.side==="home"?m.home.team:m.away.team;
  const text=total?"Projected "+decimal(p.total)+" "+matchupUnit(m.sport)+" vs "+pick.side+" "+decimal(line!):
    team+" projected margin "+signed(margin)+(pick.market==="spread"?" vs spread "+signed(line!):"");
  return {verdict,text:text+". "+(verdict==="neutral"?"No clear separation.":verdict==="supports"?
    "The matchup supports this side.":"The matchup leans against this side.")};
}
