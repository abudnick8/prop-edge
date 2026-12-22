import type { Express } from "express";
import { createHash } from "node:crypto";
import axios from "axios";
import { z } from "zod";
import { requireOwner } from "./middleware";
import { parseSavantCsv } from "./savant-statcast";
import { teamFromEspn, teamFromNhlApi } from "../shared/nhl-rule";
import { decimal, validPrice } from "../shared/ticket-guidance";

const nhl="https://api-web.nhle.com/v1";
const nightly="https://raw.githubusercontent.com/nightlydata-official/nhl-analytics-open-data/main/data/goalie-game-gsax.csv";
const sides=["home","away"] as const;
const starter=z.object({
  player:z.number().int().min(1000000).max(9999999), team:z.string().regex(/^[A-Z]{3}$/),
  source:z.string().max(300).regex(/^https:\/\/www\.nhl\.com\/(?:[a-z]+\/)?news\/[\w-]+$/),
  confirmed:z.literal(true)
}).strict();
const cents=z.number().min(0).lt(100).refine(x=>Math.abs(x*100-Math.round(x*100))<1e-8);
const rh=z.object({
  confirmed:z.literal(true), market:z.literal("full-game-puck-line"), team:z.string(),line:z.union([z.literal(-1.5),z.literal(1.5)]),
  start:z.string().datetime(),contract:z.string().regex(/^[\w.:/-]{1,120}$/),venue:z.enum(["Kalshi","CDNA","Rothera"]),
  outcome:z.enum(["Yes","No"]),bid:cents,ask:cents,fee:cents
}).strict();
const game=z.number().int().min(2026020001).max(2026029999);
const request=z.discriminatedUnion("step",[
  z.object({step:z.literal("confirm"),game,home:starter,away:starter}).strict(),
  z.object({step:z.literal("price"),game,robinhood:rh.optional()}).strict(),
  z.object({step:z.literal("grade"),game}).strict()
]);
const iso=(ms:number)=>new Date(ms).toISOString();
const previous=(date:string)=>iso(Date.parse(date)-86400000).slice(0,10);
const check=(ok:unknown)=>{if(!ok) throw Error("Missing or conflicting evidence");};
const integer=(n:number)=>Number.isInteger(n)&&n>=0;

// Never filter on the eventual starter. Save form uses starts, GSAx includes relief.
export function goalieForm(p:z.infer<typeof starter>,date:string,log:any,rows:Record<string,string>[]){
  // The official log is addressed by player ID and normally omits it in the body.
  check((log.playerId===undefined||log.playerId===p.player)&&log.seasonId===20262027&&log.gameTypeId===2);
  const prior=log.gameLog.filter((r:any)=>r.gameDate<date).sort((a:any,b:any)=>b.gameDate.localeCompare(a.gameDate));
  check(prior[0]?.teamAbbrev===p.team && new Set(prior.map((r:any)=>r.gameDate)).size===prior.length);
  const starts=prior.filter((r:any)=>r.gamesStarted===1).slice(0,10);
  let shots=0,saved=0,attempts=0,milli=0;
  for(const r of starts){
    check(integer(r.shotsAgainst)&&integer(r.goalsAgainst)&&r.goalsAgainst<=r.shotsAgainst);
    shots+=r.shotsAgainst; saved+=r.shotsAgainst-r.goalsAgainst;
  }
  const through=rows.reduce((v,r)=>r.date<date&&r.date>v?r.date:v,"");
  const asOf=prior.filter((r:any)=>r.gameDate<=through);
  const apps=rows.filter(r=>r.player_id===String(p.player)&&r.date<date)
    .sort((a,b)=>b.date.localeCompare(a.date)).slice(0,10);
  check(apps[0]?.team===p.team && new Set(apps.map(r=>r.date)).size===apps.length);
  for(const [i,r] of apps.entries()){
    const official=asOf[i];
    check(official?.gameId===Number(r.game_id)&&official.gameDate===r.date&&official.teamAbbrev===r.team&&
      official.opponentAbbrev===r.opponent&&/^\d+$/.test(r.unblocked_shots_faced)&&/^-?\d+(\.\d{1,3})?$/.test(r.gsax));
    attempts+=Number(r.unblocked_shots_faced); milli+=Math.round(Number(r.gsax)*1000);
  }
  return {...p,name:apps[0].name,through:apps[0].date,attempts,gsax:milli/1000,shots,saved,
    starts:starts.map((r:any)=>r.gameId),appearances:apps.map(r=>r.game_id),
    rate:apps.length>=5&&attempts>=150?milli/(10*attempts):null,
    sv:starts.length>=5&&shots>=120?saved/shots:null};
}
type Form=ReturnType<typeof goalieForm>;
type Evidence={game:number,start:string,date:string,home:Form,away:Form,rested:string[]};

