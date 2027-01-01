import {club,decimal,iso,priceCheck,validPrice} from "./ml-pricing";
import {NFL_TEAMS} from "./club-directory";
import {conflict} from "../shared/signal-conflict";
import type {Game,ScanRow,Action,Side,Market,ScanResult} from "../shared/coverage";
import {matchupLookup,reviewMatchup,supportedSport,type MatchupBoard} from "../shared/matchup";

type Input = Record<string,any[]>;
type Score = {away:number;home:number};
const leagues = ["NFL","NBA","MLB","NHL"];
const num = (x:unknown):number|null => typeof x==="number" && Number.isFinite(x)?x:null;
const pct = (x:number) => num(x)!=null && x>=0 && x<=100?x:null;
const probability = (x:number) => pct(x)!=null && x>0 && x<100?x/100:null;
const price = (x:unknown) => validPrice(x)?x:null;
const name = (x:unknown) => typeof x==="string"?x.trim():"";
function canonical(sport:string,s:string){
  const code = s.toUpperCase();
  if(sport==="NFL")return club(NFL_TEAMS[code==="LAR"?"LA":code==="WSH"?"WAS":code]??s);
  return club(s.normalize("NFD")).replace(/^oaklandathletics$/,"athletics");
}
function fixture(s:unknown,a:unknown,h:unknown,time:unknown):Game|null {
  const sport=name(s).toUpperCase(),away=name(a),home=name(h);
  const t=time instanceof Date?time.getTime():typeof time==="number"?time:Date.parse(name(time));
  const left=canonical(sport,away),right=canonical(sport,home);
  if(!leagues.includes(sport)||!left||!right||left===right||left==="away"||right==="home"||
    !Number.isFinite(t)||t<1e12||t>9e12)return null;
  const start=iso(t);
  return {fixture:[sport,left,right,start].join("|"),sport,away,home,start};
}

export function decide(r:ScanRow,locked:boolean){
  const check=priceCheck(r.price,r.model);
  r.ev=check.ev;
  r.required=check.required;
  function set(action:Action,reason:string){
    r.action=action;
    r.reason=reason+(!locked&&r.matchupDecision?" Matchup: "+r.matchupDecision.text:"");
  }
  if(locked)return set("LOCKED","Start reached or game unavailable. No new entries.");
  if(r.conflict)return set("PASS","Conflicting quotes or money and line signals. Do not rely on this line.");
  if(r.market!=="moneyline"&&r.line==null)return set("WAITING","No posted line.");
  if(r.price==null)return set("WAITING","No verified American price for this side.");
  if(r.model!=null){
    if(!check.clears)return set("PASS","Model return falls below the 2% threshold.");
    return set("LEAN","Model clears the 2% return threshold. Research only.");
  }
  if(r.money!=null&&r.tickets!=null){
    const gap=r.money-r.tickets;
    if(gap>=10)return set("WATCH","Money leads tickets by at least 10 points. No model confirmation.");
    if(gap<=-10)return set("PASS","Tickets lead money by at least 10 points.");
  }
  if(r.money==null||r.tickets==null)return set("WAITING","No model or complete split for this side.");
  set("PASS","No model or strong split supports this price.");
}

// The NFL ledger key does not contain the side or exact kickoff. Check the
// original terms too, and never use a player projection as a settled stat.
export function exactPropResult(p:any,saved:any):ScanResult|undefined{
  if(!p?.id||!saved||saved.privateTracking||!Number.isFinite(p.line)||
    Date.parse(p.gameTime)!==Date.parse(saved.gameTime)||
    !["team","opponent","playerName","market","pickSide"].every(k=>p[k]&&p[k]===saved[k])||
    p.line!==saved.line||!["win","loss","push","void"].includes(saved.result))return;
  return saved.result;
}

