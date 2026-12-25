import {club,decimal,iso,priceCheck,validPrice} from "./ml-pricing";
import {NFL_TEAMS} from "./club-directory";
import {conflict} from "../shared/signal-conflict";
import type {Game,ScanRow,Action,Side,Market} from "../shared/coverage";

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
  function set(action:Action,reason:string){r.action=action;r.reason=reason}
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

export function scan(data:Input,now:number){
  const games=new Map<string,Game>(), rows=new Map<string,ScanRow>();
  const locked=new Set<string>(), conflicts=new Set<string>(), finals=new Map<string,Score>();
  const disputed=new Set<string>();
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
  for(const x of data.live??[]){
    const team=(s:string)=>Array.isArray(x?.teams)?x.teams.find((t:any)=>t?.homeAway===s):null;
    const a=team("away"),h=team("home");
    const g=add("live",fixture(x?.sport,a?.displayName,h?.displayName,x?.date));
    if(!g)continue;
    if(x.status?.state!=="pre")locked.add(g.fixture);
    // The live-score adapters substitute zero for missing scores. Wait for the
    // previous-day feed to confirm shutouts instead of settling placeholders.
    if(x.status?.completed===true&&x.status.state==="post"&&Number(a.score)>0&&Number(h.score)>0&&
      !/cancel|postpon|suspend|delay|forfeit/i.test(x.status.description))final(g,a.score,h.score);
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
    quote(r,num(x.line),x.priceAmerican);
    r.model=probability(x.modelPct);
  }
  for(const x of data.bts??[]){
    const [away,home]=name(x?.game?.matchup).split(" @ ");
    if(!name(x?.name)){miss("bts");continue}
    const g=add("bts",fixture("MLB",away,home,x.game?.gameStartMs));
    if(!g)continue;
    const r=row(g,"prop","over","bts",x.name+" · Hits");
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
  const result=Array.from(rows.values());
  for(const r of result){
    r.conflict||=conflicts.has(r.fixture);
    if(r.conflict)r.price=null;
    decide(r,locked.has(r.fixture)||Date.parse(r.start)<=now);
  }
  return {rows:result.sort((a,b)=>a.start.localeCompare(b.start)),finals,unmatched};
}

export function grade(r:ScanRow,score:Score){
  if(r.conflict||r.market==="prop"||!validPrice(r.price)||r.action==="LOCKED"||r.market!=="moneyline"&&r.line==null)return null;
  const margin=r.market==="total"?(score.away+score.home-r.line!)*(r.side==="over"?1:-1):
    (score.away-score.home)*(r.side==="away"?1:-1)+(r.line??0);
  return {result:margin>0?"won":margin<0?"lost":"push",units:margin>0?decimal(r.price)-1:margin<0?-1:0};
}
