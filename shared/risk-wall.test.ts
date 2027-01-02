import test from "node:test";
import assert from "node:assert/strict";
import {accountState, assessWarnings, forwardGate, results, riskBlock, worseUnits,
  type Settlement, type Open} from "./risk-wall";
import type {Idea} from "./hunt-rules";

const date=(i:number)=>new Date(Date.UTC(2027,2,1+i)).toISOString().slice(0,10);
const bet=(units=1,extra:Partial<Settlement>={}):Settlement=>({
  day:date(0),gradedDay:date(0),stake:20,price:100,units,clv:1,...extra
});
const many=(n:number,u=1,d=0,opts:Partial<Settlement>={})=>
  Array.from({length:n},()=>bet(u,{day:date(d),gradedDay:date(d),...opts}));
const near=(x:number|null,y:number)=>assert.ok(x!==null&&Math.abs(x-y)<1e-8,x+" vs "+y);
const base=accountState([],date(0));
const open=(stake:number,riskPct=.2):Open=>({game:"g",stake,riskPct});

test("saved results: pushes, partial CLV, cumulative R and dollar peak are distinct",()=>{
  assert.deepEqual(results([]),{bets:0,w:0,l:0,p:0,winPct:null,returnPct:null,pf:null,
    units:0,maxDrawdown:0,drawdownPct:0,averageClv:null});
  const r=results([bet(2,{price:200,stake:50}),bet(0,{clv:null}),bet(-1,{stake:40,clv:3})]);
  assert.deepEqual([r.w,r.l,r.p,r.winPct,r.pf,r.units,r.maxDrawdown,r.averageClv],[1,1,1,50,2,1,1,2]);
  near(r.drawdownPct,4000/10100);near(r.returnPct,100/3);
  assert.equal(results([bet(0,{clv:null})],true).averageClv,null);
});

test("two cents worse adds two probability points on both price signs, caps at 100%, never reprices losses",()=>{
  near(worseUnits(bet(2,{price:200})),1/(1/3+.02)-1);
  near(worseUnits(bet(.5,{price:-200})),1/(2/3+.02)-1);
  assert.equal(worseUnits(bet(.01,{price:-10000})),0);
  assert.equal(worseUnits(bet(-1)),-1);assert.equal(worseUnits(bet(0)),0);
  const r=results([bet(),bet(-1),bet(0,{clv:null})],true);
  near(r.units,12/13-1);near(r.pf,12/13);near(r.averageClv,-1);
  assert.deepEqual([r.w,r.l,r.p],[1,1,1]);
});

const first={level:.4,after:70},second={level:.5,after:110},both=[first,second];
test("only funded ideas with step-specific approvals can move beyond tournament risk",()=>{
  assert.deepEqual(base,{account:10000,stake:20,riskPct:.2,nextRiskPct:null,dayLocked:false,permanent:false});
  assert.equal(accountState([],date(0),true).riskPct,.3);
  for(const [n,days,pct] of [[69,60,.3],[70,60,.4],[109,60,.4],[110,59,.4],[110,60,.5]]){
    assert.equal(accountState(many(n),date(days),false,both).riskPct,.2);
    assert.equal(accountState(many(n),date(days),true).riskPct,.3);
    assert.equal(accountState(many(n),date(days),true,both).riskPct,pct);
  }
  assert.equal(accountState(many(69),date(60),true).nextRiskPct,null);
  assert.equal(accountState(many(70),date(60),true).nextRiskPct,.4);
  assert.equal(accountState(many(110),date(60),true,[second]).riskPct,.3);
  assert.equal(accountState(many(110),date(60),true,[first]).riskPct,.4);
  assert.equal(accountState(many(110),date(59),true,[first]).nextRiskPct,null);
  assert.equal(accountState(many(109),date(60),true,[first]).nextRiskPct,null);
  assert.equal(accountState(many(110),date(60),true,[first]).nextRiskPct,.5);
  assert.equal(accountState(many(110),date(60),true,both).nextRiskPct,null);
  assert.equal(accountState([bet(1,{stake:19.99})],date(0)).stake,20.03);
  assert.equal(accountState(many(70),date(1),true,[first]).riskPct,.4);
  assert.equal(accountState(many(30,-1),date(0)).permanent,true);
  // Version partitioning belongs to the caller; no account state is shared.
  assert.deepEqual(accountState([],date(60)),base);
});

test("both raises require PF 1.4 and at most 4% drawdown inclusive",()=>{
  for(const n of [70,110]){
    const level=(stake:number,wins:number)=>accountState([
      ...many(20,-1,0,{stake}),...many(n-20-wins,0),...many(wins)
    ],date(60),true,both);
    assert.equal(level(20,28).riskPct,n===70?.4:.5);
    for(const s of [level(20,27),level(20.01,28)]){
      assert.equal(s.riskPct,.3);
      assert.equal(s.nextRiskPct,null);
    }
  }
});

