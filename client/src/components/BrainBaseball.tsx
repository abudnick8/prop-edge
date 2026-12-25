import {useMemo, useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {apiRequest} from "../lib/queryClient";
import {baseballDays, baseballSource, labs, recordOf, type BaseballFeed, type Card, type Lab} from "../lib/brainBaseball";

const modes = Object.keys(labs) as Lab[];
const pct = (v?: number | null) => v == null ? "N/A" : v + "%";
const avg = (v?: number) => typeof v === "number" ? v.toFixed(3) : "N/A";
const label = (p: Card) => [p.slot, p.name || p.pickTeam, p.team].filter(Boolean).join(" · ");
const result = (p: Card) => p.result?.replace(/_/g, " ").toUpperCase() || "Ungraded";

function Evidence({p,lab}:{p: Card;lab: Lab}) {
  const team = lab === "teams" || lab === "pod";
  const streak = lab === "streak";
  const drivers = p.topDrivers?.map(d => [d.name,d.label].filter(Boolean).join(": "))
    ?? p.edgeDrivers?.map(d => d.name + " +" + Number(d.gap).toFixed(1)) ?? p.reasons ?? [];
  return <>
    <div className="cb-read">
      <span>{team ? "Model score" : streak ? "CIQ score" : "Hit model"}
        <b>{team ? p.winnerScore ?? p.score ?? "N/A" : pct(streak ? p.score : p.hitProbability)}</b></span>
      <span>{team ? "Moneyline" : "Hits / AB"}<b>{team
        ? p.pickML == null ? "N/A" : (p.pickML > 0 ? "+" : "") + p.pickML
        : (p.hits ?? "?") + " / " + (p.ab ?? "?")}</b></span>
      <span>Result<b>{result(p)}</b></span>
    </div>
    <div className="cb-note">
      <strong>{p.name || p.pickTeam}</strong>
      {team && p.oppTeam && <> vs. {p.oppTeam}</>}
      {!team && p.opponentPitcher?.name && <> vs. {p.opponentPitcher.name}
        {p.pitcherStats?.era != null && <> ({p.pitcherStats.era} ERA)</>}</>}
      {p.finalScore && <p>Final: {p.finalScore}</p>}
      {p.isScratched && <p><strong>Scratched from lineup</strong></p>}
      {p.lineupSlot != null && <p>Lineup slot {p.lineupSlot} · {p.lineupSource || "Status unavailable"}</p>}
      {p.grade && <p>Model grade: {p.grade}</p>}
      {(p.mbGrade || p.mbScore != null) && <p>Moneyball: {p.mbGrade ?? "No grade"} · {p.mbScore ?? "N/A"} points</p>}
      {p.expectedRuns && <p>Expected runs: {p.expectedRuns.pickRpg ?? "?"} vs. {p.expectedRuns.oppRpg ?? "?"}</p>}
      {drivers.slice(0,3).map((d,i) => <p key={i}>{d}</p>)}
    </div>
    {p.stats && <div className="cb-read">
      <span>7-day AVG<b>{avg(p.stats.avg7)}</b></span>
      <span>14-day AVG<b>{avg(p.stats.avg14)}</b></span>
      <span>Season AVG<b>{avg(p.stats.avgSeason)}</b></span>
    </div>}
  </>;
}

export function BrainBaseball({day,initial}:{day:string;initial:string}) {
  return <LabPanel key={day + initial} day={day} start={modes.find(m => m === initial) ?? "bts"}/>;
}

function LabPanel({day,start}:{day:string;start:Lab}) {
  const [lab,setLab] = useState(start);
  const [archive,setArchive] = useState(false);
  const [date,setDate] = useState("");
  const [choice,setChoice] = useState("");
  const url = baseballSource(lab, archive);
  const {data,isFetching,isError,refetch,dataUpdatedAt} = useQuery<BaseballFeed>({
    queryKey:["brain-baseball",url,day],
    queryFn: async () => {
      const feed=await (await apiRequest("GET",url)).json();
      if(!feed || (feed.error && feed.error!=="No MLB games scheduled")) throw Error("Unavailable");
      return feed;
    },
    staleTime: 120000, retry:false, refetchOnWindowFocus:false,
  });
  const days = useMemo(() => data ? baseballDays(data,lab,day,archive) : [],[data,lab,day,archive]);
  const selected = days.find(d => d.date === date) ?? days[0];
  const rows = selected?.rows ?? [];
  const id = (p:Card) => [selected?.date,p.playerId,label(p),p.lockedAt].join("|");
  const card = rows.find(p => id(p) === choice) ?? rows[0];
  const team = lab === "teams" || lab === "pod";
  const streak = lab === "streak";
  const record = recordOf(rows);
  const total = useMemo(()=>recordOf(days.flatMap(d=>d.rows)),[days]);
  function switchTo(mode:Lab, past:boolean) {
    setLab(mode); setArchive(past); setDate(""); setChoice("");
  }
  return <section className="cb-panel" aria-label="MLB Lab">
    <h2>MLB Lab</h2>
    <small>Inspect the model, matchup and recorded outcome.</small>
    <div className="cb-tabs">{modes.map(m => <button key={m} aria-pressed={lab === m}
      onClick={() => switchTo(m,archive)}>{labs[m]}</button>)}</div>
    <div className="cb-tabs">
      <button aria-pressed={!archive} onClick={() => switchTo(lab,false)}>Today</button>
      <button aria-pressed={archive} onClick={() => switchTo(lab,true)}>Archive</button>
      <button disabled={isFetching} onClick={() => void refetch()}>{isFetching ? "Loading…" : "Refresh"}</button>
    </div>
    <small aria-live="polite">{archive ? "Archive · Saved picks only" : "Today · " + day + " CT"} · {labs[lab]}</small>
    {isError && <p role="alert">Could not refresh this feed. {data ? "Showing cached results." : "Try Refresh."}</p>}
    {streak && data && !archive && <div className="cb-read">
      <span>Current<b>{data.currentStreak ?? "N/A"}</b></span>
      <span>Best<b>{data.bestStreak ?? "N/A"}</b></span>
      <span>Goal<b>{data.goal ?? "N/A"}</b></span>
    </div>}
    {!selected && data && <div className="cb-note">{archive ? "No earlier picks returned for this model." :
      data.error==="No MLB games scheduled" ? "No MLB games scheduled today. Open Archive to replay saved picks." :
      "No picks returned for today. Open Archive to inspect saved dates."}</div>}
    {selected && card && <>
      {archive&&!streak&&<div className="cb-archive">
        <strong>{days.length} saved dates</strong>
        <span>{total.wins} W · {total.losses} L · {total.rate==null?"No decisions":pct(total.rate)+" graded win rate"}</span>
      </div>}
      {archive && <label>Archive date (CT)
        <select value={selected.date} onChange={e => {setDate(e.target.value);setChoice("");}}>
          {days.map(d => <option key={d.date} value={d.date}>{d.date} · {d.rows.length} {d.rows.length === 1 ? "pick" : "picks"}</option>)}
        </select>
      </label>}
      {streak ? <p>{selected.entry.isDouble ? "Double · Both must hit" : "Single"} · Day: {result(selected.entry)}
        <br/>Streak before: {selected.entry.streakBefore ?? "N/A"} · After: {selected.entry.streakAfter ?? "Unrecorded"}</p>
        : <small>Day record · {record.wins} W / {record.losses} L · {record.rate == null ? "No decisions" : pct(record.rate) + " of decisions won"}</small>}
      <label>{team ? "Team selection" : "Player"}
        <select value={id(card)} onChange={e => setChoice(e.target.value)}>
          {rows.map(p => <option key={id(p)} value={id(p)}>{label(p)} · {result(p)}</option>)}
        </select>
      </label>
      <Evidence p={card} lab={lab}/>
    </>}
    <details className="cb-sources">
      <summary>Source &amp; grading</summary>
      <p>Clubhouse IQ · {url}</p>
      {!!dataUpdatedAt&&<p>Last read: {new Date(dataUpdatedAt).toLocaleString("en-US",{timeZone:"America/Chicago"})} CT</p>}
      {!team && !streak && <p>{archive ? "Saved snapshot._mbExtraSlot marks Moneyball entries." :
        "Moneyball uses mbPicks. Beat the Streak excludes those extra slots."}</p>}
      {streak && <p>Only recent days returned by the streak feed are available.</p>}
      {team && <p>Saved entries take precedence over a refreshed slate. Model points are not win percentages.</p>}
      <p>Results come from the feed, not inferred scores. Only wins and losses count toward the win rate.</p>
      {card?.lockedAt && <p>Locked: {card.lockedAt}</p>}
      {card?.gradedAt && <p>Graded: {card.gradedAt}</p>}
    </details>
  </section>;
}
