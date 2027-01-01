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
  leagueAverage?:number;homeAdjustment?:number;
  /** Home minus away, irrespective of the selected side. */
  projected:{away:number;home:number;margin:number;total:number}|null;
  games:{away:number;home:number};asOf:string|null;sources:string[];
  status:"ok"|"limited"|"unavailable";note?:string;
};
export type MatchupPick={market:"moneyline"|"spread"|"total"|"prop";side:"away"|"home"|"over"|"under";line?:number|null};
export type MatchupVerdict={verdict:"supports"|"neutral"|"against"|"unavailable";text:string};
export type MatchupEvidence={matchupReview?:Matchup;matchupDecision?:MatchupVerdict};
export function reviewMatchup(lookup:ReturnType<typeof matchupLookup>,sport:MatchupSport,
  away:string,home:string,start:string,pick:MatchupPick){
  const matchupReview=lookup(sport,away,home,start);
  return {matchupReview,matchupDecision:matchupVerdict(matchupReview,pick)};
}
export type MatchupGame={sport:MatchupSport;gameTime:string;awayTeam:string;homeTeam:string;matchupReview:Matchup};
export type MatchupSlate={day:string;sport:MatchupSport;games:MatchupGame[];note?:string};

// Descriptive bands in points, goals or runs. No tier or stake effects here.
export const MATCHUP_BANDS={
  NFL:{minGames:4,ml:6.5,spread:4,total:3.5,homeMargin:0},NBA:{minGames:10,ml:4.5,spread:3,total:3.5,homeMargin:0},
  NHL:{minGames:10,ml:0.65,spread:0.95,total:0.30,homeMargin:0},MLB:{minGames:20,ml:1,spread:0.9,total:0.8,homeMargin:0},
} as const;
export type MatchupPolicy="display"|"demote"|"pass";
export const MATCHUP_POLICY:Record<MatchupSport,Record<MatchupPick["market"],MatchupPolicy>>={
  NFL:{moneyline:"display",spread:"display",total:"display",prop:"display"},
  NBA:{moneyline:"display",spread:"display",total:"display",prop:"display"},
  NHL:{moneyline:"display",spread:"display",total:"display",prop:"display"},
  MLB:{moneyline:"display",spread:"display",total:"display",prop:"display"},
};
export const MATCHUP_TTL=3*60*60*1000;
export const MATCHUP_TEAMS={NFL:32,NBA:30,NHL:32,MLB:30};
export type TeamProfile={
  name:string;code:string;games:number;scored:number;allowed:number;
  /** Totals above, optional descriptive per-game splits below. */
  splits?:Record<string,{offense:number;defense:number}>;
  conflict?:boolean;
  pending?:boolean;
};
export type LeagueProfiles={
  sport:MatchupSport;teams:TeamProfile[];asOf:string;sources:string[];season:number;
};
export type MatchupBoard={leagues:Partial<Record<MatchupSport,LeagueProfiles>>;notes:Partial<Record<MatchupSport,string>>};
export const supportedSport=(s:string):s is MatchupSport=>Object.hasOwn(MATCHUP_TEAMS,s);
const localDay=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago"});
export const matchupDay=(t:number)=>localDay.format(t);
export function matchupSeason(sport:MatchupSport,t:number){
  const day=matchupDay(t),year=Number(day.slice(0,4)),month=Number(day.slice(5,7));
  if(sport==="MLB")return month>=3&&month<=11?year:null;
  if(sport==="NFL")return month<=2?year-1:month>=9?year:null;
  return month<=6?year:month>=10?year+1:null;
}
const aliases:Record<MatchupSport,Record<string,string>>={
  NFL:{was:"wsh",jac:"jax",la:"lar"},
  NBA:{was:"wsh",gsw:"gs",nyk:"ny",nop:"no",sas:"sa",uta:"utah",pho:"phx"},
  NHL:{njd:"nj",tbl:"tb",sjs:"sj",lak:"la",was:"wsh",utahhockeyclub:"utahmammoth"},
  MLB:{oak:"ath",oaklandathletics:"athletics",kcr:"kc",sdp:"sd",sfg:"sf",tbr:"tb",was:"wsh"},
};
export function teamKey(sport:MatchupSport,s:string){
  const key=s.toLowerCase().normalize("NFD").replace(/^la (clippers|lakers|chargers|rams|kings|dodgers|angels)$/,"los angeles $1")
    .replace(/^ny (giants|jets|knicks|yankees|mets|rangers|islanders)$/,"new york $1").replace(/[^a-z0-9]/g,"");
  return Object.hasOwn(aliases[sport],key)?aliases[sport][key]:key;
}
export function matchupLookup(board:MatchupBoard|undefined,now:number){
  const cache=new Map<string,Matchup>();
  return (sport:MatchupSport,away:string,home:string,start:string):Matchup=>{
    const key=[sport,away,home,start].join("|");
    const prior=cache.get(key);
    if(prior)return prior;
    const no=(note:string)=>unavailableMatchup(sport,away,home,note);
    const data=board?.leagues?.[sport];
    const time=Date.parse(start);
    if(!(time>now))return no("Pregame comparison unavailable after start.");
    if(!data||data.sport!==sport||!Array.isArray(data.teams)||!data.teams.every(t=>t&&typeof t.name==="string"&&typeof t.code==="string")||
      !Array.isArray(data.sources)||!data.sources.every(x=>typeof x==="string")||data.season!==matchupSeason(sport,now)||
      data.season!==matchupSeason(sport,time)||!Number.isFinite(Date.parse(data.asOf))||
      matchupDay(Date.parse(data.asOf))!==matchupDay(now))
      return no(typeof board?.notes?.[sport]==="string"?board.notes[sport]!:"No current-season scoring data.");
    const find=(name:string)=>{
      const q=teamKey(sport,name);
      const found=data.teams.filter(t=>teamKey(sport,t.name)===q||teamKey(sport,t.code)===q);
      if(found.length||q.length<4)return found.length===1?found[0]:null;
      const nicknames=data.teams.filter(t=>teamKey(sport,t.name).endsWith(q));
      return nicknames.length===1?nicknames[0]:null;
    };
    const a=find(away),h=find(home);
    const result=a&&h?leagueComparison(data)(a,h,now):no("Cannot verify both teams.");
    cache.set(key,result);
    return result;
  };
}
export const matchupUnit=(sport:MatchupSport)=>sport==="MLB"?"runs":sport==="NHL"?"goals":"points";
const decimal=(n:number)=>String(Number(n.toFixed(2)));
const signed=(n:number)=>(n>0?"+":"")+decimal(n);
const round=(n:number)=>Number(n.toFixed(2));
const forRate=(p:TeamProfile)=>p.scored/p.games;
const againstRate=(p:TeamProfile)=>p.allowed/p.games;
export function projectMatchup(sport:MatchupSport,leagueAvg:number,
  away:{ppg:number;papg:number},home:{ppg:number;papg:number},neutral=false){
  const adjustment=neutral?0:MATCHUP_BANDS[sport].homeMargin;
  const a=away.ppg*home.papg/leagueAvg-adjustment/2;
  const h=home.ppg*away.papg/leagueAvg+adjustment/2;
  return {home:h,away:a,margin:h-a,total:h+a};
}

