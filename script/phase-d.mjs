// Offline only. No application bootstrap, network, persistent writes or pick changes.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { validPrice, decimal } from "../server/ml-pricing.ts";
import { retailMarket } from "../server/ml-model.ts";

const leagues = ["nfl","nba","nhl","mlb"];
const bands = ["ML <60","ML 60–<70","ML 70–<80","ML 80+"];
const markets = ["ML all",...bands,"Spread","Total"];
const splitRules = ["Money gap ≥10","Tickets ≥70"];
const checkpoints = ["T−60","T−5"];
const implied = a => 1/decimal(a);
const score = n => Number.isInteger(n) && n>=0;
const settled = (lg,h,a) => score(h) && score(a) && (h!==a || lg==="nfl");
const validPair = (a,b) => validPrice(a) && validPrice(b) &&
  implied(a)+implied(b)>=1-1e-10 && implied(a)+implied(b)<=1.12+1e-10;
const one = (day,price,margin) => ({day,price,result:margin===0?0:Math.sign(margin)});
const pct = x => x==null ? "n/a" : (100*x).toFixed(2)+"%";
const fmt = x => x==null ? "n/a" : x.toFixed(2);
function unique(rows,key) {
  const counts = new Map();
  for (const r of rows) counts.set(key(r),(counts.get(key(r))??0)+1);
  return rows.filter(r=>counts.get(key(r))===1);
}

export function favorite(day,a,b,margin) {
  if (!validPair(a,b) || !Number.isFinite(margin) || Math.abs(implied(a)-implied(b))<1e-10) return null;
  const first=implied(a)>implied(b);
  return {...one(day,first?a:b,first?margin:-margin),first};
}

export function stats(rows) {
  let w=0,l=0,units=0,stress=0,cost=0;
  const days=new Map();
  for (const {day,price,result} of rows) {
    if (!validPrice(price) || ![-1,0,1].includes(result)) throw Error("Invalid bet");
    const p=implied(price);
    const net=result>0 ? decimal(price)-1 : result;
    units+=net;
    stress+=result>0 ? 1/Math.min(1,p+.02)-1 : result;
    if (result) { cost+=p; if (result>0) w++; else l++; }
    const d=days.get(day)??{units:0,n:0};
    d.units+=net; d.n++; days.set(day,d);
  }
  const n=w+l, risk=rows.length, rate=n?w/n:null, be=n?cost/n:null, roi=risk?units/risk:null;
  const z=3.5, k=days.size;
  const low=n ? (rate+z*z/(2*n)-z*Math.sqrt(rate*(1-rate)/n+z*z/(4*n*n)))/(1+z*z/n):null;
  const variance=Array.from(days.values()).reduce((s,d)=>s+(d.units-roi*d.n)**2,0);
  const roiLow=k>=2 ? roi-z*Math.sqrt(k/(k-1)*variance)/risk : null;
  const ok=n>=100 && rate>=.7 && rate>=be+.02 && units>0 && stress>0;
  return {n,w,l,push:risk-n,days:k,rate,be,units,stress,roi,low,roiLow,ok};
}
export function passes(early,late) {
  return early.ok && late.ok && late.low>late.be && late.roiLow!=null && late.roiLow>0;
}

export function archiveSelection(g,lg) {
  const [day,,post,h,a,hs,as,hp,ap,line,spH,spA,total,over,under]=g;
  const picks={};
  if (post!==0 || !h || !a || h===a || !settled(lg,hs,as)) return picks;
  const ml=favorite(day,hp,ap,hs-as);
  if (ml) {
    const p=implied(ml.price);
    picks["ML all"]=ml;
    picks[bands[p<.6?0:p<.7?1:p<.8?2:3]]=ml;
  }
  if (Number.isFinite(line)) picks.Spread=favorite(day,spH,spA,hs-as+line);
  if (Number.isFinite(total)&&total>0) picks.Total=favorite(day,over,under,hs+as-total);
  return picks;
}

export function splitSelection(g) {
  const m=g.ml;
  if (!m || !settled(g.lg,g.ap,g.hp)) return {};
  const pick=favorite(g.d,m[2],m[3],g.ap-g.hp);
  if (!pick) return {};
  const pair=i=>[m[i],m[i+1]].every(x=>Number.isFinite(x)&&x>=0&&x<=100) &&
    Math.abs(m[i]+m[i+1]-100)<=1;
  if (!pair(4)) return {};
  const i=pick.first?0:1, tickets=m[4+i];
  return {[splitRules[0]]:pair(7)&&m[7+i]-tickets>=10?pick:null,
    [splitRules[1]]:tickets>=70?pick:null};
}

