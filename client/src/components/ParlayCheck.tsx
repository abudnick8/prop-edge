import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { LineChart, type Series } from "@/components/nfl/NflVisuals";
import {
  SPORTS, SPORT_LABEL, MAX_LEGS, POLYMARKET_US_DEFAULT, VENUE_LABEL, fmtAmerican, noVig, parsePrice, spreadLabel,
  type LegKind, type Market, type Sport, type Venue, type Verdict, type PriceFormat, type Side,
} from "@shared/parlay-check";

type SportPick = Sport | "mixed";
type Fmt = "auto" | PriceFormat;

interface TonightGame { key: string; sport: Sport; start: string; home: string; away: string; homeName: string; awayName: string; market: Market; book: string | null }
interface DraftLeg {
  id: number; sport: Sport; gameKey: string; gameLabel: string; home: string; away: string; kind: LegKind; side: Side;
  line: number | null; market: Market; propChance?: number | null; propLabel?: string; priceText: string; priceFormat: Fmt;
}

const fmtMoney = (v: number) => `${v < 0 ? "-" : "+"}$${Math.abs(Math.round(v)).toLocaleString("en-US")}`;
const pct1 = (p: number | null | undefined) => (p == null ? "-" : `${(p * 100).toFixed(1)}%`);
const sLine = (x: number | null | undefined) => (x == null ? "" : x > 0 ? `+${x}` : String(x));
const TONE: Record<Verdict, string> = {
  BET: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700",
  CLOSE: "border-amber-500/40 bg-amber-500/10 text-amber-700",
  PASS: "border-red-500/40 bg-red-500/10 text-red-700",
};
/** "validated" only means the model matches the closing market. It is not an edge, so the label says so. */
export const CALIBRATED_LABEL = "Calibrated, not an edge";
const STATUS_TEXT: Record<string, string> = { validated: CALIBRATED_LABEL, market: "market check only", off: "off" };
const STATUS_TONE: Record<string, string> = { validated: "text-emerald-700", market: "text-amber-700", off: "text-muted-foreground" };
const inputCls = "h-8 rounded-md border border-border bg-background px-2 text-xs";