test("last 20 negative caps risk, exact zero does not, oldest grade falls out",()=>{
  const sample=[...many(90),...many(10),...many(10,-1)];
  assert.equal(accountState(sample,date(60),true,both).riskPct,.5);
  const down=[...sample,bet(0)],recovered=[...down,...many(20)];
  assert.equal(accountState(down,date(60),true,both).riskPct,.3);
  assert.equal(accountState(down,date(60),true,both).nextRiskPct,null);
  assert.equal(accountState(recovered,date(60),true,both).riskPct,.3);
  assert.equal(accountState(recovered,date(60),true,both).nextRiskPct,.4);
  const reapprove=[...both,{level:.4,after:recovered.length}];
  assert.equal(accountState(recovered,date(60),true,reapprove).riskPct,.4);
  assert.equal(accountState(recovered,date(60),true,[...reapprove,{level:.5,after:recovered.length}]).riskPct,.5);
  assert.equal(accountState(many(20,-1),date(1)).riskPct,.2);
});

test("ET lock uses settlement day and day-opening equity, survives recovery, resets tomorrow",()=>{
  const prior=many(10),todayLoss=many(7,-1,1);
  const series=(stake:number)=>[...prior,...todayLoss,bet(-1,{gradedDay:date(1),stake})];
  assert.equal(accountState(series(12.99),date(1)).dayLocked,false);
  const recovered=[...series(13),...many(10,1,1)];
  assert.equal(accountState(recovered,date(1)).dayLocked,true);
  assert.equal(accountState(recovered,date(2)).dayLocked,false);
  assert.match(riskBlock(accountState(recovered,date(1)),[],[],false)!,/Daily/);
});

test("6% peak stop is inclusive and permanent after a full recovery",()=>{
  const losses=[...many(10),...many(30,-1,1)];
  const state=(stake:number)=>accountState([...losses,bet(-1,{gradedDay:date(1),stake}),...many(40,1,2)],date(3));
  assert.equal(state(11.99).permanent,false);
  assert.equal(state(12).permanent,true);
  assert.match(riskBlock(state(12),[],[],false)!,/Permanent/);
  assert.equal(riskBlock(state(12),[],[],true),"Engine stopped");
});

test("wall includes proposed ticket: 0.5% individual, four open, 1.5% aggregate and 0.75% per game",()=>{
  const block=(xs:Open[],game:Open[]=[],state=base)=>riskBlock(state,xs,game,false);
  assert.equal(block([],[],{...base,riskPct:.5,stake:50}),null);
  assert.match(block([],[],{...base,riskPct:.5001})!,/Permanent/);
  assert.match(block([],[],{...base,stake:0})!,/Permanent/);
  assert.equal(block([open(40),open(40),open(50)]),null);
  assert.match(block([open(40),open(40),open(50.01)])!,/Open risk/);
  assert.match(block(Array(4).fill(open(20)))!,/Four/);
  for(const p of [.55,.5501]){
    const xs=[open(30,.3),open(25,p-.3)];
    const why=block(xs,xs);
    if(p===.55)assert.equal(why,null);else assert.match(why!,/game risk/);
  }
});

test("forward sample stops at first complete ET days meeting 80 then 30, ignores later bets",()=>{
  const a=[...many(79),...many(3,1,1)],b=many(29,1,2);
  assert.equal(forwardGate([...many(80),...b]),null);
  assert.equal(forwardGate([...a,...b]),null);
  assert.equal(forwardGate(many(140)),null);
  const g=forwardGate([...b,...a,...many(4,1,3),...many(100,-1,4)])!;
  assert.deepEqual([g.research.bets,g.hidden.bets,g.pass],[82,33,true]);
  near(g.research.units,82*12/13);
  assert.ok(g.gates.every(x=>x.pass));
  assert.equal(forwardGate([...many(80,0),...many(30,0,1)])!.pass,false);
});

test("both PF gates use stressed payouts, at least 1.3; trimming the five biggest can reject",()=>{
  // At +400 a stressed win pays 39/11 R, so 11 wins / 30 losses gives exactly 1.3.
  const a=[...many(11,4,0,{price:400}),...many(30,-1),...many(39,0)];
  const h=many(30,1,1);
  const g=forwardGate([...a,...h])!;
  near(g.research.pf,1.3);
  assert.deepEqual(g.gates.map(x=>x.pass),[true,true,true,true,false,true]);
  assert.equal(g.pass,false);
  const under=(n:number,d:number)=>[...many(7,1,d),...many(5,-1,d),...many(n-12,0,d)];
  const poor=forwardGate([...under(80,0),...under(30,1)])!;
  assert.deepEqual(poor.gates.slice(0,2).map(x=>x.pass),[false,false]);
  assert.equal(forwardGate([...many(80),...a.map(x=>({...x,day:date(1),gradedDay:date(1)}))])!.pass,true);
});

