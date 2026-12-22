import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

const path = "/api/best-bets/owner/robinhood";
const token = () => localStorage.getItem("ciq_token") ?? undefined;
const time = (v:string) => new Date(v).toLocaleString("en-US", {
  timeZone:"America/Chicago", month:"short",day:"numeric",hour:"numeric",minute:"2-digit",second:"2-digit"
})+" CT";

function QuoteCard({card, reload}:{card:any;reload:()=>void}) {
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  const {target:t,history,net,open,due} = card;
  const last = history[0];
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const f = new FormData(form);
    setBusy(true);
    try {
      await apiRequest("POST",path,{target:t,venue:f.get("venue"),contract:f.get("contract"),
        outcome:f.get("outcome"),bid:Number(f.get("bid")),ask:Number(f.get("ask")),
        fee:Number(f.get("fee")),confirmed:f.has("confirmed")},token());
      form.reset();
      setMessage("Saved as an owner-reported quote.");
    } catch { setMessage("Save not confirmed. Check history, game time, contract and prices before retrying."); }
    finally { setBusy(false); reload(); }
  }
  return <details className="rounded-lg border border-slate-200 bg-white p-3">
    <summary className="cursor-pointer font-semibold">{t.sport} · {t.pick} · {last?
      last.cost+"¢ with fees at "+time(last.received):"Robinhood unavailable"}
      {due.length>0 && " · Due: "+due.join(" / ")}</summary>
    <p className="my-2">{t.matchup} · {time(t.gameTime)} · {t.market} / {t.side} {t.line??""}</p>
    {last && <div className="mb-2">
      <p>Last saved break-even: {last.cost}% · {last.bookPct==null?"Matching sportsbook price unavailable":
        "Book "+last.bookAmerican+" ("+last.bookPct.toFixed(2)+"%). Robinhood "+
        (last.savings===0?"matches":Math.abs(last.savings).toFixed(2)+" pts "+(last.savings>0?"lower":"higher"))}</p>
      {net!=null && <p>Paper result using pick grade: {net}¢ per contract. Not a confirmed fill or settlement.</p>}
      {history.map((r:any)=><p key={r.received} className="break-words border-t py-1">
        {time(r.received)} · {r.checkpoints.join(" / ")||"Extra"} · {r.venue} {r.contract} {r.outcome}
        {" · "}Bid {r.bid}¢ / ask {r.ask}¢ + {r.fee}¢ fee · Book {r.bookAmerican??"unavailable"} {r.bookSource} at {time(r.bookAt)}
      </p>)}
    </div>}
    {open ? <form onSubmit={save} className="space-y-2">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {[["venue","Venue","Rothera","CDNA","Kalshi"],["outcome","Buy side","Yes","No"]].map(([name,label,...values])=>
          <label key={name}>{label}<select required name={name} defaultValue="" className="block w-full rounded border bg-white p-2">
            <option value="" disabled>Choose</option>{values.map(v=><option key={v}>{v}</option>)}</select></label>)}
        <label>Contract ID<input required maxLength={120} name="contract" className="block w-full rounded border p-2"/></label>
        {["bid","ask","fee"].map(k=><label key={k} className="capitalize">{k} (¢)
          <input required name={k} type="number" step="0.01" min={k==="ask"?0.01:0} max="99.99" className="block w-full rounded border p-2"/></label>)}
      </div>
      <label className="block"><input required type="checkbox" name="confirmed"/> I can store this current Robinhood quote. The event, player, side, line and settlement rules match exactly. Fee includes all costs to hold one $1 contract to settlement.</label>
      <button disabled={busy} className="rounded bg-slate-900 px-3 py-2 text-white">{busy?"Saving…":"Save paper quote"}</button>
    </form>:<p>Entry closed or no matching pregame market.</p>}
    <p role="status">{message}</p>
  </details>;
}

export function RobinhoodJournal() {
  const {data,isError,refetch} = useQuery({
    queryKey:[path],queryFn:async()=> (await apiRequest("GET",path,undefined,token())).json(),
    refetchInterval:30000,gcTime:0,retry:false
  });
  return <section className="space-y-2 border-y py-3 text-xs text-slate-800">
    <h3 className="text-sm font-bold">Phase C · Robinhood paper prices</h3>
    <p>Manual only. Record the buy side at issue, 60 and 5 minutes before start. Each window lasts two minutes. Never enter a trade print, estimated fee or old quote. Lower break-even alone does not establish an edge.</p>
    <p>Last 30 days · Latest pregame ask plus fees per pick. No order or public pick changes.</p>
    {isError ? <p>Journal unavailable.</p> : !data ? <p>Loading quotes…</p> : !data.cards.length ?
      <p>No matching picks or saved quotes.</p> : data.cards.map((card:any)=>
      <QuoteCard key={card.target.id} card={card} reload={()=>void refetch()}/>)}
  </section>;
}
