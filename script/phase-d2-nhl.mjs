// Run offline with node --import tsx. No provider or application calls.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseSavantCsv } from "../server/savant-statcast.ts";
import { decimal, validPrice } from "../shared/ticket-guidance.ts";

const probability = a => 1 / decimal(a);
const pair = (a,b) => validPrice(a) && validPrice(b) &&
  probability(a)+probability(b)>=1-1e-10 && probability(a)+probability(b)<=1.12+1e-10;
const pct = n => n==null ? "n/a" : (100*n).toFixed(2)+"%";
const num = n => n==null ? "n/a" : n.toFixed(2);
const rate = (a,b) => b ? a/b : null;
const labels = ["All shorter prices","Rest vs back-to-back","Team .910","Team +.010",
  "Team +.010 rested","Projected .910","Projected +.010","Projected +.010 rested",
  "Projected +.010 rested ≤70%"];
const periods = ["2018–21","2022–23","2024–26"];
const period = season => season<2022 ? 0 : season<2024 ? 1 : 2;
const key = (date,home,away) => [date,home,away].join("/");
const counts = (rows,fn) => {
  const m=new Map();
  for (const r of rows) m.set(fn(r),(m.get(fn(r))??0)+1);
  return m;
};

function saveRate(starts,min,shots) {
  if (starts.length<min) return null;
  let faced=0,saved=0;
  for (const r of starts) {
    if (!Number.isInteger(r.shotsAgainst) || !Number.isInteger(r.saves) ||
        r.saves<0 || r.shotsAgainst<r.saves) return null;
    faced+=r.shotsAgainst; saved+=r.saves;
  }
  return faced>=shots ? saved/faced : null;
}

// The entire index is season-local. Never read the target day's identity or stats.
export function history(rows) {
  const teams=new Map(),players=new Map(),games=new Map();
  const add=(map,k,r)=>{ if (!map.has(k)) map.set(k,[]); map.get(k).push(r); };
  for (const r of rows.filter(r=>r.gamesStarted===1 && String(r.gameId).slice(4,6)==="02")
    .sort((a,b)=>a.gameDate.localeCompare(b.gameDate))) {
    if (!r.playerId || !["R","H"].includes(r.homeRoad)) throw Error("Invalid starter");
    const [h,a]=r.homeRoad==="H"?[r.teamAbbrev,r.opponentTeamAbbrev]:[r.opponentTeamAbbrev,r.teamAbbrev];
    add(games,key(r.gameDate,h,a),r);
    add(teams,r.teamAbbrev,r);
    add(players,r.playerId,r);
  }
  for (const group of games.values()) {
    if (group.length!==2 || group[0].gameId!==group[1].gameId || group[0].homeRoad===group[1].homeRoad ||
        group[0].playerId===group[1].playerId) throw Error("Ambiguous NHL game");
  }
  for (const group of teams.values()) {
    if (counts(group,r=>r.gameDate).size!==group.length) throw Error("Ambiguous team date");
  }
  function features(team,day) {
    const prior=(teams.get(team)??[]).filter(r=>r.gameDate<day);
    const five=prior.slice(-5);
    const id=five.length===5 ? Array.from(counts(five,r=>r.playerId)).find(([,n])=>n>=3)?.[0] : null;
    const personal=id ? players.get(id).filter(r=>r.gameDate<day).slice(-10) : [];
    return {id:id??null,team:saveRate(prior.slice(-10),10,200),goalie:saveRate(personal,5,120),
      rest:prior.length ? Date.parse(day)-Date.parse(prior.at(-1).gameDate)>86400000 : null};
  }
  return {games,features};
}

// CSV prices are indexed by venue side, not by which team is favored.
export function prices(r) {
  const h=Number(r.spread_close_price_home),a=Number(r.spread_close_price_away);
  const line=Number(r.spread_close_home);
  if (Math.abs(line)!==1.5 || !pair(h,a)) return null;
  const side=probability(h)===probability(a)?null:probability(h)>probability(a)?"home":"away";
  const plus=line===1.5?"home":"away";
  const mh=Number(r.ml_close_home),ma=Number(r.ml_close_away);
  const ml=pair(mh,ma) && probability(mh)!==probability(ma) && r.ml_close_suspect==="False"
    ? probability(mh)>probability(ma)?"home":"away" : null;
  return {home:h,away:a,line,side,plus,ml};
}

