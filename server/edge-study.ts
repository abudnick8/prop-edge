import { decimal, validPrice, club } from "./ml-pricing";
import { finalGame } from "./final-settlement";
import { PROP_HELD_TRACKING } from "../shared/nfl-prop-rules";
import type { BestBet } from "../shared/best-bets-board";
import { originalPick } from "./pick-evidence";
import {goalieFeed,goalieScreens,liveBoard} from "./live-rules";

export const targets:Record<string,number>={NBA:6.5,NFL:3.5,NHL:2.5,MLB:1.5};
type Side="away"|"home";
type Query=(sql:string,args:any[])=>Promise<{rows:any[]}>;
export type Signal={id:string,key:string,game:string,sport:string,start:string,at:string,away:string,home:string,
  pick:string,side:string,line:number|null,book:string,price:string,cost:number,p:number|null,
  action:string,reason:string,split:unknown,proof:unknown,original?:string,venue:string,rule:string,ev?:number|null};
type Result={win:boolean,net:number,stress:number,day:string};
const iso=(ms:number)=>new Date(ms).toISOString();
const pct=(a:number)=>1/decimal(a);
export function pair(h:number,a:number){
  return validPrice(h)&&validPrice(a)&&pct(h)+pct(a)>=1-1e-10&&pct(h)+pct(a)<=1.12+1e-10;
}
export function value(p:number|null,cost:number){
  if(!(cost>0&&cost<1)||p==null||!(p>0&&p<1))return "Missing estimate or price";
  if(cost>.70)return "Price above cap";
  if(p-cost>.10+1e-10)return "Outlier: review model";
  if(p-cost<.05-1e-10)return "Less than five points of edge";
  return null;
}
const median=(xs:number[])=>{
  const s=xs.slice().sort((a,b)=>a-b);
  return (s[Math.floor(s.length/2)]+s[Math.floor((s.length-1)/2)])/2;
};
const names=(g:any)=>[g.sport.toLowerCase(),club(g.awayTeam),club(g.homeTeam),iso(Date.parse(g.gameTime)),"ml"].join("|");
const before=(stamp:string,now:number,minutes:number)=>Date.parse(stamp)<=now&&now-Date.parse(stamp)<=minutes*60000;
const signal=(d:Omit<Signal,"id"|"key"|"action"|"reason">,stop:string|null):Signal=>({
  ...d,ev:d.p==null?null:d.p/d.cost-1,id:JSON.stringify(["eh1",d.sport,d.game,d.rule,d.venue]),
  key:[d.sport,d.rule,d.venue].join(" · "),action:stop?"PASS":"PAPER",reason:stop??"Meets test criteria"
});
function agreement(frame:any,g:any,s:Side,now:number){
  const d=frame?.evidence?.data,split=d?.split;
  const a=d?.rows?.find((r:any)=>r.strategy==="agreement");
  const form=d?.rows?.find((r:any)=>r.strategy==="form");
  if(!d||frame.fixture!==names(g)||d.side!==s||!before(d.at,now,10)||d.signals?.stop||
     !before(d.signals?.checked,now,10)||!a?.eligible||a.action!=="BET"||form?.action!=="BET"||
     !split||split.source!=="Playbook"||!before(split.received,now,30)||!before(split.providerTime,now,30))return null;
  const tickets=s==="home"?split.tickets:split.awayTickets,money=s==="home"?split.money:split.awayMoney;
  if(![tickets,money].every(n=>Number.isFinite(n)&&n>=0&&n<=100)||money<=tickets)return null;
  const floor=Math.min(a.p,d.sharp,form.p,...(a.range??[]));
  return floor>.5&&floor<1?{floor,frame:frame.id,split,range:a.range}:null;
}