export function tickPrice(events,at) {
  const ticks=events.filter(t=>Number.isFinite(t[0]) && t[0]<=at);
  if (!ticks.length) return null;
  const ts=ticks.reduce((s,t)=>Math.max(s,t[0]),-Infinity);
  const latest=ticks.filter(t=>t[0]===ts);
  const price=latest[0][1];
  if (at-ts>1800 || !validPrice(price) ||
    latest.some(t=>t[1]!==price || t[2]!==null || ![false,0].includes(t[3]))) return null;
  return price;
}
function timed(g,streams,minutes) {
  const at=Date.parse(g.start)/1000-minutes*60;
  const quotes=[];
  for (const [book,label] of [["draftkings","DraftKings"],["fanduel","FanDuel"],["betmgm","BetMGM"]]) {
    const leg=name=>{
      const found=streams.filter(s=>s.m==="moneyline" && s.b===label && s.n===name);
      return found.length===1 ? tickPrice(found[0].e,at):null;
    };
    const home=leg(g.home),away=leg(g.away);
    if (!validPair(home,away)) return null;
    quotes.push({book,home,away,fair:implied(home)/(implied(home)+implied(away))});
  }
  const offer=retailMarket(quotes);
  if (!offer) return null;
  return {...one(g.start.slice(0,10),offer.price,offer.side==="home"?g.hs-g.as:g.as-g.hs),side:offer.side};
}

export function logged(rows) {
  const byTime=rows.filter(r=>r.permanentId && !r.privateTracking &&
    Date.parse(r.loggedAt)<Date.parse(r.gameTime)).sort((a,b)=>Date.parse(a.loggedAt)-Date.parse(b.loggedAt));
  const seen=new Set(),out=[];
  for (const r of byTime) {
    const q=r.grade;
    if (!q || (q.kind==="prop" && (!q.fixtureId || !(q.playerId??q.playerName) || !q.market))) continue;
    const key=q.kind==="prop" ? [r.sport,q.fixtureId,q.playerId??q.playerName,q.market].join("|")
      : q.kind==="pow" ? [r.date,r.matchup,q.market,r.pick].join("|"):r.permanentId;
    if (seen.has(r.permanentId)||seen.has(key)) continue;
    seen.add(r.permanentId); seen.add(key);
    const price=Number(String(r.odds??"").replace("−","-"));
    if (!validPrice(price) || r.dropped || r.boardStatus!=="recommended" ||
      !(Date.parse(r.gradedAt)>=Date.parse(r.gameTime)) || !["won","lost","push"].includes(r.result)) continue;
    out.push({...one(r.date,price,r.result==="won"?1:r.result==="lost"?-1:0),
      label:r.sport+" "+(q.kind==="prop"?"props":q.market)});
  }
  return out;
}