export function decide(e:Evidence,feed:any,quote?:z.infer<typeof rh>){
  const matches=feed.events.filter((r:any)=>Date.parse(r.date)===Date.parse(e.start)&&r.status?.type?.state==="pre"&&
    r.competitions?.length===1&&sides.every(s=>{
      const teams=r.competitions[0].competitors.filter((t:any)=>t.homeAway===s);
      return teams.length===1&&teamFromEspn(teams[0].team.abbreviation)===teamFromNhlApi(e[s].team);
    }));
  check(matches.length===1);
  const odds=matches[0].competitions[0].odds.filter((o:any)=>o.provider?.name==="DraftKings");
  check(odds.length===1);
  const {home,away}=odds[0].pointSpread;
  const h=Number(home.close.odds),a=Number(away.close.odds),l=Number(home.close.line);
  check(validPrice(h)&&validPrice(a)&&Math.abs(l)===1.5&&Number(away.close.line)===-l);
  const ph=1/decimal(h),pa=1/decimal(a);
  check(ph!==pa&&ph+pa>=1-1e-10&&ph+pa<=1.12+1e-10);
  const side=ph>pa?"home":"away",us=e[side],them=e[side==="home"?"away":"home"];
  const line=side==="home"?l:-l,p=Math.max(ph,pa);
  const rested=e.rested.includes(us.team),cap=p<=.70;
  const gsax=us.rate==null||them.rate==null?null:us.rate>them.rate;
  const saves=us.sv==null||them.sv==null?null:us.sv-them.sv>=.010-1e-12;
  const reason=!rested?"back-to-back":!cap?"price":gsax==null||saves==null?"sample":
    !gsax?"GSAx":!saves?"save rate":null;
  if(quote) check(rh.safeParse(quote).success&&quote.team===us.team&&quote.line===line&&
    Date.parse(quote.start)===Date.parse(e.start)&&quote.ask>0&&quote.bid<=quote.ask);
  const cost=quote?(Math.round(quote.ask*100)+Math.round(quote.fee*100))/100:null;
  const stop=reason??(cost==null?"missing Robinhood quote":cost>70||cost>100*p+1e-9?"Robinhood price":null);
  return {side,team:us.team,line,rested,cap,gsax,saves,ticketSplit:null,
    book:{event:matches[0].id,provider:"ESPN DraftKings",home:h,away:a,homeLine:l,p,reason,action:reason?"PASS":"PAPER"},
    robinhood:{quote:quote??null,cost,reason:stop,action:stop?"PASS":"PAPER"}};
}

export function grade(e:Evidence,d:ReturnType<typeof decide>,box:any){
  check(box.id===e.game&&box.gameState==="OFF"&&box.gameScheduleState==="OK"&&box.gameDate===e.date&&
    sides.every(s=>box[s+"Team"].abbrev===e[s].team&&integer(box[s+"Team"].score))&&box.homeTeam.score!==box.awayTeam.score);
  const starters=sides.map(s=>box.playerByGameStats?.[s+"Team"]?.goalies?.filter((g:any)=>g.starter===true)??[]);
  const changed=starters.every(x=>x.length===1&&Number.isInteger(x[0].playerId))?
    starters.some((x,i)=>x[0].playerId!==e[sides[i]].player):null;
  const margin=box.homeTeam.score-box.awayTeam.score;
  const win=(d.side==="home"?margin:-margin)+d.line>0;
  const net=(p:number)=>win?1/p-1:-1;
  const units=(p:number)=>({net:net(p),stress:net(Math.min(1,p+.02))});
  return {home:box.homeTeam.score,away:box.awayTeam.score,changed,win,
    control:units(d.book.p),book:d.book.action==="PAPER"?units(d.book.p):null,
    robinhood:d.robinhood.action==="PAPER"?units(d.robinhood.cost!/100):null};
}