// Return null for unavailable/ineligible comparisons, false when only the
// threshold fails. This lets controls include every comparable observation.
export function signals(us,them,p) {
  const gap=(a,b)=>a!=null && b!=null ? a-b>=.010-1e-12 : null;
  const team=gap(us.team,them.team),goalie=gap(us.goalie,them.goalie);
  return [true,us.rest!=null && them.rest!=null ? us.rest && !them.rest : null,
    us.team==null?null:us.team>=.910,team,us.rest?team:null,
    us.goalie==null?null:us.goalie>=.910,goalie,us.rest?goalie:null,
    us.rest && p<=.70 ? goalie:null];
}

export function grade(r,market,side) {
  const margin=Number(r.home_score)-Number(r.away_score)+market.line;
  const price=market[side],p=probability(price);
  const win=side==="home"?margin>0:margin<0;
  return {date:r.date,win,p,net:win?decimal(price)-1:-1,stress:win?1/Math.min(1,p+.02)-1:-1};
}

export function stats(rows) {
  const n=rows.length,days=new Map();
  if (!n) return {n,w:0,ok:false};
  let w=0,units=0,cost=0,stress=0;
  for (const r of rows) {
    w+=Number(r.win); units+=r.net; cost+=r.p; stress+=r.stress;
    const d=days.get(r.date)??{n:0,u:0};
    d.n++; d.u+=r.net; days.set(r.date,d);
  }
  const hit=w/n,be=cost/n,roi=units/n,z=3,k=days.size;
  const low=(hit+z*z/(2*n)-z*Math.sqrt(hit*(1-hit)/n+z*z/(4*n*n)))/(1+z*z/n);
  const v=Array.from(days.values()).reduce((s,d)=>s+(d.u-d.n*roi)**2,0);
  const floor=k<2?null:roi-z*Math.sqrt(k/(k-1)*v)/n;
  return {n,w,hit,be,units,roi,stress,low,floor,
    ok:n>=100 && hit>=.70 && hit>=be+.02 && units>0 && stress>0};
}
export function passed([a,b,c]) {
  return a.ok && b.ok && c.ok && c.low>c.be && c.floor!=null && c.floor>0;
}
const validScore=s=>/^\d+$/.test(s);
export function replay(lines,starters) {
  const index=history(starters),all=[],favorites=[],audit={rows:lines.length,duplicate:0,unresolved:0,
    unmatched:0,unpriced:0,equal:0,forecast:0,correct:0,ml:0,plusML:0};
  const identity=r=>key(r.date,r.home,r.away);
  const keys=counts(lines,identity);
  for (const r of lines) {
    if (keys.get(identity(r))!==1) { audit.duplicate++; continue; }
    if (!validScore(r.home_score)||!validScore(r.away_score)||Number(r.home_score)===Number(r.away_score)) {
      audit.unresolved++; continue;
    }
    const game=index.games.get(identity(r));
    if (!game) { audit.unmatched++; continue; }
    const m=prices(r);
    if (!m) { audit.unpriced++; continue; }
    if (m.ml) { audit.ml++; if (m.ml===m.plus) audit.plusML++; }
    all.push({plus:grade(r,m,m.plus),minus:grade(r,m,m.plus==="home"?"away":"home"),
      plusML:m.ml===m.plus,minusML:m.ml!=null && m.ml!==m.plus});
    if (!m.side) { audit.equal++; continue; }
    const other=m.side==="home"?"away":"home";
    const us=index.features(r[m.side],r.date),them=index.features(r[other],r.date);
    const flags=signals(us,them,probability(m[m.side]));
    favorites.push({...grade(r,m,m.side),flags,plus:m.side===m.plus});
    // Current starters are only used to score the rotation forecast.
    for (const [side,x] of [[m.side,us],[other,them]]) {
      if (x.id==null) continue;
      audit.forecast++;
      if (game.find(s=>s.teamAbbrev===r[side]).playerId===x.id) audit.correct++;
    }
  }
  return {audit,all,favorites};
}