/** Inputs must be a single complete regular-season table, not a list of favorites. */
export function validTable(sport:MatchupSport,teams:TeamProfile[]){
  if(teams.length!==MATCHUP_TEAMS[sport]||new Set(teams.map(t=>t.code)).size!==teams.length||
    new Set(teams.map(t=>t.name)).size!==teams.length)return false;
  let balance=0,games=0;
  for(const t of teams){
    if(!t.code||!t.name||![t.games,t.scored,t.allowed].every(n=>Number.isSafeInteger(n)&&n>=0)||
      !t.games&&(t.scored||t.allowed))return false;
    balance+=t.scored-t.allowed;
    games+=t.games;
  }
  return balance===0&&games>0&&games%2===0;
}

export function unavailableMatchup(sport:MatchupSport,away:string,home:string,note:string):Matchup{
  const of=MATCHUP_TEAMS[sport],unit=matchupUnit(sport);
  const blank=(team:string):MatchupSide=>({team,offense:{of,rank:null,value:null,label:unit+"/game"},
    opposingDefense:{of,rank:null,value:null,label:unit+" allowed/game"},expected:null,edge:null,grade:null,factors:[]});
  return {sport,away:blank(away),home:blank(home),asOf:null,sources:[],status:"unavailable",note,
    projected:null,games:{away:0,home:0}};
}