// Index only consistent, completed stat evidence. A different logged line can
// supply a final stat for retrospective display, never its ticket grade.
export function propEvidence(entries:any[]){
  const stats=new Map<string,{actual:number;player?:string}|null>();
  const key=(p:any)=>JSON.stringify([p.team,p.opponent,p.playerName,p.market,Date.parse(p.gameTime)]);
  for(const p of entries){
    if(!p||p.privateTracking||!Number.isFinite(Date.parse(p.gameTime))||p.result==="pending")continue;
    const id=key(p),old=stats.get(id);
    const delta=(p.actual-p.line)*(p.pickSide==="Over"?1:-1);
    if(old===null||!Number.isFinite(p.line)||!Number.isFinite(p.actual)||!["Over","Under"].includes(p.pickSide)||
      p.result!==(delta>0?"win":delta<0?"loss":"push")||old&&(old.actual!==p.actual||
        old.player&&p.espnId&&old.player!==p.espnId))stats.set(id,null);
    else stats.set(id,{actual:p.actual,player:p.espnId||old?.player});
  }
  return (p:any)=>{
    const stat=stats.get(key(p));
    if(!stat||!p.team||!p.opponent||!Number.isFinite(p.line)||stat.player&&p.espnId&&stat.player!==p.espnId)return;
    return stat.actual;
  };
}

// Read-only comparison at the visible line, not paper settlement. No units.
export function retrospective(r:ScanRow,score:Score):ScanResult{
  if(r.conflict||r.market==="prop"||r.market!=="moneyline"&&!Number.isFinite(r.line))return "ungraded";
  const diff=r.market==="total"?(score.away+score.home-r.line!)*(r.side==="over"?1:-1):
    (score.away-score.home)*(r.side==="away"?1:-1)+(r.line??0);
  return diff>0?"win":diff<0?"loss":"push";
}