function main(csv,folder) {
  if (!csv || !folder) throw Error("Supply nhl_lines.csv and a directory of season goalie files");
  const hash=createHash("sha256");
  const read=path=>{const bytes=readFileSync(path);hash.update(bytes);return bytes.toString("utf8");};
  const games=parseSavantCsv(read(csv)).filter(r=>r.sport==="nhl" && r.season_type==="reg");
  const groups=periods.map(()=>({all:[],favorites:[]}));
  const coverage=[],detail=[];
  for (let year=2018;year<=2026;year++) {
    const lines=games.filter(g=>Number(g.season)===year);
    const starts=JSON.parse(read(join(folder,"goalies_"+year+(year+1)+".json")));
    if (!lines.length || !starts.length || starts.some(s=>!String(s.gameId).startsWith(String(year)))) throw Error("Wrong season "+year);
    const {audit,all,favorites}=replay(lines,starts);
    const g=groups[period(year)];
    g.all.push(...all); g.favorites.push(...favorites);
    const selected=favorites.filter(r=>r.flags[8]);
    const s=stats(selected),plus=stats(selected.filter(r=>r.plus)),minus=stats(selected.filter(r=>!r.plus));
    detail.push([year,s.w+"-"+(s.n-s.w),pct(s.hit),num(s.units),pct(s.roi),
      plus.n,num(plus.units),minus.n,num(minus.units)].join(" | "));
    coverage.push([year,audit.rows,audit.duplicate,audit.unresolved,audit.unmatched,audit.unpriced,
      audit.equal,favorites.length,audit.correct+"/"+audit.forecast,pct(rate(audit.correct,audit.forecast)),
      audit.plusML+"/"+audit.ml].join(" | "));
  }
  const screens=labels.map((label,i)=>groups.map(g=>{
    const selected=stats(g.favorites.filter(r=>r.flags[i]));
    const control=stats(g.favorites.filter(r=>r.flags[i]!=null));
    return {selected,control};
  }));
  const survivors=screens.filter(s=>passed(s.map(x=>x.selected))).length;
  const out=["# Phase D2: NHL puck-line replay","",survivors+" of "+labels.length+
    " rules qualified for further paper testing. No activation. See [protocol and limitations](phase-d2-nhl.md).","",
    "One unit risked per play. BE = mean implied win requirement. Stress = units after a two-point increase in each implied price. Control = same eligible pool without the threshold; it includes the selected games. All figures use sportsbook prices.",""];
  const show=s=>[s.w+"-"+(s.n-s.w),pct(s.hit),pct(s.be),num(s.units),pct(s.roi),num(s.stress)];
  groups.forEach((g,j)=>{
    out.push("## Season starts "+periods[j],"","Rule | W-L | Hit | BE | Units | ROI | Stress | Control N | Control ROI | Win lower | ROI lower",
      "---|---|---|---|---|---|---|---|---|---|---");
    labels.forEach((label,i)=>{
      const {selected:s,control:c}=screens[i][j];
      out.push([label,...show(s),c.n,pct(c.roi),pct(s.low),pct(s.floor)].join(" | "));
    });
    out.push("","Listed side (descriptive only) | W-L | Hit | BE | Units | ROI | Stress","---|---|---|---|---|---|---");
    for (const [name,rows] of [["All +1.5",g.all.map(x=>x.plus)],["All −1.5",g.all.map(x=>x.minus)],
      ["Moneyline favorite +1.5",g.all.filter(x=>x.plusML).map(x=>x.plus)],
      ["Moneyline favorite −1.5",g.all.filter(x=>x.minusML).map(x=>x.minus)],
      ["Shorter puck price +1.5",g.favorites.filter(x=>x.plus)]])
      out.push([name,...show(stats(rows))].join(" | "));
    out.push("");
  });
  out.push("## Rule 9 by season and side (post-run diagnostic only)","",
    "Season | W-L | Hit | Units | ROI | +1.5 N | +1.5 units | −1.5 N | −1.5 units",
    "---|---|---|---|---|---|---|---|---",...detail,"",
    "## Coverage","","Season | Input | Duplicate | Score issue | Unmatched | Line/odds issue | Equal | Shorter side | Correct starters | Accuracy | ML favorite +1.5 / usable ML",
    "---|---|---|---|---|---|---|---|---|---|---",...coverage,"",
    "Season = starting year. The last season is partial. Starter accuracy counts team forecasts, not games. Exclusions are sequential. Input digest: "+hash.digest("hex")+".");
  console.log(out.join("\n"));
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) main(...process.argv.slice(2));
