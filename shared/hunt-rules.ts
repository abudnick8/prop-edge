import {z} from "zod";
import {consensus,quotesFromOddsApi,RETAIL_BOOKS} from "./lead-rules";
import {homeSpread,moneyline,type QuoteRow,type Side} from "./pregame-paper";

const text=z.string().trim().min(1).max(2000),num=z.number().finite(),count=num.int().nonnegative();
const features=z.enum(["pickPct","homePct","favPct","sharpGap","dispersion","books","move_t24","move_t6",
  "move_morning","spreadHome","hoursToStart","startHourET","dow","oppPlayedYesterday","selfPlayedYesterday"]);
const condition=z.object({feature:features,op:z.enum([">=",">","<=","<","==","!="]),value:num}).strict();
const sample=z.object({bets:count,w:count,l:count,pf:num.nonnegative().nullable(),maxDrawdown:num.nonnegative(),returnPct:num})
  .strict().refine(x=>x.w+x.l<=x.bets);
const evidence=z.object({source:text,range:text,research:sample,hidden:sample,attempts:count.min(1),
  gates:z.array(z.object({name:text,pass:z.boolean()}).strict()).nonempty()}).strict();
const backtest=z.object({rule:text,live:z.boolean(),seasons:text,w:count,l:count,needed:num.min(0).max(100),units:num,worseUnits:num,
  result:z.enum(["Passed","Did not pass","Failed","Lost money"])}).strict().refine(x=>x.w+x.l>0);
const schema=z.object({
  id:z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),version:count.min(1).max(2147483647),name:text,description:text,
  sport:z.enum(["nba","nfl","nhl","mlb"]),market:z.enum(["moneyline","spread"]),
  entry:z.enum(["t24","t6","t1","morning","close"]),pick:z.enum(["home","away","favorite","underdog","sharp_side"]),
  settings:z.record(num).refine(s=>Object.keys(s).length<=3).default({}),
  when:z.array(condition),pause:z.array(condition),lane:z.enum(["backtest","forward"]),
  premortem:z.object({savedAt:z.string().datetime({offset:true}).refine(v=>Number.isFinite(Date.parse(v))),likelyLoss:text,worstLoss:text,
    warnings:z.array(z.union([condition.extend({text}),z.object({text,quickCheck:text,rejectIf:text,
      check:z.enum(["clv40","clusters60","volume30"])}).strict()]))}).strict(),
  evidence:evidence.nullable(),evidenceLine:text.optional(),backtests:z.array(backtest).nonempty().optional(),
  status:z.enum(["forward_study","ticket_ready","rejected"]),reason:text
}).strict().refine(x=>x.sport==="nfl"||x.market!=="spread","Only NFL spreads are supported")
  .refine(x=>x.lane==="forward"?x.status!=="ticket_ready":!!x.evidence&&x.status!=="forward_study","Invalid lane or evidence")
  .refine(x=>x.status!=="ticket_ready"||x.evidence?.gates.every(g=>g.pass),"Failed evidence gate");