/** Build once per cached table, then compare fixtures without rounding inputs. */
export function leagueComparison(data:LeagueProfiles){
  const {teams,sport,asOf,sources}=data,band=MATCHUP_BANDS[sport],unit=matchupUnit(sport);
  const games=teams.reduce((sum,t)=>sum+t.games,0);
  const avg=teams.reduce((sum,t)=>sum+t.scored,0)/games;
  const valid=validTable(sport,teams)&&Number.isFinite(avg)&&avg>0;
  const rank=(n:number,f:(t:TeamProfile)=>number,sign:number)=>
    1+teams.filter(t=>t.games&&sign*(f(t)-n)>0).length;
  const direction=(team:TeamProfile,opp:TeamProfile,eligible:boolean):MatchupSide=>{
    const offense=forRate(team),defense=againstRate(opp);
    const expected=offense*defense/avg,edge=expected-avg;
    const grade:MatchupGrade=edge>=band.ml?"Strong edge":edge>=band.ml/2?"Edge":
      edge<=-band.ml?"Strong disadvantage":edge<=-band.ml/2?"Disadvantage":"Even";
    const factors:MatchupSide["factors"]=[];
    for(const [label,split] of Object.entries(team.splits??{})){
      const allowed=opp.splits?.[label]?.defense;
      if(allowed==null||!Number.isFinite(allowed)||!Number.isFinite(split.offense))continue;
      const values=teams.map(t=>t.splits?.[label]?.offense);
      if(!values.every((x):x is number=>typeof x==="number"&&Number.isFinite(x)))continue;
      const mean=values.reduce((s,x)=>s+x,0)/values.length;
      const diff=(split.offense+allowed)/2-mean;
      factors.push({label,offense:round(split.offense),defense:round(allowed),
        lean:Math.abs(diff)<=Math.abs(mean)*0.05?"even":diff>0?"offense":"defense"});
    }
    const of=teams.filter(t=>t.games>0).length;
    return {team:team.name,offense:{rank:team.games?rank(offense,forRate,1):null,of,
      value:team.games?round(offense):null,label:unit+"/game"},
      opposingDefense:{rank:opp.games?rank(defense,againstRate,-1):null,of,
        value:opp.games?round(defense):null,label:unit+" allowed/game"},
      expected:eligible?round(expected):null,edge:eligible?round(edge):null,
      grade:eligible?grade:null,factors:eligible?factors:[]};
  };
  return (away:TeamProfile,home:TeamProfile,now:number,neutral=false):Matchup=>{
    const age=now-Date.parse(asOf);
    if(!valid||!Number.isFinite(age)||age<0||age>=MATCHUP_TTL||away===home||
      !teams.includes(away)||!teams.includes(home)||!sources.length)
      return unavailableMatchup(sport,away.name,home.name,"No current, complete league comparison.");
    if(away.conflict||home.conflict)
      return unavailableMatchup(sport,away.name,home.name,"Scoring sources disagree. No matchup signal.");
    if(away.pending||home.pending)
      return unavailableMatchup(sport,away.name,home.name,"Waiting for a confirmed pregame record.");
    const eligible=Math.min(away.games,home.games)>=band.minGames;
    const homeAdjustment=neutral?0:band.homeMargin;
    const rates=(t:TeamProfile)=>({ppg:forRate(t),papg:againstRate(t)});
    return {sport,asOf,sources,leagueAverage:round(avg),homeAdjustment,
      status:eligible?"ok":"limited",games:{away:away.games,home:home.games},
      note:!eligible?"Need "+band.minGames+" completed regular-season games per team.":
        sources.every(url=>url.includes(".espn.com/"))?"One source: ESPN regular-season data.":undefined,
      away:direction(away,home,eligible),home:direction(home,away,eligible),
      projected:eligible?projectMatchup(sport,avg,rates(away),rates(home),neutral):null};
  };
}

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
  const threshold=total?band.total:pick.market==="spread"?band.spread:band.ml;
  const verdict=Math.abs(difference)+1e-10<threshold?"neutral":difference>0?"supports":"against";
  const team=pick.side==="home"?m.home.team:m.away.team;
  const text=total?"Projected "+decimal(p.total)+" "+matchupUnit(m.sport)+" vs "+pick.side+" "+decimal(line!):
    team+" projected margin "+signed(margin)+(pick.market==="spread"?" vs spread "+signed(line!):"");
  return {verdict,text:text+". "+(verdict==="neutral"?"No clear separation.":verdict==="supports"?
    "The matchup supports this side.":"The matchup leans against this side.")};
}