// Nonexclusive cohorts. Grade skipped sides as controls only, never as paper bets.
export function comparison(rows:any[]){
  const prices=new Map(rows.filter(r=>r.step==="price").map(r=>[r.id,r.evidence]));
  const groups:Record<string,{n:number,wins:number,units:number,stress:number}>={};
  for(const {id,evidence:g} of rows.filter(r=>r.step==="grade")){
    const d=prices.get(id);
    if(!d) continue;
    function add(key:string,u:{net:number,stress:number}){
      const x=groups[key]??={n:0,wins:0,units:0,stress:0};
      x.n++; x.wins+=Number(g.win); x.units+=u.net; x.stress+=u.stress;
    }
    if(g.robinhood) add("robinhood",g.robinhood);
    if(g.book) add("book",g.book);
    if(!d.rested||d.gsax==null||d.saves==null) continue;
    add("rested",g.control);
    if(d.gsax&&d.saves) add("bothBeforeCap",g.control);
    if(!d.cap) continue;
    add("restedCapped",g.control);
    if(d.gsax) add("gsax",g.control);
    if(d.saves) add("saves",g.control);
    if(d.gsax!==d.saves) add("disagree",g.control);
  }
  return groups;
}
type Query=(sql:string,args:any[])=>Promise<{rows:any[]}>;
const read=async(url:string)=>(await axios.get(url,{timeout:8000,maxContentLength:5000000})).data;
const table="nhl_d2c_paper_v1";
export function registerNhlPaper(app:Express,query:Query,get=read){
  app.all("/api/best-bets/owner/nhl-paper",requireOwner,async(req,res)=>{
    res.set("Cache-Control","no-store");
    const received=Date.now();
    try{
      await query(`CREATE TABLE IF NOT EXISTS ${table} (id TEXT NOT NULL, step TEXT NOT NULL,
        stored TIMESTAMPTZ NOT NULL, evidence JSONB NOT NULL, PRIMARY KEY(id,step))`,[]);
      if(req.method==="GET"){
        const rows=(await query(`SELECT * FROM ${table} ORDER BY stored DESC`,[])).rows;
        return void res.json({rows,comparison:comparison(rows)});
      }
      if(req.method!=="POST") return void res.sendStatus(405);
      const input=request.parse(req.body),id="D2C-v1-"+input.game;
      const past=(await query(`SELECT * FROM ${table} WHERE id=$1`,[id])).rows;
      check(!past.some(r=>r.step===input.step));
      const confirmation=past.find(r=>r.step==="confirm");
      const box=await get(nhl+"/gamecenter/"+input.game+"/boxscore");
      const start=box.startTimeUTC,date=box.gameDate;
      check(box.id===input.game&&box.season===20262027&&box.gameType===2&&box.gameScheduleState==="OK");
      let payload;
      if(input.step==="grade"){
        payload=grade(confirmation.evidence,past.find(r=>r.step==="price").evidence,box);
      }else{
        check(["FUT","PRE"].includes(box.gameState)&&Date.parse(start)>received&&Date.parse(start)-received<=24*3600000);
        if(input.step==="confirm"){
          check(input.home.player!==input.away.player&&sides.every(s=>input[s].team===box[s+"Team"].abbrev));
          const [csv,prev,h,a]=await Promise.all([get(nightly),get(nhl+"/score/"+previous(date)),
            ...sides.map(s=>get(nhl+"/player/"+input[s].player+"/game-log/20262027/2"))]);
          check(prev.currentDate===previous(date)&&Array.isArray(prev.games));
          const rows=parseSavantCsv(csv).filter(r=>r.season==="20262027"&&r.game_type==="2"&&r.date<date);
          const through=rows.reduce((v,r)=>r.date>v?r.date:v,"");
          check(Date.parse(date)-Date.parse(through)<=7*86400000);
          const rested=sides.map(s=>input[s].team).filter(team=>!prev.games.some((g:any)=>
            g.homeTeam.abbrev===team||g.awayTeam.abbrev===team));
          payload={game:input.game,start,date,rested,through,source:nightly,sha256:createHash("sha256").update(csv).digest("hex"),
            home:goalieForm(input.home,date,h,rows),away:goalieForm(input.away,date,a,rows)};
        }else{
          const e=confirmation.evidence;
          check(new Date(confirmation.stored).getTime()<=received&&e.start===start&&e.date===date&&
            sides.every(s=>e[s].team===box[s+"Team"].abbrev));
          const url="https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard?dates="+date.replaceAll("-","");
          payload={...decide(e,await get(url),input.robinhood),url};
        }
      }
      const row={...payload,received:iso(received),evaluated:iso(Date.now())};
      const saved=await query(`WITH stamp AS (SELECT clock_timestamp() AS t)
        INSERT INTO ${table}(id,step,stored,evidence)
        SELECT $1,$2,t,$3::jsonb FROM stamp WHERE t >= $4::timestamptz AND
        ($2='grade' OR (t < $5::timestamptz AND t < $4::timestamptz + interval '2 minutes'))
        ON CONFLICT DO NOTHING RETURNING *`,[id,input.step,JSON.stringify(row),row.received,start]);
      check(saved.rows.length===1);
      res.status(201).json(saved.rows[0]);
    }catch{
      res.status(409).json({action:"PASS",saved:false,reason:"Check evidence, timing, source availability and prior steps"});
    }
  });
}