function Pills<T extends string>({ value, options, onChange, testId }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; testId?: string }) {
  return (
    <div className="inline-flex flex-wrap rounded-lg border border-border bg-card p-0.5" data-testid={testId}>
      {options.map(o => (
        <button key={o.v} type="button" onClick={() => onChange(o.v)}
          className={`px-2.5 py-1 rounded-md text-xs font-bold ${value === o.v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function useTonight(sport: Sport) {
  return useQuery<any>({
    queryKey: ["/api/data-breakdown/parlay-check/tonight", sport],
    queryFn: () => apiRequest("GET", `/api/data-breakdown/parlay-check/tonight?sport=${sport}`).then(r => r.json()),
    staleTime: 5 * 60 * 1000,
  });
}
function useProps(sport: Sport, on: boolean) {
  return useQuery<any>({
    queryKey: ["/api/data-breakdown/parlay-check/props", sport],
    queryFn: () => apiRequest("GET", `/api/data-breakdown/parlay-check/props?sport=${sport}`).then(r => r.json()),
    staleTime: 5 * 60 * 1000, enabled: on,
  });
}

function defaultLine(kind: LegKind, side: Side, sport: Sport, m: Market): number | null {
  if (kind === "spread") {
    if (sport === "mlb" || sport === "nhl") return m.spreadHome != null ? (side === "home" ? m.spreadHome : -m.spreadHome) : side === "home" ? -1.5 : 1.5;
    return m.spreadHome == null ? null : side === "home" ? m.spreadHome : -m.spreadHome;
  }
  if (kind === "total") return m.total ?? null;
  return null;
}

/** Adds one leg: game from tonight's list (or typed by hand), leg type, side, line, optional price. */
function LegAdder({ sport, onAdd, count }: { sport: Sport; onAdd: (l: Omit<DraftLeg, "id">) => void; count: number }) {
  const tq = useTonight(sport);
  const games: TonightGame[] = tq.data?.games ?? [];
  const [gameKey, setGameKey] = useState("");
  const [manual, setManual] = useState({ home: "", away: "", mlHome: "", mlAway: "", spreadHome: "", total: "" });
  const [kind, setKind] = useState<LegKind>("ml");
  const [side, setSide] = useState<Side>("home");
  const [line, setLine] = useState("");
  const [priceText, setPriceText] = useState("");
  const [priceFormat, setPriceFormat] = useState<Fmt>("auto");
  const [propMode, setPropMode] = useState<"kalshi" | "book">("kalshi");
  const [propLabel, setPropLabel] = useState("");
  const [propYes, setPropYes] = useState("");
  const [propOver, setPropOver] = useState("");
  const [propUnder, setPropUnder] = useState("");
  const [propTicker, setPropTicker] = useState("");
  const pq = useProps(sport, kind === "prop");

  useEffect(() => { setGameKey(""); setKind("ml"); setSide("home"); setLine(""); }, [sport]);
  const game = games.find(g => g.key === gameKey) ?? null;
  const isManual = gameKey === "manual";
  const num = (s: string) => (s.trim() === "" || !Number.isFinite(Number(s)) ? null : Number(s));
  const market: Market = game ? game.market : {
    mlHome: num(manual.mlHome), mlAway: num(manual.mlAway), spreadHome: num(manual.spreadHome), total: num(manual.total),
    spreadHomeOdds: -110, spreadAwayOdds: -110, overOdds: -110, underOdds: -110,
  };
  const home = game?.home ?? manual.home.trim().toUpperCase(), away = game?.away ?? manual.away.trim().toUpperCase();
  useEffect(() => {
    if (kind === "ml" || kind === "prop") { setLine(""); return; }
    const d = defaultLine(kind, side, sport, market);
    setLine(d == null ? "" : String(d));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, side, gameKey]);
  useEffect(() => { setSide(kind === "total" ? "over" : kind === "prop" ? "yes" : "home"); }, [kind]);

  const gameProps: any[] = useMemo(() => {
    const all: any[] = pq.data?.props ?? [];
    if (!game) return all.slice(0, 300);
    const skip = new Set(["new", "los", "san", "city", "the", "st.", "bay"]);
    const wordsOf = (n: string) => String(n ?? "").toLowerCase().split(/\s+/).filter(w => w.length > 2 && !skip.has(w));
    const h = [...wordsOf(game.homeName), game.home.toLowerCase()], a = [...wordsOf(game.awayName), game.away.toLowerCase()];
    const esc = (w: string) => w.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&");
    const has = (t: string, ws: string[]) => ws.some(w => new RegExp("\\b" + esc(w) + "\\b").test(t));
    const hit = all.filter(p => { const t = `${String(p.eventTitle).toLowerCase()} ${String(p.event).toLowerCase()}`; return has(t, h) && has(t, a); });
    return (hit.length ? hit : all).slice(0, 300);
  }, [pq.data, game]);

  let propChance: number | null = null;
  if (kind === "prop") {
    if (propMode === "kalshi") {
      const r = parsePrice(propYes, "contract");
      propChance = r.ok ? r.prob : null;
    } else {
      const o = parsePrice(propOver, "american"), u = parsePrice(propUnder, "american");
      propChance = o.ok && u.ok ? noVig(o.american, u.american) : null;
    }
    if (propChance != null && side === "no") propChance = 1 - propChance;
  }
  const lineNum = num(line);
  const ready = count < MAX_LEGS && !!home && !!away && (kind === "ml" || kind === "prop" || lineNum != null) && (kind !== "prop" || (propChance != null && propLabel.trim() !== ""));
  const sideOpts: { v: Side; label: string }[] = kind === "total" ? [{ v: "over", label: "Over" }, { v: "under", label: "Under" }]
    : kind === "prop" ? [{ v: "yes", label: "Yes" }, { v: "no", label: "No" }]
      : [{ v: "away", label: away || "Away" }, { v: "home", label: home || "Home" }];

  const add = () => {
    if (!ready) return;
    const key = game ? game.key : `manual-${sport}-${away}-${home}`;
    onAdd({
      sport, gameKey: key, gameLabel: `${away} at ${home}`, home, away, kind, side, line: kind === "ml" || kind === "prop" ? null : lineNum, market,
      propChance: kind === "prop" ? propChance : null, propLabel: kind === "prop" ? `${propLabel.trim()}${side === "no" ? " (No)" : ""}` : undefined,
      priceText, priceFormat,
    });
    setPriceText(""); setPropLabel(""); setPropYes(""); setPropOver(""); setPropUnder(""); setPropTicker("");
  };

  return (
    <div className="space-y-2" data-testid="pc-leg-adder">
      <div className="flex flex-wrap gap-2 items-center">
        <select className={inputCls} value={gameKey} onChange={e => setGameKey(e.target.value)} data-testid="pc-game">
          <option value="">{tq.isLoading ? "Loading games..." : games.length ? "Pick a game" : `No ${SPORT_LABEL[sport]} games found today`}</option>
          {games.map(g => (
            <option key={g.key} value={g.key}>{g.away} at {g.home} · {new Date(g.start).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })}</option>
          ))}
          <option value="manual">Type a game by hand</option>
        </select>
        <Pills value={kind} onChange={setKind} testId="pc-kind" options={[
          { v: "ml", label: "Moneyline" }, { v: "spread", label: spreadLabel(sport) }, { v: "total", label: "Total" }, { v: "prop", label: "Player prop" },
        ]} />
      </div>
      {isManual && (
        <div className="flex flex-wrap gap-2" data-testid="pc-manual">
          <input className={`${inputCls} w-20`} placeholder="Away" value={manual.away} onChange={e => setManual({ ...manual, away: e.target.value })} />
          <input className={`${inputCls} w-20`} placeholder="Home" value={manual.home} onChange={e => setManual({ ...manual, home: e.target.value })} />
          <input className={`${inputCls} w-24`} placeholder="Away ML" value={manual.mlAway} onChange={e => setManual({ ...manual, mlAway: e.target.value })} />
          <input className={`${inputCls} w-24`} placeholder="Home ML" value={manual.mlHome} onChange={e => setManual({ ...manual, mlHome: e.target.value })} />
          <input className={`${inputCls} w-28`} placeholder="Home spread" value={manual.spreadHome} onChange={e => setManual({ ...manual, spreadHome: e.target.value })} />
          <input className={`${inputCls} w-20`} placeholder="Total" value={manual.total} onChange={e => setManual({ ...manual, total: e.target.value })} />
          <p className="w-full text-[11px] text-muted-foreground">Use the closing or current main line from your sportsbook. The model needs both moneylines, the home spread and the total for the leg types you add.</p>
        </div>
      )}
      {game && <p className="text-[11px] text-muted-foreground">Market ({game.book}): {game.away} {fmtAmerican(game.market.mlAway)} / {game.home} {fmtAmerican(game.market.mlHome)} · {game.home} {sLine(game.market.spreadHome)} · total {game.market.total ?? "-"}</p>}
      {kind === "prop" && (
        <div className="space-y-2 rounded-lg border border-border p-2" data-testid="pc-prop">
          <Pills value={propMode} onChange={setPropMode} options={[{ v: "kalshi", label: "Kalshi price" }, { v: "book", label: "Both sides at a book" }]} />
          {propMode === "kalshi" && (
            <select className={`${inputCls} w-full`} value={propTicker} onChange={e => {
              const p = gameProps.find(x => x.ticker === e.target.value);
              setPropTicker(e.target.value);
              if (p) { setPropLabel(p.label); setPropYes(String(p.mid)); }
            }} data-testid="pc-kalshi-prop">
              <option value="">{pq.isLoading ? "Loading Kalshi props..." : gameProps.length ? "Pick an open Kalshi prop (fills the midpoint)" : "No open Kalshi props found, type one below"}</option>
              {gameProps.map(p => <option key={p.ticker} value={p.ticker}>{p.label} · {p.yesBid ?? "-"} / {p.yesAsk ?? "-"}</option>)}
            </select>
          )}
          <div className="flex flex-wrap gap-2">
            <input className={`${inputCls} flex-1 min-w-[160px]`} placeholder="Prop, for example Jalen Brunson 25+ points" value={propLabel} onChange={e => setPropLabel(e.target.value)} />
            {propMode === "kalshi"
              ? <input className={`${inputCls} w-28`} placeholder="Yes price 0.45" value={propYes} onChange={e => setPropYes(e.target.value)} />
              : <>
                <input className={`${inputCls} w-24`} placeholder="Over -120" value={propOver} onChange={e => setPropOver(e.target.value)} />
                <input className={`${inputCls} w-24`} placeholder="Under +100" value={propUnder} onChange={e => setPropUnder(e.target.value)} />
              </>}
          </div>
          <p className="text-[11px] text-muted-foreground">Market chance {pct1(propChance)}. Props are a market check only: the chance comes from the market itself, so a prop leg can never say BET.</p>
        </div>
      )}
      <div className="flex flex-wrap gap-2 items-center">
        <Pills value={side} onChange={setSide} options={sideOpts} testId="pc-side" />
        {(kind === "spread" || kind === "total") && (
          <input className={`${inputCls} w-20`} value={line} onChange={e => setLine(e.target.value)} placeholder="Line" data-testid="pc-line" aria-label="Line" />
        )}
        <input className={`${inputCls} w-32`} value={priceText} onChange={e => setPriceText(e.target.value)} placeholder="Leg price (optional)" data-testid="pc-leg-price" />
        <select className={inputCls} value={priceFormat} onChange={e => setPriceFormat(e.target.value as Fmt)} aria-label="Leg price format">
          <option value="auto">Auto</option><option value="american">American</option><option value="decimal">Decimal</option><option value="contract">Contract</option>
        </select>
        <button type="button" disabled={!ready} onClick={add} data-testid="pc-add"
          className="h-8 px-3 rounded-md text-xs font-bold bg-primary text-primary-foreground disabled:opacity-40">Add leg</button>
        {count >= MAX_LEGS && <span className="text-[11px] text-amber-700">{MAX_LEGS} legs is the most this check allows.</span>}
      </div>
    </div>
  );
}

function legText(l: DraftLeg): string {
  if (l.kind === "prop") return l.propLabel ?? "Player prop";
  if (l.kind === "ml") return `${l.side === "home" ? l.home : l.away} moneyline`;
  if (l.kind === "spread") return `${l.side === "home" ? l.home : l.away} ${sLine(l.line)}`;
  return `${l.side === "over" ? "Over" : "Under"} ${l.line}`;
}

function Builder({ status }: { status: any }) {
  const [sportPick, setSportPick] = useState<SportPick>("nba");
  const [mixedSport, setMixedSport] = useState<Sport>("nba");
  const [legs, setLegs] = useState<DraftLeg[]>([]);
  const [nextId, setNextId] = useState(1);
  const [priceText, setPriceText] = useState("");
  const [priceFormat, setPriceFormat] = useState<Fmt>("auto");
  const [venue, setVenue] = useState<Venue>("kalshi");
  const [maker, setMaker] = useState(false);
  const [contracts, setContracts] = useState("100");
  const [pmUsRate, setPmUsRate] = useState(String(POLYMARKET_US_DEFAULT));
  const sport: Sport = sportPick === "mixed" ? mixedSport : sportPick;

  useEffect(() => { if (sportPick !== "mixed") setLegs(ls => ls.filter(l => l.sport === sportPick)); }, [sportPick]);

  const body = useMemo(() => ({
    legs: legs.map(l => ({
      sport: l.sport, gameKey: l.gameKey, kind: l.kind, side: l.side, line: l.line, market: l.market, propChance: l.propChance,
      propLabel: l.propLabel, priceText: l.priceText, priceFormat: l.priceFormat, label: `${legText(l)} (${l.gameLabel})`,
    })),
    priceText, priceFormat,
    setup: { venue, maker, contracts: Number(contracts) || 100, polymarketUsRate: Number(pmUsRate) },
  }), [legs, priceText, priceFormat, venue, maker, contracts, pmUsRate]);
  const ev = useQuery<any>({
    queryKey: ["/api/data-breakdown/parlay-check/evaluate", JSON.stringify(body)],
    queryFn: () => apiRequest("POST", "/api/data-breakdown/parlay-check/evaluate", body).then(r => r.json()),
    enabled: legs.length > 0, staleTime: 60 * 1000,
  });
  const r = ev.data;
  const pp = priceText.trim() ? parsePrice(priceText, priceFormat) : null;
  const isProp = (l: DraftLeg) => l.kind === "prop";
  const statusOf = (l: DraftLeg) => (isProp(l) ? "market" : status?.[l.sport]?.[l.kind] ?? "off");

  return (
    <div className="bg-card border border-border rounded-xl overflow-hidden" data-testid="pc-builder">
      <div className="p-3 border-b border-border space-y-2">
        <h3 className="text-sm font-bold text-foreground">Check a parlay</h3>
        <p className="text-[11px] text-muted-foreground">Add 1 to {MAX_LEGS} legs, type the price you were offered, and see the chance it wins, the break-even price after fees, and BET, CLOSE or PASS.</p>
        <div className="flex flex-wrap gap-2 items-center">
          <Pills value={sportPick} onChange={setSportPick} testId="pc-sport" options={[...SPORTS.map(s => ({ v: s as SportPick, label: SPORT_LABEL[s] })), { v: "mixed", label: "Mixed" }]} />
          {sportPick === "mixed" && <Pills value={mixedSport} onChange={setMixedSport} options={SPORTS.map(s => ({ v: s, label: `Add ${SPORT_LABEL[s]}` }))} />}
        </div>
      </div>
      <div className="p-3 space-y-3">
        <LegAdder sport={sport} count={legs.length} onAdd={l => { setLegs(ls => [...ls, { ...l, id: nextId }]); setNextId(n => n + 1); }} />
        {legs.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs" data-testid="pc-legs">
              <thead className="bg-accent/40 text-foreground/70"><tr>
                <th className="px-2 py-1.5 text-left">Leg</th><th className="px-2 py-1.5 text-left">Game</th>
                <th className="px-2 py-1.5 text-right">Chance</th><th className="px-2 py-1.5 text-right">Fair price</th>
                <th className="px-2 py-1.5 text-left">Label</th><th className="px-2 py-1.5"></th>
              </tr></thead>
              <tbody>
                {legs.map((l, i) => {
                  const lr = r?.legs?.[i];
                  const sg = (r?.sameGame ?? []).find((g: any) => g.legs.includes(i));
                  const labels = [STATUS_TEXT[statusOf(l)]];
                  if (lr?.thin && !isProp(l)) labels.push("thin data");
                  if (sg && !sg.measured) labels.push("same-game correlation not measured");
                  else if (sg) labels.push(`same game (${sg.games} similar games${sg.thin ? ", thin data" : ""})`);
                  return (
                    <tr key={l.id} className="border-t border-border align-top">
                      <td className="px-2 py-1.5 font-semibold">{SPORT_LABEL[l.sport]} · {legText(l)}{l.priceText ? <span className="text-muted-foreground font-normal"> @ {l.priceText}</span> : null}</td>
                      <td className="px-2 py-1.5">{l.gameLabel}</td>
                      <td className="px-2 py-1.5 text-right font-mono">{pct1(lr?.estimate?.chance)}</td>
                      <td className="px-2 py-1.5 text-right font-mono">{fmtAmerican(lr?.fair?.american)}</td>
                      <td className={`px-2 py-1.5 ${STATUS_TONE[statusOf(l)]}`}>
                        {labels.join(" · ")}
                        {lr?.error && <div className="text-red-700">{lr.error}</div>}
                        {lr?.single && <div className="text-foreground/80">On its own: {lr.single.verdict}, break-even {pct1(lr.single.breakEven)}</div>}
                      </td>
                      <td className="px-2 py-1.5 text-right"><button type="button" className="text-muted-foreground hover:text-red-700 font-bold" onClick={() => setLegs(ls => ls.filter(x => x.id !== l.id))} aria-label="Remove leg">Remove</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap gap-2 items-center border-t border-border pt-3" data-testid="pc-price">
          <input className={`${inputCls} w-36`} value={priceText} onChange={e => setPriceText(e.target.value)} placeholder="Ticket price, e.g. +450" data-testid="pc-ticket-price" />
          <select className={inputCls} value={priceFormat} onChange={e => setPriceFormat(e.target.value as Fmt)} aria-label="Ticket price format" data-testid="pc-format">
            <option value="auto">Auto format</option><option value="american">American (+450)</option><option value="decimal">Decimal (5.50)</option><option value="contract">Contract (0.18 or 18c)</option>
          </select>
          <select className={inputCls} value={venue} onChange={e => setVenue(e.target.value as Venue)} aria-label="Where you bet" data-testid="pc-venue">
            {(["kalshi", "sportsbook", "polymarket", "polymarket_us"] as Venue[]).map(v => <option key={v} value={v}>{VENUE_LABEL[v]}{v === "kalshi" ? (maker ? " (maker)" : " (taker)") : ""}</option>)}
          </select>
          {venue !== "sportsbook" && (
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={maker} onChange={e => setMaker(e.target.checked)} data-testid="pc-maker" /> Resting order (maker)</label>
          )}
          {venue !== "sportsbook" && (
            <label className="flex items-center gap-1 text-xs">Contracts <input className={`${inputCls} w-20`} value={contracts} onChange={e => setContracts(e.target.value)} /></label>
          )}
          {venue === "polymarket_us" && (
            <label className="flex items-center gap-1 text-xs">Fee rate <input className={`${inputCls} w-16`} value={pmUsRate} onChange={e => setPmUsRate(e.target.value)} /></label>
          )}
        </div>
        {pp && !pp.ok && <p className="text-xs text-amber-700" data-testid="pc-price-error">{pp.error}</p>}
        {legs.length === 0 && <p className="text-xs text-muted-foreground">Add a leg to start.</p>}
        {ev.isFetching && legs.length > 0 && !r && <p className="text-xs text-muted-foreground">Checking...</p>}
        {r && <Result r={r} />}
      </div>
    </div>
  );
}

function Result({ r }: { r: any }) {
  if (!r.ok) return (
    <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-700 space-y-1" data-testid="pc-errors">
      {(r.errors ?? []).map((e: string, i: number) => <p key={i}>{e}</p>)}
    </div>
  );
  const v = r.verdict;
  const be = r.price?.breakEven;
  return (
    <div className="space-y-2" data-testid="pc-result">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="rounded-lg border border-border p-2.5"><p className="text-[11px] text-muted-foreground font-semibold">Chance it wins</p><p className="text-lg font-extrabold" data-testid="pc-chance">{pct1(r.chance)}</p>
          {r.independentChance != null && Math.abs(r.independentChance - r.chance) > 0.0005 && <p className="text-[11px] text-foreground/70">{pct1(r.independentChance)} if the legs were unrelated</p>}</div>
        <div className="rounded-lg border border-border p-2.5"><p className="text-[11px] text-muted-foreground font-semibold">Fair price</p><p className="text-lg font-extrabold">{fmtAmerican(r.fair?.american)}</p>
          <p className="text-[11px] text-foreground/70">{r.fair?.decimal?.toFixed(2) ?? "-"} decimal · {r.fair?.contract?.toFixed(3) ?? "-"} contract</p></div>
        <div className="rounded-lg border border-border p-2.5"><p className="text-[11px] text-muted-foreground font-semibold">Break-even after fees</p>
          {be ? <><p className="text-lg font-extrabold">{pct1(be.breakEven)}</p><p className="text-[11px] text-foreground/70">Fee {be.feeTotal > 0 ? `$${be.feeTotal.toFixed(2)} total` : "none"} · price {fmtAmerican(r.price.american)} / {r.price.decimal.toFixed(2)} / {r.price.contract.toFixed(3)}</p></>
            : <p className="text-xs text-muted-foreground mt-1">Type a ticket price to compare.</p>}</div>
        <div className="rounded-lg border border-border p-2.5"><p className="text-[11px] text-muted-foreground font-semibold">Expected result per $100</p>
          <p className={`text-lg font-extrabold ${v ? (v.expectedPer100 >= 0 ? "text-emerald-700" : "text-red-700") : ""}`}>{v ? fmtMoney(v.expectedPer100) : "-"}</p></div>
      </div>
      {v && (
        <div className={`rounded-lg border p-3 ${TONE[v.verdict as Verdict]}`} data-testid="pc-verdict">
          <p className="text-base font-extrabold">{v.verdict}</p>
          <p className="text-sm text-foreground">{v.sentence}</p>
        </div>
      )}
      {(r.warnings ?? []).map((w: string, i: number) => <p key={i} className="text-xs text-amber-700">{w}</p>)}
      <p className="text-[11px] text-muted-foreground">Information only. This is never a Best Bet. BET needs an expected return above {r.band != null ? `${(r.band * 100).toFixed(0)}%` : "the cushion"}, and only calibrated game lines can reach it. Calibrated means the model matches the closing market. It is not an edge.</p>
    </div>
  );
}

function Backtest({ status }: { status: any }) {
  const [sport, setSport] = useState<Sport>("nba");
  const [kind, setKind] = useState<"ml" | "spread">("ml");
  const [legs, setLegs] = useState("3");
  const q = useQuery<any>({
    queryKey: ["/api/data-breakdown/parlay-check/backtest", sport, kind, legs],
    queryFn: () => apiRequest("GET", `/api/data-breakdown/parlay-check/backtest?sport=${sport}&kind=${kind}&legs=${legs}`).then(r => r.json()),
    staleTime: 30 * 60 * 1000,
  });
  const s = q.data?.summary;
  const series: Series[] = useMemo(() => (q.data?.points?.length ? [{
    label: "Running result", color: "#2563eb",
    points: q.data.points.map((p: any) => ({ x: p.night, y: p.profit, tip: `Night ${p.night} (${p.date}): ${fmtMoney(p.profit)}` })),
  }] : []), [q.data]);
  return (
    <div className="bg-card border border-border rounded-xl p-3 space-y-3" data-testid="pc-backtest">
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-foreground">What $100 a night would have done</h3>
          <p className="text-[11px] text-muted-foreground">The last year. Each night's biggest favorites, one per game, at the real closing prices multiplied together.</p>
        </div>
        <div className="flex gap-1.5 flex-wrap">
          <Pills value={sport} onChange={setSport} options={SPORTS.map(x => ({ v: x, label: SPORT_LABEL[x] }))} testId="pc-bt-sport" />
          <Pills value={kind} onChange={setKind} options={[{ v: "ml", label: "Moneyline" }, { v: "spread", label: spreadLabel(sport) }]} testId="pc-bt-kind" />
          <Pills value={legs} onChange={setLegs} options={["2", "3", "4", "5"].map(n => ({ v: n, label: `${n} legs` }))} testId="pc-bt-legs" />
        </div>
      </div>
      {q.isLoading && <p className="text-xs text-muted-foreground">Loading history...</p>}
      {s && s.nights > 0 && (
        <p className="text-sm font-semibold text-foreground" data-testid="pc-bt-sentence">
          {s.legs} legs a night won {s.hits} of {s.nights} nights ({s.hitPct}%; the prices said about {s.expectedHitPct}%). That {s.profit >= 0 ? "made" : "lost"} {fmtMoney(s.profit).replace(/^[+-]/, "")} on $100 a night ({fmtMoney(s.roiPct)} per $100).
        </p>
      )}
      {s && s.nights === 0 && <p className="text-xs text-muted-foreground">No nights with enough {SPORT_LABEL[sport]} games in the last year.</p>}
      <LineChart series={series} yFmt={v => fmtMoney(v)} refY={0} refLabel="Even" xLabel="Night" testId="pc-bt-chart" />
      <p className="text-[11px] text-muted-foreground">{SPORT_LABEL[sport]} {kind === "ml" ? "moneylines" : spreadLabel(sport).toLowerCase() + "s"}: {STATUS_TEXT[status?.[sport]?.[kind] ?? "off"]}.</p>
    </div>
  );
}

export function ParlayCheckBody({ data }: { data: any }) {
  const status = data?.status ?? {};
  const h = data?.history ?? {};
  return (
    <div className="space-y-4" data-testid="parlay-check-all">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {SPORTS.map(s => (
          <div key={s} className="bg-card border border-border rounded-xl p-3 min-w-0" data-testid={`pc-status-${s}`}>
            <p className="text-[11px] text-muted-foreground font-semibold">{SPORT_LABEL[s]} · {(h[s]?.games ?? 0).toLocaleString("en-US")} games</p>
            {(["ml", "spread", "total"] as const).map(k => (
              <p key={k} className="text-xs"><span className="text-foreground/70">{k === "ml" ? "Moneyline" : k === "spread" ? spreadLabel(s) : "Total"}: </span>
                <span className={`font-bold ${STATUS_TONE[status?.[s]?.[k] ?? "off"]}`}>{STATUS_TEXT[status?.[s]?.[k] ?? "off"]}</span></p>
            ))}
            <p className="text-xs"><span className="text-foreground/70">Props: </span><span className="font-bold text-amber-700">market check only</span></p>
          </div>
        ))}
      </div>
      {data?.syncError && <p className="text-xs text-amber-700">{data.syncError}. The check uses the history already loaded.</p>}
      <Builder status={status} />
      <Backtest status={status} />
      <details className="bg-card border border-border rounded-xl p-3" data-testid="pc-how">
        <summary className="text-sm font-bold text-foreground cursor-pointer">How this is calculated</summary>
        <ol className="list-decimal pl-5 mt-2 space-y-1.5 text-xs text-foreground">
          <li>Moneyline legs use the market's own chance with the sportsbook's cut removed. Spread and total legs use how often real games landed past that line, given the closing spread and total.</li>
          <li>Legs from different games are multiplied. Legs from the same game use how often they won together in similar past games. Same-game legs with a player prop are multiplied as if unrelated and marked "correlation not measured".</li>
          <li>Break-even is the price's chance plus the fee per contract: Kalshi takers pay 7% x price x (1 - price), rounded up to the cent; Polymarket takers pay 5% (Polymarket US is editable); sportsbooks have no fee.</li>
          <li>Expected return = chance / break-even - 1. BET above +5%, PASS below -5%, CLOSE between. The cushion grows by 1 point per leg after 4 and by 2 points for thin data.</li>
          <li>Only calibrated leg types can say BET. Calibrated means the model matched the closing market out of sample. It is not an edge. Everything else, and every player prop, stops at CLOSE.</li>
        </ol>
        <p className="text-[11px] text-muted-foreground mt-2">Information only; never added to Best Bets. History: Action Network public scoreboard archive, ESPN odds and nflverse{data?.statusGeneratedAt ? `. Validation run ${data.statusGeneratedAt}` : ""}.</p>
      </details>
    </div>
  );
}