// First qualifying observation per fixture and screen, not a search over later prices.
export function markets(g:any,now:number,frame?:any){
  const out:Signal[]=[];
  if(!targets[g.sport]||!g.id||!g.awayTeam||!g.homeTeam||g.awayTeam===g.homeTeam||
     !(Date.parse(g.gameTime)>now)||g.finalScore||!before(g.currentInserted,now,30)||
     !["pre","scheduled","pregame","not_started"].includes(g.status))return out;
  const raw:any[]=g.sourceCheck?.books??[];
  const books=raw.filter(b=>b.book&&raw.filter(x=>x.book===b.book).length===1);
  const base={game:String(g.id),sport:g.sport,start:iso(Date.parse(g.gameTime)),at:iso(now),
    away:g.awayTeam,home:g.homeTeam,venue:"Sportsbook"};
  // Separate exploratory NFL control, never a substitute for the independent median.
  const m=g.moneyline;
  if(g.sport==="NFL"&&m&&Date.parse(g.openingInserted)<Date.parse(g.currentInserted)&&
     pair(m.homeOpen,m.awayOpen)&&pair(m.homeCurrent,m.awayCurrent)){
    const h=pct(m.homeOpen),a=pct(m.awayOpen),side=h>a?"home":"away";
    const current=m[side+"Current"],p=Math.max(h,a)/(h+a),cost=pct(current);
    if(h!==a&&cost>pct(m[(side==="home"?"away":"home")+"Current"])){
      out.push(signal({...base,pick:base[side]+" ML",side,line:null,book:"Board consensus",price:String(current),cost,
        p,rule:"E opening anchor",split:m,proof:{open:g.openingInserted,current:g.currentInserted}},value(p,cost)));
    }
  }
  const ml=books.filter(b=>pair(b.mlHome,b.mlAway)).map(b=>({book:b.book,home:b.mlHome,away:b.mlAway,
    fair:pct(b.mlHome)/(pct(b.mlHome)+pct(b.mlAway))}));
  if(ml.length>=3){
    const center=median(ml.map(b=>b.fair)),side=center>.5?"home":"away";
    const best=ml.slice().sort((x,y)=>pct(x[side])-pct(y[side])||x.book.localeCompare(y.book))[0];
    const ref=median(ml.filter(b=>b!==best).map(b=>b.fair)),p=side==="home"?ref:1-ref;
    if(center!==.5&&p>.5&&(best.fair-.5)*(center-.5)>0){
      const cost=pct(best[side]);
      const common={...base,pick:base[side]+" ML",side,line:null,book:best.book,price:String(best[side]),cost,
        split:g.moneyline??null};
      out.push(signal({...common,p,rule:"E favorite",proof:{ml,current:g.currentInserted}},value(p,cost)));
      const confirm=agreement(frame,g,side,now);
      if(confirm){
        const floor=Math.min(p,confirm.floor);
        out.push(signal({...common,p:floor,rule:"G agreement",proof:{confirm,ml}},value(floor,cost)));
      }
    }
  }
  const target=targets[g.sport];
  const offers=books.filter(b=>Math.abs(b.awaySpread)===target&&Number.isFinite(b.awaySpread)&&
    pair(b.homeSpreadOdds,b.awaySpreadOdds)).map(b=>{
    const side:Side=b.awaySpread>0?"away":"home";
    return {side,book:b.book,price:b[side+"SpreadOdds"],other:b[(side==="home"?"away":"home")+"SpreadOdds"]};
  });
  if(offers.length&&new Set(offers.map(b=>b.side)).size===1&&offers.every(b=>pct(b.price)>pct(b.other))){
    const offer=offers.sort((a,b)=>pct(a.price)-pct(b.price)||a.book.localeCompare(b.book))[0];
    const side:Side=offer.side,cost=pct(offer.price);
    const basis=!Number.isFinite(g.spread?.current)?"unknown":g.spread.current===(side==="away"?target:-target)?"main":"different";
    out.push(signal({...base,pick:base[side]+" +"+target,side,line:target,book:offer.book,price:String(offer.price),
      cost,p:null,rule:"F +"+target+" "+basis,split:basis==="main"?g.spread:null,proof:offers},
      basis==="unknown"?"Missing consensus":cost>.7?"Price above cap":null));
  }
  return out;
}