test("each 8% gate includes equality and resets the hidden account independently",()=>{
  const block=(d:number,n:number,stake:number)=>[...many(20,-1,d,{stake}),...many(n-20,4,d,{price:400})];
  for(const [s,t] of [[40,40],[40.01,40],[40,40.01]]){
    const g=forwardGate([...block(0,80,s),...block(1,30,t)])!;
    assert.deepEqual(g.gates.slice(2,4).map(x=>x.pass),[s===40,t===40]);
    assert.equal(g.pass,s===40&&t===40);
  }
});

const idea={premortem:{warnings:[
  ...["clv40","clusters60","volume30"].map(check=>({text:check,quickCheck:"check",rejectIf:"fail",check})),
  {text:"other",feature:"books",op:"<",value:3}
]}} as unknown as Idea;
function checks(bets:Settlement[],days:string[]=[],entries:string[]=[]){
  return assessWarnings(idea,bets,days,entries).map(x=>"assessment" in x?x.assessment:null);
}
const wait="Not yet assessed";
test("CLV uses first 40 raw observations, does not impute missing values or revise later",()=>{
  assert.deepEqual(checks(many(39)),[wait,wait,wait,null]);
  assert.equal(checks([...many(39),bet(1,{clv:null}),bet()])[0],wait);
  assert.equal(checks([...many(40,1,0,{clv:0}),bet()])[0],"Rejected");
  assert.equal(checks([...many(40),bet(1,{clv:-100})])[0],"Passed");
});
test("first 60: reject over 12R or over 35% CLV at -2 or worse, missing data cannot certify",()=>{
  const bad=(n:number)=>many(n,1,0,{clv:-2});
  assert.equal(checks(many(59,-1))[1],wait);
  assert.equal(checks([...bad(21),...many(39),...bad(5)])[1],"Passed");
  assert.equal(checks([...bad(22),...many(38,1,0,{clv:null})])[1],"Rejected");
  assert.equal(checks([...many(59),bet(1,{clv:null})])[1],wait);
  assert.equal(checks([...many(12,-1),...many(48)])[1],"Passed");
  assert.equal(checks([...many(13,-1),...many(47)])[1],"Rejected");
  assert.equal(checks([...many(12,-1),bet(),bet(-1),...many(46)])[1],"Rejected");
});
const days=Array.from({length:31},(_,i)=>date(i*2));
test("first 30 in-season game days require 15 entries, not 15 different entry dates",()=>{
  assert.equal(checks([],days.slice(0,29))[2],wait);
  assert.equal(checks([],days,[...days.slice(0,14),date(1),days[30]])[2],"Rejected");
  assert.equal(checks([],days,Array(15).fill(days[29]))[2],"Passed");
});
test("duplicate game dates do not complete the 30-day observation window",()=>{
  assert.equal(checks([],Array(30).fill(days[0]))[2],wait);
});
test("volume window follows chronological game days",()=>{
  assert.equal(checks([],days.slice().reverse(),days.slice(0,15))[2],"Passed");
});
test("decimal-cent boundary: 150.21 is exactly 1.5% of 10014",()=>{
  const bets=[bet(1,{stake:14}),...many(7,-1,1),bet(-1,{stake:10.21,gradedDay:date(1)})];
  assert.equal(accountState(bets,date(1)).dayLocked,true);
});
test("split by game day but preserve settlement order for path-dependent risk",()=>{
  const late=bet(1,{day:date(0),gradedDay:date(2)});
  const g=forwardGate([...many(10,-1,1),late,...many(10,-1,2),...many(59,1,2),...many(30,1,3)])!;
  near(g.research.maxDrawdown,20-12/13);
});
test("after removing five best wins, exactly zero stressed profit is not positive",()=>{
  // 13 even-money wins at stressed probability .52 exactly offset 12 losses.
  const g=forwardGate([...many(18),...many(12,-1),...many(50,0),...many(30,1,1)])!;
  assert.deepEqual(g.gates.map(x=>x.pass),[true,true,true,true,false,true]);
});
test("stricter settings gate uses 20 research bets at +20% gap, never borrows hidden results",()=>{
  const sample=(w:number,l:number)=>[...many(w,1,0,{sharpGap:1.2}),...many(l,-1,0,{sharpGap:1.3}),
    ...many(79-w-l,1,0,{sharpGap:1.199}),bet(),...many(30,1,1,{sharpGap:3})];
  const no=forwardGate(sample(19,0))!;
  assert.equal(no.pass,true);assert.match(no.gates[5].name,/not applicable/);
  const thin=forwardGate(sample(19,0),1)!;
  assert.equal(thin.pass,false);assert.match(thin.gates[5].name,/not enough bets/);
  assert.equal(forwardGate(sample(20,0),1)!.pass,true);
  assert.equal(forwardGate(sample(10,10),1)!.gates[5].pass,false);
  assert.equal(forwardGate(sample(20,0),1.25)!.pass,false);
});