export type Idea=z.infer<typeof schema>;
export type Features=Record<z.infer<typeof features>,number|null>;
export function validateIdeas(raw:unknown){
  const invalid:string[]=[],ideas:Idea[]=[];
  if(!Array.isArray(raw))return {ideas,invalid:["Expected a list of ideas"]};
  for(const [i,x] of Array.from(raw.entries())){
    const result=schema.safeParse(x);
    if(!result.success){invalid.push("Idea "+(i+1)+": "+result.error.issues[0].path.join(".")+" "+result.error.issues[0].message);continue}
    if(["NFL_LATE_MOVE","NBA_VS_B2B"].includes(x.id)||raw.filter(r=>r?.id===x.id).length!==1){
      invalid.push("Duplicate or reserved ID: "+x.id);continue;
    }
    ideas.push(result.data);
  }
  return {ideas,invalid};
}
export function matches(f:Partial<Features>,c:z.infer<typeof condition>){
  const n=f[c.feature],v=c.value;
  if(n==null||!Number.isFinite(n)||!Number.isFinite(v))return false;
  switch(c.op){
    case ">=":return n>=v; case ">":return n>v; case "<=":return n<=v;
    case "<":return n<v; case "==":return n===v; case "!=":return n!==v; default:return false;
  }
}
export type Reading=QuoteRow&{sport:string;event_id:string;checkpoint:string;captured_at:Date;commence_time:Date};
const etHour=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",hour:"2-digit",hourCycle:"h23"});
const etDay=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/New_York"});
const retail:readonly string[]=RETAIL_BOOKS;
function differences(row:Reading){
  const pairs=new Map<string,number>();
  for(const b of row.bookmakers){
    const p=moneyline({...row,bookmakers:[b]}).homePct;
    if(p!=null&&!pairs.has(b.key))pairs.set(b.key,p);
  }
  const filter=(books:readonly string[])=>books.flatMap(k=>pairs.has(k)?[pairs.get(k)!]:[]);
  const sharp=filter(["pinnacle","circasports"]),shops=filter(retail).sort((a,b)=>a-b),n=shops.length;
  const gap=pairs.has("pinnacle")&&n>=3?sharp.reduce((a,b)=>a+b)/sharp.length-(shops[(n-1)>>1]+shops[n>>1])/2:null;
  const all=Array.from(pairs.values());
  return {gap,dispersion:all.length>=2?Math.max(...all)-Math.min(...all):null};
}
export function evaluate(idea:Idea,r:Reading,history:Reading[],played?:Record<Side,boolean>){
  const start=+r.commence_time,at=+r.captured_at;
  if(idea.status==="rejected"||idea.entry!==r.checkpoint||idea.sport!==r.sport||!(start>at)||!(Date.parse(idea.premortem.savedAt)<=at))return null;
  const ml=moneyline(r),h=ml.homePct,{gap,dispersion}=differences(r);
  let side:Side;
  if(idea.pick==="sharp_side"){
    if(gap==null||Math.abs(gap)<1e-9)return null;
    side=gap>0?"home":"away";
  }else if(idea.pick==="favorite"||idea.pick==="underdog"){
    if(h==null||h===50)return null;
    side=(h>50)===(idea.pick==="favorite")?"home":"away";
  }else side=idea.pick;
  const pickPct=h==null?null:side==="home"?h:100-h;
  const move=(checkpoint:string)=>{
    const before=history.filter(x=>x.sport===r.sport&&x.event_id===r.event_id&&x.checkpoint===checkpoint&&
      x.home_team===r.home_team&&x.away_team===r.away_team&&+x.captured_at<at&&Math.abs(+x.commence_time-start)<=10800000)
      .sort((a,b)=>+b.captured_at- +a.captured_at)[0];
    const prior=before&&moneyline(before).homePct;
    return prior==null||pickPct==null?null:pickPct-(side==="home"?prior:100-prior);
  };
  const spread=r.sport==="nfl"?homeSpread(r):null;
  const shop=moneyline({...r,bookmakers:r.bookmakers.filter(b=>retail.includes(b?.key))});
  let line:number|null=null,price=shop[side],books=ml.books;
  if(idea.market==="spread"){
    const c=consensus(quotesFromOddsApi(r.bookmakers,"spreads",r[side==="home"?"home_team":"away_team"]),lines=>Math.min(...lines));
    if(!c.ok)return null;
    line=c.line;price=c.price;books=c.booksOnLine;
  }
  if(price==null||!books)return null;
  const f:Features={homePct:h,pickPct,favPct:h==null?null:Math.max(h,100-h),dispersion,books,
    sharpGap:gap==null?null:side==="home"?gap:-gap,move_t24:move("t24"),move_t6:move("t6"),move_morning:move("morning"),
    spreadHome:spread?.line??null,hoursToStart:(start-at)/3600000,startHourET:Number(etHour.format(start)),
    dow:new Date(etDay.format(start)).getUTCDay(),selfPlayedYesterday:played?Number(played[side]):null,
    oppPlayedYesterday:played?Number(played[side==="home"?"away":"home"]):null};
  if(!idea.when.every(c=>matches(f,c)))return null;
  const warnings=[...idea.pause.filter(c=>matches(f,c)).map(describe),
    ...idea.premortem.warnings.filter(c=>"feature" in c&&matches(f,c)).map(c=>c.text)];
  return {side,line,price,books,features:f,warnings};
}
const words:Record<keyof Features,string>={pickPct:"pick chance (%)",homePct:"home chance (%)",favPct:"favorite chance (%)",
  sharpGap:"sharp minus retail chance (points)",dispersion:"book range (points)",books:"books",
  move_t24:"change since 24h",move_t6:"change since 6h",move_morning:"change since morning",spreadHome:"home spread",
  hoursToStart:"hours to start",startHourET:"start hour ET",dow:"weekday (Sunday is 0)",
  selfPlayedYesterday:"team played yesterday (1 means yes)",oppPlayedYesterday:"opponent played yesterday (1 means yes)"};
const describe=(c:z.infer<typeof condition>)=>words[c.feature]+" "+c.op+" "+c.value;
export function ruleText(i:Idea){
  const pick={sharp_side:"side rated higher by sharp books",home:"home team",away:"away team",favorite:"favorite",underdog:"underdog"}[i.pick];
  const time={t24:"24 hours out",t6:"6 hours out",t1:"one hour out",morning:"in the morning",close:"at the close"}[i.entry];
  return "Take the "+pick+" on the "+i.market+" "+time+(i.when.length?" when "+i.when.map(describe).join(" and "):"")+
    (i.pause.length?". Pause if "+i.pause.map(describe).join(" or "):"")+".";
}
