import test from "node:test";
import assert from "node:assert/strict";
import { comparison,decide,grade,goalieForm,registerNhlPaper } from "./nhl-paper";
import { requireOwner } from "./middleware";

const start=new Date(Date.now()+3600000).toISOString();
const evidence:any={game:2026020591,date:"2026-12-22",start,rested:["BOS","NYI"],
  home:{team:"NYI",player:8473575,sv:.910,rate:.2},away:{team:"BOS",player:8480280,sv:.900,rate:.1}};
const feed=(h=-180,a=155)=>({events:[{date:start,id:"1",status:{type:{state:"pre"}},competitions:[{
  competitors:["home","away"].map(s=>({homeAway:s,team:{abbreviation:evidence[s].team}})),
  odds:[{provider:{name:"DraftKings"},pointSpread:{home:{close:{line:"+1.5",odds:h}},away:{close:{line:"-1.5",odds:a}}}}]
}]}]});
const quote:any={team:"NYI",start,line:1.5,market:"full-game-puck-line",venue:"Kalshi",contract:"test",
  outcome:"Yes",confirmed:true,ask:62,bid:61,fee:1};
test("Robinhood uses explicit all-in price, exact terms and both signals",()=>{
  assert.equal(decide(evidence,feed(),quote).robinhood.action,"PAPER");
  assert.equal(decide(evidence,feed()).robinhood.action,"PASS");
  assert.equal(decide(evidence,feed(),{...quote,fee:3}).robinhood.action,"PASS");
  for(const change of [{team:"BOS"},{line:-1.5},{confirmed:false},{fee:null},{bid:65},{start:"bad"}])
    assert.throws(()=>decide(evidence,feed(),{...quote,...change}));
  for(const change of [{sv:.909},{rate:.1},{sv:null},{rate:null}])
    assert.equal(decide({...evidence,home:{...evidence.home,...change}},feed(),quote).book.action,"PASS");
  assert.equal(decide({...evidence,rested:[]},feed()).book.reason,"back-to-back");
  assert.equal(decide(evidence,feed(-270,220),quote).robinhood.reason,"price");
  assert.throws(()=>decide(evidence,feed(-110,-110)));
  assert.throws(()=>decide(evidence,feed(-300,-200)));
  assert.throws(()=>decide(evidence,{events:[...feed().events,...feed().events]}));
});
test("settle once at the saved price even on a starter change; skipped sides are controls",()=>{
  const box={id:evidence.game,gameDate:evidence.date,gameState:"OFF",gameScheduleState:"OK",
    homeTeam:{abbrev:"NYI",score:1},awayTeam:{abbrev:"BOS",score:3},
    playerByGameStats:{homeTeam:{goalies:[{starter:true,playerId:1234567}]},awayTeam:{goalies:[{starter:true,playerId:8480280}]}}};
  const d=decide(evidence,feed(),quote),g=grade(evidence,d,box);
  assert.equal(g.changed,true);assert.equal(g.robinhood?.net,-1);
  assert.throws(()=>grade(evidence,d,{...box,gameState:"LIVE"}));
  const other=decide(evidence,feed(155,-180));
  const control=grade(evidence,other,box);
  assert.equal(control.win,true);assert.equal(control.book,null);
  const rows=[d,other].flatMap((x,id)=>[{id,step:"price",evidence:x},{id,step:"grade",evidence:grade(evidence,x,box)}]);
  const result=comparison(rows);
  assert.equal(result.rested.n,2);assert.equal(result.book.n,1);assert.equal(result.robinhood.units,-1);
});
const apps=Array.from({length:6},(_,i)=>({gameDate:"2026-12-"+(10+i),gameId:2026020400+i,teamAbbrev:"NYI",
  opponentAbbrev:"BOS",gamesStarted:i===0?0:1,shotsAgainst:30,goalsAgainst:3}));
const rows=apps.map(g=>({player_id:"8473575",game_id:String(g.gameId),date:g.gameDate,team:"NYI",opponent:"BOS",
  unblocked_shots_faced:"30",gsax:"0.3",name:"Test",season:"20262027",game_type:"2"}));
const log={seasonId:20262027,gameTypeId:2,gameLog:apps};
test("GSAx includes relief, save rate uses starts; mismatched logs and blanks fail closed",()=>{
  const f=goalieForm(evidence.home,evidence.date,log,rows);
  assert.equal(f.rate,1);assert.equal(f.sv,.9);assert.equal(f.shots,150);assert.equal(f.attempts,180);
  assert.equal(goalieForm(evidence.home,evidence.date,log,rows.slice(0,5)).attempts,150);
  assert.throws(()=>goalieForm(evidence.home,evidence.date,log,[...rows,rows[1]]));
  assert.throws(()=>goalieForm(evidence.home,evidence.date,log,rows.map(r=>({...r,gsax:""}))));
  assert.throws(()=>goalieForm(evidence.home,evidence.date,{...log,playerId:1234567},rows));
});
test("owner route requires stored confirmation, blocks duplicate prices and checks DB cutoff",async()=>{
  let handler:any;
  const past:any[]=[];
  const app:any={all:(_:string,guard:any,f:any)=>{assert.equal(guard,requireOwner);handler=f;}};
  const box={id:evidence.game,season:20262027,gameType:2,gameState:"PRE",gameScheduleState:"OK",
    startTimeUTC:start,gameDate:evidence.date,homeTeam:{abbrev:"NYI"},awayTeam:{abbrev:"BOS"}};
  registerNhlPaper(app,async(sql,args)=>{
    if(sql.includes("INSERT INTO")){
      assert.match(sql,/t < \$5::timestamptz/);assert.match(sql,/ON CONFLICT DO NOTHING/);
      past.push({step:args[1],evidence:JSON.parse(args[2])});return {rows:past.slice(-1)};
    }
    return {rows:past};
  },async url=>url.includes("boxscore")?box:feed());
  const res:any={set(){},status(n:number){this.code=n;return this;},json(){}};
  const post=()=>handler({method:"POST",body:{step:"price",game:evidence.game}},res);
  await post();assert.equal(res.code,409);
  past.push({step:"confirm",stored:new Date(Date.now()-5000),evidence});
  await post();assert.equal(res.code,201);
  await post();assert.equal(res.code,409);assert.equal(past.length,2);
});
