import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {CartesianGrid,Line,LineChart,ReferenceLine,ResponsiveContainer,Tooltip,XAxis,YAxis} from "recharts";
import {apiRequest} from "@/lib/queryClient";
import type {QualityReport} from "../../../server/pick-trial";

type Stats=QualityReport["history"]["original"];
type Game=QualityReport["study"]["games"][number];
type Comparison=[string,Stats,string];
const num=(x:number|null,d=2)=>x==null?"N/A":x.toFixed(d);
const pct=(x:number|null)=>x==null?"N/A":num(x*100,1)+"%";
const units=(x:number)=>(x>0?"+":"")+num(x)+"u";
const odds=(x:number|null)=>x==null?"N/A":(x>0?"+":"")+x;
const clock=(t:string)=>new Date(t).toLocaleString("en-US",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:"America/Chicago"})+" CT";
const gameLabel=(g:Game)=>[g.away.split(" ").at(-1),"at",g.home.split(" ").at(-1),"·",clock(g.cutoff).split(",")[0]].join(" ");
const marketLabel=(r:Game["rows"][number])=>r.market==="ml"?"Moneyline":r.market==="total"?"Game total":r.market.replace(/ O\/U$/,"");
const shops:Record<string,string>={draftkings:"DraftKings",fanduel:"FanDuel",betmgm:"BetMGM",williamhill_us:"Caesars",betrivers:"BetRivers"};
function Compare({rows}:{rows:Comparison[]}){
  const [selection,select]=useState(0);
  const [label,s,why]=rows[selection]??rows[0];
  return <div className="space-y-2">
    <div className="grid grid-cols-[minmax(0,1fr)_3.1rem_4.2rem_3.6rem] text-right gap-x-1 px-2 font-medium text-muted-foreground">
      <span className="text-left">Select a test</span><span>W-L</span><span>Net</span><span>ROI</span>
    </div>
    <div className="rounded-lg border border-border overflow-hidden divide-y divide-border">
      {rows.map(([name,r],i)=><button type="button" key={name} aria-pressed={label===name} onClick={()=>select(i)}
        className={"w-full grid grid-cols-[minmax(0,1fr)_3.1rem_4.2rem_3.6rem] gap-x-1 items-center text-right p-2 tabular-nums hover:bg-muted "+
          (label===name?"bg-blue-50 text-blue-900 dark:text-blue-200 dark:bg-blue-950/50 font-semibold":"")}>
        <span className="text-left">{name}</span><span>{r.w+r.l?r.w+"-"+r.l:"N/A"}</span>
        <span>{r.risk?units(r.units):"N/A"}</span><span>{pct(r.roi)}</span>
      </button>)}
    </div>
    <p>{why}</p>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-1 rounded-lg bg-muted/50 p-2 tabular-nums">
      <span>Win rate <b>{pct(s.rate)}</b></span><span>Risked <b>{num(s.risk,1)}u</b></span>
      <span>Drawdown <b>{num(s.drawdown)}u</b></span><span>Games <b>{s.games}</b></span>
      <span>Selected <b>{s.taken}/{s.n}</b></span><span>Missing <b>{s.missing}</b></span>
      <span>Pending <b>{s.pending}</b></span><span>Pushes <b>{s.push}</b></span>
    </div>
    {s.series.length>1?<figure aria-label={label+" net units by game day"} className="min-w-0">
      <figcaption className="font-semibold mb-2">{label} · cumulative units</figcaption>
      <div className="h-36 min-w-0 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={s.series} margin={{left:0,right:12,top:6,bottom:0}}>
            <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={.09}/>
            <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{fontSize:11}} minTickGap={20} tickFormatter={(day:string)=>day.slice(5).replace("-","/")}/>
            <YAxis width={38} tickLine={false} axisLine={false} tick={{fontSize:11}} tickFormatter={(x:number)=>num(x,1)}/>
            <ReferenceLine y={0} stroke="#94a3b8" strokeDasharray="4 4"/>
            <Tooltip formatter={value=>[units(Number(value)),"Net"]} contentStyle={{background:"hsl(var(--background))",borderRadius:8}}/>
            <Line type="linear" dataKey="net" name="Net" stroke="#2563eb" strokeWidth={2} dot={s.series.length<15} isAnimationActive={false}/>
          </LineChart>
        </ResponsiveContainer>
      </div>
    </figure>:<p className="text-muted-foreground">A trend needs at least two settled game days.</p>}
    <details>
      <summary className="font-semibold cursor-pointer">Forecast and price checks</summary>
      <div className="space-y-1 text-muted-foreground mt-2">
        <p>Win estimate {pct(s.predicted)} vs {pct(s.observed)} observed on {s.forecasts} priced forecasts. Brier {num(s.brier,3)} · log loss {num(s.logLoss,3)}. Lower is better.</p>
        {s.calibration.map(b=><p key={b.from}>{pct(b.from)} to {pct(b.from+.1)}: predicted {pct(b.p)}, actual {pct(b.actual)} ({b.n}).</p>)}
        <p>Five odds points worse: {pct(s.worse)} ROI. Approximate lower 95% return bound grouped by day: {pct(s.roiLow)}.</p>
        <p>Against the other books on {s.paired} matching forecasts: Brier improvement {num(s.pairedBrierGain,3)}, log loss improvement {num(s.pairedLogGain,3)}. Positive is better.</p>
        <p>Closing value vs Pinnacle and Circa: {pct(s.clv)} ({s.closes} later comparisons). Missing closes are not zeros.</p>
      </div>
    </details>
  </div>;
}
function ReviewGame({game:g}:{game:Game}){
  const [focus,pick]=useState(0);
  const r=g.rows[focus]??g.rows[0];
  if(!r)return null;
  const v=r.values;
  return <div className="space-y-2">
    <label className="block font-semibold">Market
      <select aria-label="Study market" value={focus} onChange={e=>pick(+e.target.value)}
        className="block w-full min-w-0 rounded-lg border border-border bg-background text-foreground p-2 mt-1 font-normal">
        {g.rows.map((x,i)=><option value={i} key={i}>{x.player?String(x.player).replace(/^(\S)\S+ /,"$1. "):""} {marketLabel(x)} {x.line??""}</option>)}
      </select>
    </label>
    <p><b>{r.risk?"Paper test · "+num(r.risk)+"u":"PASS"}</b> · {r.reason}. {r.grade==="pending"?"":((r.risk?"Result: ":"Tracked outcome: ")+r.grade+".")}</p>
    <p>{r.player?r.player+" · "+marketLabel(r)+" · ":""}{!r.directionKnown?"No verified side":r.side==="home"?g.home:r.side==="away"?g.away:r.side==="over"?"Over":"Under"} {r.line??""} · {r.book&&r.directionKnown?shops[r.book]+" "+odds(r.price):"No verified price"} · {r.quotes} fresh {r.quotes===1?"book":"books"} (3 required). {r.limit!=null&&r.directionKnown?"Limit "+odds(r.limit)+" or better.":""}</p>
    {!r.book&&r.postedAt&&<p>DraftKings line observed {clock(r.postedAt)}. A posted line alone cannot qualify a bet.</p>}
    {r.directionKnown&&<p>Estimate {pct(r.p)} vs {pct(r.required)} break-even. Expected return {pct(r.ev)}.{r.prior!=null?" First check on this side: "+pct(r.prior)+".":""}</p>}
    {v.pace!=null&&v.margin!=null&&<>
      <p>Projected total {num(v.total,1)} · Home margin {num(v.margin,1)} · Pace {num(v.pace,1)} possessions.</p>
      <p>Missing minutes: away {num(v.awayOut,1)}, home {num(v.homeOut,1)}. Fatigue adjustment: away {num(v.awayFatigue)}, home {num(v.homeFatigue)} points.</p>
    </>}
    {v.expectedVolume!=null&&<>
      <p>Season {num(v.season,1)} · Last five {num(v.last5,1)} · Expected opportunities {num(v.expectedVolume,1)} · Projection {r.market==="Anytime TD"?pct(v.projection):num(v.projection,1)}.</p>
      <p>Matchup {pct(v.matchup)}, pace {pct(v.pace)}, weather {pct(v.weather)}, game script {pct(v.script)}, personnel {pct(v.personnel)}. Removing one game at a time: {pct(r.low)} to {pct(r.high)}.</p>
    </>}
    {g.total&&<p>Action Network total {g.total.line}: Under {g.total.under}% of tickets, {g.total.underMoney}% of dollars. Observed {clock(g.total.captured)}. {g.total.providerAt?"Updated "+clock(g.total.providerAt)+".":"Provider clock unknown."}</p>}
    <p className="text-muted-foreground">{g.window==="late"?"Final":"Early"} check {clock(g.checked)} · Cutoff {clock(g.cutoff)}. {g.confirmed?"Lineups checked "+clock(g.confirmed)+".":""}</p>
    <p className="text-muted-foreground">Provider {r.providerAt?clock(r.providerAt):"unknown"} · Quote captured {r.captured?clock(r.captured):"unknown"}. Not a live offer.</p>
  </div>;
}
function Report({data}:{data:QualityReport}){
  const {study:t,history:h}=data;
  const [view,set]=useState("Saved picks"),[key,select]=useState("");
  const game=t.games.find(g=>g.key===key)??t.games[0];
  const history:Comparison[]=[
    ["Original",h.original,"One unit per priced original. Withdrawn picks still grade at the saved price."],
    ["Final advice",h.final,"Only picks still recommended before the start, at their original prices. No sale assumed."],
    ["Game cap",h.cap,"Final advice with one unit split across the game. Conflicting sides and duplicate bets are skipped."],
    ["Price only",h.price,"Only the 2% return test on saved forecasts and prices. Not a three-book test or a validated forecast."],
    ["No conversion",h.direct,"Final advice without spread signals that were automatically changed to moneylines."],
    ["Full price test",h.strict,"A single saved price cannot establish three fresh two-sided quotes. Missing evidence stays a pass."],
  ];
  const future:Comparison[]=[
    ["Final test",t.last,"Final check with the one-unit cap. Early decisions are never counted again."],
    ["Early test",t.first,"First window only. Missing inputs are passes, not wins."],
    ["No cap",t.uncapped,"Same final model test, but one unit per passing market."],
    ["Candidates",t.baseline,"Raw candidates captured at the final check. They were not issued as bets."],
    ["Candidates capped",t.baselineCap,"Same raw candidates after the game cap and conflict checks."],
    ...t.byMarket.map(m=>[m.market==="ml"?"Moneyline":m.market==="total"?"Game total":m.market,m.stats,"Final test for this market only. Its stake is part of the one-unit game limit."] as Comparison),
  ];
  if(data.sport==="nba"){
    history.push(["Totals pulled",h.withdrawn,"Archived totals not in final advice. The log alone cannot tell us why the pick was pulled."]);
    const note=" Board prices only, not the three-book test. "+t.clockedPairs+" of "+t.hold.n+" pairs have advancing provider clocks.";
    future.push(["Keep total",t.hold,"First saved total with a named book and a money share at least 20 points above tickets. Same line at the final check."+note],
      ["Withdraw on split",t.withdraw,"Skip the same ticket if the gap shrinks below 20. Uses the initial price, not a sale or a new quote."+note]);
  }
  return <div className="mt-3 space-y-3">
    <p className="text-muted-foreground">{data.sport.toUpperCase()} · {data.from} to {data.through} CT. All books and price bands. The rows overlap.</p>
    <div role="group" aria-label="Pick quality view" className="flex rounded-lg bg-muted p-1 gap-1">
      {["Saved picks","New tests","Game detail"].map(k=><button key={k} type="button" aria-pressed={view===k} onClick={()=>set(k)}
        className={"flex-1 py-2 rounded-md "+(view===k?"bg-background font-bold shadow-sm":"text-muted-foreground")}>{k}</button>)}
    </div>
    {view==="Saved picks"?<>
      <Compare key="history" rows={history}/>
      <p className="text-muted-foreground">Excluded: {h.excluded.dropped} dropped, {h.excluded.unpriced} without prices, {h.excluded.unmatched+h.excluded.late+h.excluded.invalid+h.excluded.duplicate} unmatched, duplicate or invalid. No closing lines filled in.</p>
    </>:view==="Game detail"?game?<>
      <label className="block font-semibold">Game
        <select className="block min-w-0 w-full border border-border bg-background p-2 rounded-lg mt-1 font-normal"
          value={game.key} onChange={e=>select(e.target.value)}>
          {t.games.map(g=><option key={g.key} value={g.key}>{gameLabel(g)}</option>)}
        </select>
      </label>
      <p>{game.away} at {game.home} · {clock(game.cutoff)}</p>
      <ReviewGame key={game.key} game={game}/>
    </>:<p>No frozen game checks yet. PASS until verified inputs arrive.</p>:<>
      {t.first.n+t.last.n?<Compare key="future" rows={future}/>:<p>Waiting for the first pregame check. Older games cannot supply confirmed lineups or fresh quotes retroactively.</p>}
      {data.sport==="nba"&&data.splitCapture===false&&<p className="text-muted-foreground">New totals split comparisons are paused without permission to save repeat readings. Other tests continue.</p>}
      {t.forecasts.length>0&&<details>
        <summary className="font-semibold cursor-pointer">Projection accuracy without assuming a bet</summary>
        <p className="text-muted-foreground my-1">All settled final forecasts, including passes. Lower Brier scores are better. These checks earn no units.</p>
        {t.forecasts.map(x=><p key={x.market} className="py-1 border-t border-border">
          <b>{x.market==="ml"?"Moneyline":x.market}</b> · {x.n} scored, {x.unpriced} without verified prices · Brier {num(x.brier,3)}.
          {x.paired>0&&<> Improvement over the original prop model: {num(x.gain,3)} across {x.paired} identical lines. Positive is better.</>}
        </p>)}
      </details>}
      {t.missingLast>0&&<p>{t.missingLast} started games lack a final check. Early records were not carried forward.</p>}
      {t.reasons.length>0&&<details><summary className="font-semibold cursor-pointer">Why the final check said PASS</summary>
        {t.reasons.map(x=><div className="flex justify-between gap-3 py-1 border-b border-border" key={x.reason}><span>{x.reason}</span><b>{x.n}</b></div>)}
      </details>}
    </>}
  </div>;
}
export function PickQuality({sport}:{sport:string}){
  const [open,set]=useState(false);
  const url="/api/owner/moneyline/pick-quality?sport="+sport;
  const q=useQuery<QualityReport>({queryKey:[url],queryFn:()=>apiRequest("GET",url).then(r=>r.json()),
    enabled:open,retry:false,gcTime:0,refetchInterval:open?60000:false});
  return <details data-testid="pick-quality" className="min-w-0 border border-border rounded-lg p-3 text-xs leading-relaxed"
    onToggle={e=>set(e.currentTarget.open)}>
    <summary className="font-bold text-sm cursor-pointer">Pick quality · {sport.toUpperCase()}</summary>
    <p className="mt-2">Private comparison only. Strong requires a reviewed strategy with at least 70% wins, positive returns and later confirmation. The goal is 80%, not a guarantee. Moneylines need 300 settled bets per league and strategy.</p>
    {open&&(q.isError?<p role="alert" className="mt-2">Comparison unavailable. <button className="underline" onClick={()=>q.refetch()}>Try again</button></p>:
      q.data&&q.data.sport===sport?<Report data={q.data}/>:<p role="status">Loading saved checks…</p>)}
  </details>;
}