export function prop(b:BestBet,candidates:BestBet[],data:any,now:number){
  const q=b.grade;
  if(!b.permanentId||b.privateTracking||b.status?.state!=="recommended"||b.source!=="NFL Prop"||
    q?.kind!=="prop"||!q.fixtureId||!q.playerName||!["Over","Under"].includes(q.pickSide)||!Number.isFinite(q.line))return null;
  const matches=candidates.filter(c=>!c.privateTracking&&c.id===b.id&&c.grade?.line===q.line&&
    originalPick(c,data,now)?.id===b.permanentId);
  if(matches.length!==1)return null;
  const c=matches[0],o=originalPick(c,data,now)!;
  const source=data.props?.rows?.filter((r:any)=>"prop-"+r.id===b.id);
  if(source?.length!==1||source[0].line!==q.line||source[0].pickSide!==q.pickSide||
     source[0].fixtureId!==q.fixtureId||source[0].playerName!==q.playerName||source[0].market!==q.market||
     o.priceSource!=="DraftKings"||!validPrice(o.priceAmerican)||Date.parse(o.gameTime)!==Date.parse(b.gameTime!))return null;
  const p=typeof c.edge?.model==="number"?c.edge.model/100:null,cost=pct(o.priceAmerican);
  const held=PROP_HELD_TRACKING.includes(q.market+"|"+q.pickSide);
  return signal({game:o.id,original:o.id,sport:b.sport,rule:"F "+q.market+" "+q.pickSide,venue:"Sportsbook",
    start:o.gameTime,at:iso(now),pick:b.pick,side:o.side,line:o.line,away:"",home:"",book:o.priceSource,
    price:String(o.priceAmerican),cost,p,split:o.ticketSplit,proof:{held,fixture:q.fixtureId,player:q.playerName}},
    held?"Prop held in Tracking":!(typeof c.edge?.book==="number"&&c.edge.book>50&&c.edge.book<100)?"Not a clear favorite":value(p,cost));
}

export function robinhood(d:Signal,row:any,now:number){
  const r=row?.reading,t=r?.target,at=new Date(row?.received).getTime();
  if(!t||t.id!==row.pick_id||t.sport!==d.sport||t.side!==d.side||t.line!==d.line||Date.parse(t.gameTime)!==Date.parse(d.start)||
    !(at<=now&&now-at<120000&&at<Date.parse(d.start))||!Number.isFinite(r.cost)||r.cost<=0||r.cost>=100||
    !Number.isFinite(r.fee)||r.fee<0||!(r.ask>0)||Math.abs(r.cost-r.ask-r.fee)>1e-8)return null;
  if(d.original?d.original!==t.id:String(t.event)!==d.game||t.matchup!==d.away+" @ "+d.home||
    t.market!==(d.line===null?"ml":"spread"))return null;
  const cost=r.cost/100;
  const stop=d.action==="PASS"&&d.reason!=="Price above cap"&&d.reason!=="Less than five points of edge"?
    d.reason:cost>d.cost+1e-10?"Worse than book":d.p==null?(cost>.7?"Price above cap":null):value(d.p,cost);
  return signal({...d,venue:"Robinhood",book:"Robinhood · "+r.venue,cost,price:r.cost+"¢ incl. fees",
    proof:{quote:r,received:row.received,benchmark:d.proof,bookCost:d.cost}},stop);
}

export function summarize(rows:Result[]){
  const n=rows.length,w=rows.filter(r=>r.win).length,hit=n?w/n:0;
  const units=rows.reduce((a,r)=>a+r.net,0),stress=rows.reduce((a,r)=>a+r.stress,0);
  return {n,w,hit,units,stress};
}
export function gate(rows:(Result&{cost:number})[]){
  const total=summarize(rows);
  const blocks=[rows.slice(0,100),rows.slice(100,200),rows.slice(200)];
  const pass=blocks.every(block=>{
    const {n,hit,units,stress}=summarize(block);
    const mean=block.reduce((a,r)=>a+r.cost,0)/n;
    if(n<100||hit<.7||hit<mean+.02||units<=0||stress<=0)return false;
    const days=new Map<string,number>();
    for(const r of block)days.set(r.day,(days.get(r.day)??0)+r.net-units/n);
    const k=days.size,sum=Array.from(days.values()).reduce((a,v)=>a+v*v,0);
    const lower=(hit+9/(2*n)-3*Math.sqrt(hit*(1-hit)/n+9/(4*n*n)))/(1+9/n);
    return k>=2&&lower>mean&&units>3*Math.sqrt(k*sum/(k-1));
  });
  return {...total,label:!pass?"Tracking":total.hit>=.8?"Elite review only":"Strong review only"};
}