export function scan(data:Input,now:number,ledger?:()=>any[],profiles?:MatchupBoard){
  const games=new Map<string,Game>(), rows=new Map<string,ScanRow>();
  const locked=new Set<string>(), conflicts=new Set<string>(), finals=new Map<string,Score>();
  const disputed=new Set<string>();
  const live=new Set<string>(),finished=new Set<string>(),held=new Set<string>();
  const props=new Map<string,number|undefined>();
  let lookup:ReturnType<typeof propEvidence>|undefined;
  const unmatched:Record<string,number>={};
  const miss=(key:string)=>{unmatched[key]=(unmatched[key]??0)+1};
  function row(g:Game,market:Market,side:Side,source:string,prop=""){
    const id=[g.fixture,market,side,prop.toLowerCase()].join("|");
    let r=rows.get(id);
    if(!r){
      r={...g,id,market,side,prop,line:null,price:null,model:null,money:null,tickets:null,
        open:null,conflict:false,sources:[],action:"WAITING",reason:"",required:null,ev:null};
      rows.set(id,r);
    }
    if(!r.sources.includes(source))r.sources.push(source);
    return r;
  }
  function add(key:string,g:Game|null){
    if(!g){miss(key);return}
    const game=games.get(g.fixture)??g;
    games.set(g.fixture,game);
    for(const side of ["home","away"] as const){
      row(game,"moneyline",side,key);
      row(game,"spread",side,key);
    }
    for(const side of ["over","under"] as const)row(game,"total",side,key);
    return game;
  }
  function final(g:Game,a:unknown,h:unknown){
    locked.add(g.fixture);
    if(Date.parse(g.start)>now||disputed.has(g.fixture))return;
    const score=(v:unknown)=>typeof v==="string"&&/^\d+$/.test(v)?Number(v):num(v);
    const away=score(a),home=score(h);
    if(away==null||home==null||![away,home].every(v=>Number.isInteger(v)&&v>=0))return;
    const prev=finals.get(g.fixture);
    if(prev&&(prev.away!==away||prev.home!==home)){
      finals.delete(g.fixture);disputed.add(g.fixture);miss("disputed finals");return;
    }
    finals.set(g.fixture,{away,home});
  }
  function quote(r:ScanRow,line:number|null,odds:unknown){
    if(r.market!=="moneyline"&&line==null)return;
    if(r.line!=null&&r.line!==line){r.conflict=true;r.price=null;return}
    r.line=line;
    r.price??=price(odds);
  }
  for(const key of ["today","next","week","previous"])for(const x of data[key]??[]){
    const game=fixture(x?.sport,x?.awayTeam,x?.homeTeam,x?.gameTime);
    if(!game){miss(key);continue}
    if(/live|progress|halftime/i.test(x.status))live.add(game.fixture);
    if(/cancel|postpon|suspend|forfeit/i.test(x.status))held.add(game.fixture);
    if(/final|complete/i.test(x.status))finished.add(game.fixture);
    if(x.status==="final")final(game,x.finalScore?.away,x.finalScore?.home);
    if(key==="previous")continue;
    const g=add(key,game)!;
    if(/live|progress|final|cancel|postpon|suspend|started|complete|closed|halftime/i.test(x.status))locked.add(g.fixture);
    if(x.verify?.status==="conflict"||x.sourceCheck?.status==="conflict")conflicts.add(g.fixture);
    for(const m of ["moneyline","spread","total"] as const){
      const q=x[m];
      if(!q)continue;
      const veto=conflict({...x,sport:g.sport},m==="moneyline"?"ml":m);
      for(const s of (m==="total"?["over","under"]:["away","home"]) as Side[]){
        const r=row(g,m,s,key);
        r.conflict||=veto;
        const line=(v:number)=>num(v)==null?null:m==="spread"&&s==="home"?-v:v;
        quote(r,m==="moneyline"?null:line(q.current),m==="moneyline"?q[s+"Current"]:q[s+"Odds"]);
        if(r.price==null&&m!=="moneyline"&&r.line!=null&&Array.isArray(x.sourceCheck?.books)){
          const field=m==="spread"?s+"SpreadOdds":s+"Odds";
          const book=x.sourceCheck.books.find((b:any)=>name(b?.book)&&validPrice(b[field])&&
            (m==="spread"?b.awaySpread:b.total)===q.current);
          if(book){
            quote(r,line(q.current),book[field]);
            if(!r.sources.includes(book.book))r.sources.push(book.book);
          }
        }
        r.open??=m==="moneyline"?price(q[s+"Open"]):line(q.open);
        r.tickets??=pct(q[s+"Public"]);
        r.money??=pct(q[s+"Money"]);
      }
    }
  }
  for(const x of data.nfl??[]){
    const g=add("nfl",fixture("NFL",x?.awayTeam,x?.homeTeam,x?.commenceTime));
    if(!g)continue;
    for(const s of ["home","away"] as const){
      const r=row(g,"moneyline",s,"nfl");
      if(s===x.pickSide){
        quote(r,null,x.pickML);
        r.model=probability(x.modelWinPct);
        r.tickets??=pct(x.publicBetPct);
      }
      if(num(x.spread)!=null)quote(row(g,"spread",s,"nfl"),s==="home"?x.spread:-x.spread,null);
    }
    for(const s of ["over","under"] as const)quote(row(g,"total",s,"nfl"),num(x.total),null);
  }
  for(const x of data.props??[]){
    const home=x?.homeAway==="home";
    if(!name(x?.playerName)||!name(x.market)||!["home","away"].includes(x.homeAway)||!["Over","Under"].includes(x.pickSide)){miss("props");continue}
    const g=add("props",fixture("NFL",home?x.opponent:x.team,home?x.team:x.opponent,x.gameTime));
    if(!g)continue;
    const r=row(g,"prop",x.pickSide.toLowerCase(),"props",x.playerName+" · "+x.market);
    if(ledger&&Date.parse(g.start)<=now){
      lookup??=propEvidence(ledger());
      const actual=lookup(x);
      props.set(r.id,props.has(r.id)&&props.get(r.id)!==actual?undefined:actual);
    }
    quote(r,num(x.line),x.priceAmerican);
    r.model=probability(x.modelPct);
  }
  for(const x of data.bts??[]){
    const [away,home]=name(x?.game?.matchup).split(" @ ");
    if(!name(x?.name)){miss("bts");continue}
    const g=add("bts",fixture("MLB",away,home,x.game?.gameStartMs));
    if(!g)continue;
    const r=row(g,"prop","over","bts",x.name+" · Hits");
    if(x.gradedFinal===true&&Number.isInteger(x.hits)&&x.hits>=0&&
      x.result===(x.hits>0?"win":"loss"))props.set(r.id,props.has(r.id)?undefined:x.hits);
    quote(r,0.5,null);
    r.model=probability(x.hitProbability);
  }
  for(const x of data.open??[]){
    if(x?.status!=="open"||x.privateTracking||!leagues.includes(name(x.sport).toUpperCase()))continue;
    if(/kalshi|polymarket/i.test(x.source)){miss("contracts");continue}
    if(!["moneyline","spread","total","player_prop"].includes(x.betType)||x.isFuture||x.isFutures||
      x.betType==="player_prop"&&!name(x.playerName)){miss("open market");continue}
    const stat=name(x.teamStats?.statType||x.statName).toLowerCase().replace(/_/g," ");
    const mlb=name(x.sport).toUpperCase()==="MLB"&&x.betType==="player_prop";
    const overOnly=mlb&&["stolen bases","home runs"].includes(stat);
    if(mlb&&(["triples","hits+runs+rbis","h+r+rbi"].includes(stat)||
      overOnly&&name(x.teamStats?.pickSide).toUpperCase()==="UNDER")){miss("excluded MLB");continue}
    const g=add("open",fixture(x.sport,x.awayTeam,x.homeTeam,x.gameTime));
    if(!g)continue;
    const pick=name(x.title).split(" — ")[1]??"";
    // Underdog and the free game-line adapter can substitute -110 when no quote exists.
    const posted=(v:unknown)=>v===-110&&(x.source==="underdog"||
      x.source==="draftkings"&&x.betType!=="moneyline")?null:price(v);
    if(x.betType==="total"||x.playerName){
      const prop=x.playerName?[x.playerName,x.statName??x.betType].join(" · "):"";
      for(const s of ["over","under"] as const){
        if(overOnly&&s==="under")continue;
        const reverse=x.source==="draftkings"&&/^under$/i.test(pick);
        const raw=(s==="over")!==reverse?x.overOdds:x.underOdds;
        const odds=posted(raw);
        if(prop&&raw==null&&price(x[s==="over"?"underOdds":"overOdds"]))continue;
        quote(row(g,prop?"prop":"total",s,"open",prop),num(x.line),odds);
      }
    }else if(["moneyline","spread"].includes(x.betType)){
      const side=(["home","away"] as const).find(s=>pick===x[s+"Team"]||pick.startsWith(x[s+"Team"]+" "));
      if(!side){miss("open side");continue}
      const line=x.betType==="spread"?num(x.line):null;
      // The legacy Action Network scanner can copy the home price to a missing away spread.
      const uncertain=x.source==="actionnetwork"&&x.betType==="spread"&&side==="away";
      quote(row(g,x.betType,side,"open"),line,uncertain?null:posted(x.overOdds));
      if(x.source==="draftkings"&&price(x.underOdds))
        quote(row(g,x.betType,side==="home"?"away":"home","open"),line==null?null:-line,posted(x.underOdds));
    }else miss("open market");
  }
  // Match only against non-live fixtures, never against another nickname.
  const scheduled=Array.from(games.values());
  const aliases=new Map<string,string>();
  const matches=(sport:string,full:string,short:string)=>{
    const team=canonical(sport,full),nick=canonical(sport,short);
    return team===nick||nick.length>=4&&team.endsWith(nick);
  };
  for(const x of data.live??[]){
    const team=(s:string)=>Array.isArray(x?.teams)?x.teams.find((t:any)=>t?.homeAway===s):null;
    const a=team("away"),h=team("home");
    const raw=fixture(x?.sport,a?.displayName,h?.displayName,x?.date);
    if(!raw){miss("live");continue}
    const candidates=games.has(raw.fixture)?[]:scheduled.filter(g=>g.sport===raw.sport&&g.start===raw.start&&
      matches(g.sport,g.away,raw.away)&&matches(g.sport,g.home,raw.home));
    const g=add("live",candidates.length===1?candidates[0]:raw)!;
    if(g.fixture!==raw.fixture)aliases.set(raw.fixture,g.fixture);
    if(x.status?.state!=="pre")locked.add(g.fixture);
    if(x.status?.state==="in")live.add(g.fixture);
    if(x.status?.completed===true||x.status?.state==="post")finished.add(g.fixture);
    if(/cancel|postpon|suspend|forfeit/i.test(x.status?.description))held.add(g.fixture);
    // The live-score adapters substitute zero for missing scores. Wait for the
    // previous-day feed to confirm shutouts instead of settling placeholders.
    if(x.status?.completed===true&&x.status.state==="post"&&Number(a.score)>0&&Number(h.score)>0&&
      !/cancel|postpon|suspend|delay|forfeit/i.test(x.status.description))final(raw,a.score,h.score);
  }
  // Keep the journal's exact-key finals intact. Only the read-only scan
  // may show a nickname score on a full-name row.
  const displayFinals=new Map(finals);
  for(const [from,to] of Array.from(aliases)){
    const score=finals.get(from),existing=displayFinals.get(to);
    if(disputed.has(from)||score&&existing&&(score.away!==existing.away||score.home!==existing.home))
      disputed.add(to);
    else if(score)displayFinals.set(to,score);
  }
  const result=Array.from(rows.values());
  const compare=matchupLookup(profiles,now);
  for(const r of result){
    r.conflict||=conflicts.has(r.fixture);
    if(r.conflict)r.price=null;
    const closed=locked.has(r.fixture)||Date.parse(r.start)<=now;
    // The six team sides carry both directions. Never copy the same profile
    // into thousands of individual props or turn it into a player signal.
    if(!closed&&profiles&&r.market!=="prop"&&supportedSport(r.sport))
      Object.assign(r,reviewMatchup(compare,r.sport,r.away,r.home,r.start,r));
    decide(r,closed);
    if(r.action==="LOCKED"){
      const key=r.fixture,score=displayFinals.get(key);
      if(held.has(key)||disputed.has(key)||live.has(key)&&finished.has(key))r.outcome="ungraded";
      else {
        if(score)r.final=score;
        const actual=r.prop&&!r.conflict?props.get(r.id):undefined;
        if(live.has(key))r.outcome="live";
        else if(score&&!r.prop)r.outcome=retrospective(r,score);
        else if(actual!=null&&r.line!=null){
          r.actual=actual;
          const diff=(actual-r.line)*(r.side==="over"?1:-1);
          r.outcome=diff>0?"win":diff<0?"loss":"push";
        }else r.outcome=finished.has(key)||score?"ungraded":"pending";
      }
    }
  }
  return {rows:result.sort((a,b)=>a.start.localeCompare(b.start)),finals,unmatched};
}

export function grade(r:ScanRow,score:Score){
  if(r.conflict||r.market==="prop"||!validPrice(r.price)||r.action==="LOCKED"||r.market!=="moneyline"&&r.line==null)return null;
  const margin=r.market==="total"?(score.away+score.home-r.line!)*(r.side==="over"?1:-1):
    (score.away-score.home)*(r.side==="away"?1:-1)+(r.line??0);
  return {result:margin>0?"won":margin<0?"lost":"push",units:margin>0?decimal(r.price)-1:margin<0?-1:0};
}