function run(tickDir,logFile) {
  const rows=[],notes=[],hash=createHash("sha256");
  const read=file=>{
    const buf=readFileSync(file);
    hash.update(buf);
    return JSON.parse(buf);
  };
  const data=file=>read(new URL("../server/data/"+file+".json",import.meta.url));
  function screen(lg,rules,entries) {
    for (const rule of rules) {
      const period=late=>stats(entries.filter(e=>e.late===late).map(e=>e.picks[rule]).filter(Boolean));
      const a=period(false),b=period(true);
      rows.push({lg,rule,a,b,pass:passes(a,b)});
    }
  }
  const splits=data("fade-public").games;
  for (const lg of leagues) {
    const file=data("parlay-history-"+lg);
    if (file.sport!==lg || file.columns.join()!=="date,season,post,home,away,hs,as,mlHome,mlAway,spreadHome,spreadHomeOdds,spreadAwayOdds,total,overOdds,underOdds") throw Error("Unexpected archive");
    const reg=file.games.filter(g=>g[2]===0);
    const archive=unique(reg,g=>[g[0],g[3],g[4]].join("|"));
    screen(lg,markets,archive.map(g=>({late:g[1]>=(lg==="mlb"?2026:2025),picks:archiveSelection(g,lg)})));
    const split=unique(splits.filter(g=>g.lg===lg && /^\d{8}$/.test(g.d)),g=>g.id??JSON.stringify(g));
    screen(lg,splitRules,split.map(g=>({late:g.d>=(lg==="mlb"?"20260701":"20260101"),picks:splitSelection(g)})));
    notes.push(lg+": "+file.from+" to "+file.through+"; "+reg.length+" regular-season rows, "+
      (reg.length-archive.length)+" ambiguous removed, "+archive.filter(g=>!settled(lg,g[5],g[6])).length+
      " unresolved removed; "+split.length+" separate split records before score and price checks.");
  }
  if (tickDir) {
    const fixtures=new Map(),hist=new Map();
    for (const file of ["sample.json","todo.json","todo_nfl.json"]) {
      for (const g of read(join(tickDir,file))) {
        const prev=fixtures.get(g.id);
        if (prev && ["start","lg","home","away","hs","as"].some(k=>prev[k]!==g[k])) throw Error("Fixture conflict");
        fixtures.set(g.id,g);
      }
    }
    for (const file of readdirSync(tickDir).filter(f=>/^hist_.*\.json$/.test(f)).sort()) {
      for (const h of read(join(tickDir,file))) {
        if (hist.has(h.id)) throw Error("Duplicate tick history");
        hist.set(h.id,h.odds??[]);
      }
    }
    for (const lg of leagues) {
      const games=unique(Array.from(fixtures.values()).filter(g=>g.lg===lg && hist.has(g.id) &&
        settled(lg,g.hs,g.as)&&Number.isFinite(Date.parse(g.start))),g=>[g.start,g.home,g.away].join("|"));
      const entries=games.map(g=>({late:Date.parse(g.start)>=Date.parse("2026-11-01T00:00:00Z"),
        picks:{"T−60":timed(g,hist.get(g.id),60),"T−5":timed(g,hist.get(g.id),5)}}));
      screen(lg,checkpoints,entries);
      const paired=entries.map(e=>[e.picks["T−60"],e.picks["T−5"]]).filter(([a,b])=>a&&b&&a.side===b.side);
      notes.push(lg+": "+games.length+" with history records; "+paired.length+" matched timing pairs; units T−60 / T−5: "+
        (paired.length ? [0,1].map(i=>fmt(stats(paired.map(p=>p[i])).units)).join(" / "):"n/a")+".");
    }
  }
  const record=s=>[s.w,s.l,s.push].join("-");
  const summary=s=>[record(s),pct(s.rate),pct(s.be),fmt(s.units),pct(s.roi),fmt(s.stress)].join(" | ");
  const report=["# Phase D1: offline results","",rows.filter(x=>x.pass).length+" of "+rows.length+
    " screens passed both periods. No production decisions. See [protocol](phase-d-protocol.md).","",
    rows.filter(x=>x.a.n>=100 && x.b.n>=100).length+" screens had 100 decisions in each period; "+
    rows.filter(x=>!x.a.n && !x.b.n).length+" had no decisions in either period. Screens overlap and must not be added together.","",
    "W-L-P includes pushes. BE is mean break-even on decisions. Stress is units at two percentage points worse. Zero bets means no evidence.",""];
  for (const [key,label] of [["a","Earlier period"],["b","Later period"]]) {
    report.push("## "+label,"","League | Screen | W-L-P | Wins | BE | Units | ROI | Stress | Win lower | ROI lower | Both pass",
      "---|---|---|---|---|---|---|---|---|---|---");
    for (const r of rows) report.push([r.lg,r.rule,summary(r[key]),pct(r[key].low),pct(r[key].roiLow),r.pass?"Yes":"No"].join(" | "));
    report.push("");
  }
  if (logFile) {
    const log=read(logFile).rows, bets=logged(log);
    report.push("## Saved board audit","","Of "+log.length+" rows, "+bets.length+" qualified. This is not another strategy screen.","",
      "Market | W-L-P | Wins | BE | Units | ROI | Stress","---|---|---|---|---|---|---");
    for (const key of ["Overall",...Array.from(new Set(bets.map(b=>b.label))).sort()])
      report.push(key+" | "+summary(stats(bets.filter(b=>key==="Overall"||b.label===key))));
  }
  report.push("","## Coverage","",...notes.map(s=>"- "+s),"","Input bytes in processing order, SHA-256: "+hash.digest("hex")+".");
  console.log(report.join("\n"));
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) run(...process.argv.slice(2));