export type Stored={id:string,evidence:Signal,result:string|null};
const table="best_bets_eh_v1";
export class EdgeStudy{
  private busy=false;
  private saved=new Map<string,Stored>();
  private loaded=false;
  private delayed=false;
  private at=0;
  private current:Signal[]=[];
  constructor(private query:Query,private manual:boolean,private teams?:Readonly<Record<string,string>>){}
  live(now=Date.now()){
    return liveBoard(Array.from(this.saved.values()),this.at,now,this.delayed,this.current);
  }
  async observe(bets:BestBet[],candidates:BestBet[],data:any,log:any[],now:number){
    if(this.busy)return;
    this.busy=true;
    try{
      if(!this.loaded){
        await this.query(`CREATE TABLE IF NOT EXISTS ${table}(id TEXT PRIMARY KEY,evidence JSONB NOT NULL,
          stored TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),result TEXT,graded TIMESTAMPTZ,
          CHECK(stored<(evidence->>'start')::timestamptz))`,[]);
        for(const r of (await this.query(`SELECT id,evidence,result FROM ${table}`,[])).rows)this.saved.set(r.id,r);
        this.loaded=true;
      }
      const games:any[]=Array.isArray(data.lm)?data.lm:data.lm?.games??[];
      const optional=async(sql:string)=>this.query(sql,[]).then(r=>r.rows).catch(()=>[]);
      const date=new Date(now).toLocaleDateString("en-CA",{timeZone:"America/Chicago"});
      const [frames,rh,feed]=await Promise.all([
        optional("SELECT DISTINCT ON(fixture) id,fixture,evidence FROM ml_trial_events WHERE kind='decision' AND kickoff>now() AND observed>now()-interval '10 minutes' ORDER BY fixture,observed DESC,id"),
        this.manual?optional("SELECT pick_id,reading,received FROM best_bet_rh_quotes WHERE received>now()-interval '2 minutes' ORDER BY received DESC"):[],
        this.teams&&games.some(g=>g.sport==="NHL"&&Date.parse(g.gameTime)>now)?goalieFeed(date).catch(()=>null):null]);
      const fresh:Signal[]=[];
      for(const g of games){
        if(!g.id||!g.sport||!g.homeTeam||!g.awayTeam||!(Date.parse(g.gameTime)>now)||games.filter(x=>x.id===g.id).length!==1)continue;
        fresh.push(...markets(g,now,frames.find(f=>f.fixture===names(g))));
        if(feed&&this.teams&&g.sport==="NHL"){
          const checked=Date.now();
          const match=goalieScreens(g,feed,this.teams,checked);
          if(!match)continue;
          const {best,proof,split,screens}=match;
          for(const [rule,qualifies] of Object.entries(screens)){
            fresh.push(signal({game:String(g.id),sport:g.sport,start:iso(Date.parse(g.gameTime)),at:iso(checked),
              away:g.awayTeam,home:g.homeTeam,venue:"Sportsbook",rule,side:best.side,line:best.line,
              pick:g[best.side+"Team"]+" "+(best.line>0?"+":"")+best.line,book:best.book,
              price:String(best.price),cost:best.cost,p:null,split,proof},qualifies?null:"Goalie conditions not met"));
          }
        }
      }
      for(const b of bets){
        const p=prop(b,candidates,data,now);
        if(p)fresh.push(p);
      }
      for(const d of fresh.slice()){
        const match=rh.map(r=>robinhood(d,r,now)).find(Boolean);
        if(match)fresh.push(match);
      }
      const pending=fresh.filter(d=>!this.saved.has(d.id));
      if(pending.length){
        const inserted=await this.query(`INSERT INTO ${table}(id,evidence)
          SELECT v->>'id',v FROM jsonb_array_elements($1::jsonb) v
          WHERE clock_timestamp()<(v->>'start')::timestamptz AND clock_timestamp() BETWEEN
          (v->>'at')::timestamptz AND (v->>'at')::timestamptz+interval '2 minutes'
          ON CONFLICT DO NOTHING RETURNING id,evidence,result`,[JSON.stringify(pending)]);
        for(const r of inserted.rows)this.saved.set(r.id,r);
      }
      this.current=fresh;
      this.at=now;
      let reads=0;
      const scores=new Map<string,any>();
      for(const row of Array.from(this.saved.values())){
        const d=row.evidence;
        if(row.result||Date.parse(d.start)>now)continue;
        let result;
        if(d.original){
          const r=log.find(x=>x.permanentId===d.original);
          if(!r||r.pick!==d.pick||r.grade?.line!==d.line||Date.parse(r.gameTime)!==Date.parse(d.start)||
            !(Date.parse(r.gradedAt)>=Date.parse(d.start)&&Date.parse(r.gradedAt)<=now))continue;
          result=r.result;
        }else{
          const game=games.find(g=>g.id===d.game&&g.status==="final"&&g.homeTeam===d.home&&g.awayTeam===d.away&&Date.parse(g.gameTime)===Date.parse(d.start));
          let score=game?.finalScore;
          if(!score&&now-Date.parse(d.start)>3*3600000&&now-Date.parse(d.start)<7*86400000){
            if(!scores.has(d.game)&&reads++<4)scores.set(d.game,await finalGame(d.sport,d.start,d.away,d.home,true,false,true));
            score=scores.get(d.game);
          }
          if(!score||![score.home,score.away].every(n=>Number.isInteger(n)&&n>=0))continue;
          const delta=(score.home-score.away)*(d.side==="home"?1:-1)+(d.line??0);
          result=delta===0?"push":delta>0?"won":"lost";
        }
        if(!["won","lost","push"].includes(result))continue;
        const updated=await this.query(`UPDATE ${table} SET result=$2,graded=clock_timestamp()
          WHERE id=$1 AND result IS NULL AND clock_timestamp()>=(evidence->>'start')::timestamptz RETURNING result`,[d.id,result]);
        if(updated.rows.length)row.result=updated.rows[0].result;
      }
      this.delayed=false;
    }catch{this.delayed=true;}finally{this.busy=false;}
  }
  preview(now:number){
    const rows=Array.from(this.saved.values()).sort((a,b)=>a.evidence.start.localeCompare(b.evidence.start)||a.id.localeCompare(b.id));
    const groups=new Map<string,(Result&{cost:number})[]>(),missing=new Set<string>(),seen=new Set<string>();
    for(const {evidence:d,result} of rows){
      if(d.action!=="PAPER")continue;
      if(!groups.has(d.key))groups.set(d.key,[]);
      if(!result&&Date.parse(d.start)<now-24*3600000)missing.add(d.key);
      if(result!=="won"&&result!=="lost")continue;
      const event=JSON.stringify([d.key,d.original?(d.proof as any)?.fixture??(d.proof as any)?.benchmark?.fixture:d.game]);
      if(seen.has(event))missing.add(d.key);
      seen.add(event);
      const win=result==="won",cost=d.cost;
      groups.get(d.key)!.push({cost,win,net:win?1/cost-1:-1,stress:win?1/Math.min(1,cost+.02)-1:-1,day:d.start.slice(0,10)});
    }
    return {saved:rows.length,delayed:this.delayed||now-this.at>180000,groups:Array.from(groups,([key,r])=>({
      key,...gate(r),...(missing.has(key)?{label:"Tracking: check coverage or duplicate games"}:{})})),
      current:rows.map(r=>r.evidence).filter(d=>Date.parse(d.start)>now).map(({proof,split,...d})=>d)
        .sort((a,b)=>b.venue.localeCompare(a.venue)||b.action.localeCompare(a.action))};
  }
}
