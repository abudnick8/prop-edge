import { useMemo, useState } from "react";
import { LineChart, type Series } from "@/components/nfl/NflVisuals";
import { verdictFor, parlayChance, americanFromProb, kalshiCheck, MAX_BUILDER_LEGS, type Verdict } from "@shared/nhl-parlay";

const fmtOdds = (o: number | null | undefined) => (o == null ? "—" : o > 0 ? `+${o}` : String(o));
const fmtMoney = (v: number) => `${v < 0 ? "-" : "+"}$${Math.abs(Math.round(v)).toLocaleString("en-US")}`;
const pct = (v: number | null | undefined) => (v == null ? "—" : `${v}%`);

const TONE: Record<Verdict, { box: string; text: string; label: string }> = {
  BET: { box: "border-emerald-500/40 bg-emerald-500/10", text: "text-emerald-700", label: "BET" },
  CLOSE: { box: "border-amber-500/40 bg-amber-500/10", text: "text-amber-700", label: "CLOSE" },
  PASS: { box: "border-red-500/40 bg-red-500/10", text: "text-red-700", label: "PASS" },
};

const LINE_COLORS: Record<string, string> = { fair: "#64748b", normal: "#2563eb", expensive: "#b91c1c" };

/** Keeps about 40 evenly spaced nights plus the last one so the chart stays readable. */
function thin<T>(pts: T[], max = 40): T[] {
  if (pts.length <= max) return pts;
  const step = Math.ceil(pts.length / max);
  const out = pts.filter((_, i) => i % step === 0);
  if (out[out.length - 1] !== pts[pts.length - 1]) out.push(pts[pts.length - 1]);
  return out;
}

function parseAmerican(s: string): number | null {
  const t = s.trim().replace(/\s+/g, "");
  if (!/^[+-]?\d{3,5}$/.test(t)) return null;
  const n = Number(t);
  return Math.abs(n) >= 100 ? n : null;
}

function Kpi({ label, value, detail, tone = "neutral" }: { label: string; value: string; detail?: string; tone?: "green" | "red" | "amber" | "neutral" }) {
  const border = { green: "border-emerald-500/30", red: "border-red-500/30", amber: "border-amber-500/30", neutral: "border-border" }[tone];
  const text = { green: "text-emerald-700", red: "text-red-700", amber: "text-amber-700", neutral: "text-foreground" }[tone];
  return (
    <div className={`bg-card border ${border} rounded-xl p-3.5 min-w-0`}>
      <p className="text-[11px] text-muted-foreground font-semibold">{label}</p>
      <p className={`text-lg font-extrabold ${text} mt-0.5`}>{value}</p>
      {detail && <p className="text-[11px] text-foreground/70">{detail}</p>}
    </div>
  );
}

function Pills<T extends string>({ value, options, onChange, testId }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; testId?: string }) {
  return (
    <div className="inline-flex rounded-lg border border-border bg-card p-0.5" data-testid={testId}>
      {options.map(o => (
        <button key={o.v} type="button" onClick={() => onChange(o.v)}
          className={`px-2.5 py-1 rounded-md text-xs font-bold ${value === o.v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Builder({ tonight, tonightError }: { tonight: any; tonightError: string | null }) {
  const [picked, setPicked] = useState<number[]>([]);
  const [priceText, setPriceText] = useState("");
  const [fmt, setFmt] = useState<"american" | "kalshi">("american");
  const games: any[] = tonight?.games ?? [];
  const legs = games.filter(g => picked.includes(g.id));
  const chance = legs.length ? parlayChance(legs.map(g => g.plus25Chance)) : null;
  const breakEven = chance != null && chance > 0 && chance < 1 ? americanFromProb(chance) : null;
  const price = fmt === "american" ? parseAmerican(priceText) : null;
  const k = fmt === "kalshi" && priceText && chance != null && chance > 0 && chance < 1 ? kalshiCheck(priceText, chance) : null;
  const bad = !!priceText && (fmt === "american" ? price == null : !!k && !k.ok);
  const v = chance == null || legs.length < 2 ? null
    : fmt === "american" ? (price != null ? verdictFor(price, chance) : null)
    : k && k.ok ? { verdict: k.verdict, sentence: k.sentence, expectedPer100: k.expectedPer100 } : null;
  const toggle = (id: number) => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : p.length >= MAX_BUILDER_LEGS ? p : [...p, id]));
  const dayLabel = tonight?.day ? new Date(`${tonight.day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" }) : "";

  return (
    <div className="bg-card border border-border rounded-xl overflow-hidden" data-testid="parlay-builder">
      <div className="p-3 border-b border-border">
        <h3 className="text-sm font-bold text-foreground">Tonight's parlay builder{dayLabel ? ` · ${dayLabel}` : ""}</h3>
        <p className="text-[11px] text-muted-foreground">Tick 2 to {MAX_BUILDER_LEGS} favorites. Each one wins at +2.5 unless it loses by 3 or more goals. Prices are DraftKings moneylines.</p>
      </div>
      {tonightError && <p className="px-3 py-2 text-xs text-amber-700">{tonightError}. Try Refresh in a few minutes.</p>}
      {!tonightError && games.length === 0 && <p className="px-3 py-3 text-xs text-muted-foreground">No NHL games today.</p>}
      {games.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-accent/40 text-foreground/70"><tr>
              <th className="px-3 py-2 text-left w-8"></th>
              <th className="px-2 py-2 text-left">Favorite</th>
              <th className="px-2 py-2 text-right">Moneyline</th>
              <th className="px-2 py-2 text-right">+2.5 wins</th>
              <th className="px-3 py-2 text-right hidden sm:table-cell">Leg break-even</th>
            </tr></thead>
            <tbody>
              {games.map(g => {
                const can = !!g.fav && !g.started;
                const on = picked.includes(g.id);
                return (
                  <tr key={g.id} className={`border-t border-border ${on ? "bg-primary/5" : ""} ${can ? "" : "opacity-60"}`}>
                    <td className="px-3 py-1.5">
                      <input type="checkbox" checked={on} disabled={!can || (!on && picked.length >= MAX_BUILDER_LEGS)} onChange={() => toggle(g.id)}
                        aria-label={`Add ${g.favName ?? "game"} +2.5`} data-testid={`parlay-leg-${g.id}`} />
                    </td>
                    <td className="px-2 py-1.5">
                      <span className="block font-semibold text-foreground whitespace-normal">{g.favName ? `${g.favName} +2.5` : "No line yet"}</span>
                      <span className="block text-[11px] text-foreground/60">{g.away} at {g.home}{g.started ? " · started" : ""}</span>
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono">{fmtOdds(g.favMl)}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{g.plus25Chance == null ? "—" : `${(g.plus25Chance * 100).toFixed(1)}%`}</td>
                    <td className="px-3 py-1.5 text-right font-mono hidden sm:table-cell">{fmtOdds(g.plus25BreakEven)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="p-3 border-t border-border grid gap-3 sm:grid-cols-[1fr_1fr_1.4fr] items-start">
        <div>
          <p className="text-[11px] text-muted-foreground font-semibold">Parlay chance ({legs.length} {legs.length === 1 ? "leg" : "legs"})</p>
          <p className="text-lg font-extrabold text-foreground" data-testid="parlay-chance">{chance == null || legs.length < 2 ? "—" : `${(chance * 100).toFixed(1)}%`}</p>
          <p className="text-[11px] text-foreground/70">Each leg's chance multiplied together.</p>
        </div>
        <div>
          <p className="text-[11px] text-muted-foreground font-semibold">Break-even price</p>
          <p className="text-lg font-extrabold text-foreground" data-testid="parlay-break-even">{legs.length < 2 ? "—" : fmt === "kalshi" && chance != null ? `${(chance * 100).toFixed(1)}¢` : fmtOdds(breakEven)}</p>
          {fmt === "kalshi" && legs.length >= 2 && <p className="text-[11px] text-foreground/70">Fair contract price before the Kalshi fee.</p>}
          <div className="mt-1.5"><Pills value={fmt} onChange={x => { setFmt(x); setPriceText(""); }} testId="parlay-price-format"
            options={[{ v: "american", label: "Sportsbook odds" }, { v: "kalshi", label: "Kalshi cents" }]} /></div>
          <label className="block text-[11px] text-muted-foreground font-semibold mt-1" htmlFor="parlay-price">{fmt === "kalshi" ? "Kalshi price in cents" : "Your sportsbook's parlay price"}</label>
          <input id="parlay-price" inputMode="decimal" placeholder={fmt === "kalshi" ? "e.g. 45" : "e.g. -250"} value={priceText} onChange={e => setPriceText(e.target.value)}
            className="mt-0.5 w-28 px-2 py-1 rounded-lg bg-background border border-border text-foreground font-mono text-sm" data-testid="parlay-price-input" />
          {bad && <p className="text-[11px] text-red-700 mt-0.5">{fmt === "kalshi" ? "Enter a price in cents like 45, 45c or 0.45." : "Enter a price like -250 or +120."}</p>}
          {fmt === "kalshi" && <p className="text-[11px] text-foreground/70 mt-0.5">Includes Kalshi's taker fee for a 100-contract order.</p>}
        </div>
        <div>
          {legs.length < 2 ? (
            <p className="text-xs text-muted-foreground">Pick at least 2 favorites to see a verdict.</p>
          ) : !v ? (
            <p className="text-xs text-muted-foreground">{fmt === "kalshi" ? "Type the Kalshi price in cents for this parlay to get BET, CLOSE or PASS." : "Type the price your sportsbook shows for this parlay to get BET, CLOSE or PASS."}</p>
          ) : (
            <div className={`border rounded-xl p-3 ${TONE[v.verdict].box}`} data-testid="parlay-verdict">
              <p className={`text-xl font-black ${TONE[v.verdict].text}`}>{TONE[v.verdict].label}</p>
              <p className="text-xs text-foreground mt-0.5">{v.sentence}</p>
              <p className="text-[11px] text-foreground/70 mt-1">Average result per $100 bet: {fmtMoney(v.expectedPer100)}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function History({ data }: { data: any }) {
  const [win, setWin] = useState<"1y" | "2y">("1y");
  const [legs, setLegs] = useState<"2" | "3" | "4">("3");
  const sim = data?.sims?.[win]?.[legs];
  const margins: any[] = data?.margins ?? [];
  const series: Series[] = useMemo(() => (sim ? margins.map(m => ({
    label: m.label, color: LINE_COLORS[m.key], dashed: m.key === "fair",
    points: thin(sim.points).map((p: any) => ({ x: p.night, y: p[m.key], tip: `Night ${p.night} (${p.date}): ${fmtMoney(p[m.key])}` })),
  })) : []), [sim, margins]);
  if (!sim) return null;
  const s = sim.summary;
  const normal = s.byPricing.normal, fair = s.byPricing.fair;
  const sentence = `${s.legs} legs a night won ${s.wins} of ${s.nights} nights (${s.hitPct}%). At normal sportsbook prices that ${normal.profit >= 0 ? "made" : "lost"} ${fmtMoney(normal.profit).replace(/^[+-]/, "")} on $100 a night${fair.profit < 0 ? ", and it lost money even at fair prices" : ""}.`;
  return (
    <div className="bg-card border border-border rounded-xl p-3 space-y-3" data-testid="parlay-history">
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-foreground">What $100 a night would have done</h3>
          <p className="text-[11px] text-muted-foreground">Each night's biggest favorites at +2.5. Wins and losses are real games. Prices are estimates, because no free source keeps old +2.5 prices.</p>
        </div>
        <div className="flex gap-1.5 flex-wrap">
          <Pills value={win} onChange={setWin} options={[{ v: "1y", label: "1 year" }, { v: "2y", label: "2 years" }]} testId="parlay-window" />
          <Pills value={legs} onChange={setLegs} options={[{ v: "2", label: "2 legs" }, { v: "3", label: "3 legs" }, { v: "4", label: "4 legs" }]} testId="parlay-legs" />
        </div>
      </div>
      <p className="text-sm font-semibold text-foreground" data-testid="parlay-history-sentence">{sentence}</p>
      <LineChart series={series} yFmt={v => fmtMoney(v)} refY={0} refLabel="Even" xLabel="Night" testId="parlay-history-chart" />
      <div className="overflow-x-auto">
        <table className="w-full text-xs whitespace-nowrap">
          <thead className="bg-accent/40 text-foreground/70"><tr>
            <th className="px-3 py-2 text-left">Price type</th>
            <th className="px-2 py-2 text-right">Average parlay price</th>
            <th className="px-2 py-2 text-right">Total result</th>
            <th className="px-3 py-2 text-right">Per $100 bet</th>
          </tr></thead>
          <tbody>
            {margins.map(m => {
              const r = s.byPricing[m.key];
              return (
                <tr key={m.key} className="border-t border-border">
                  <td className="px-3 py-1.5 font-semibold">{m.label}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{fmtOdds(r.avgPrice)}</td>
                  <td className={`px-2 py-1.5 text-right font-mono font-bold ${r.profit >= 0 ? "text-emerald-700" : "text-red-700"}`}>{fmtMoney(r.profit)}</td>
                  <td className="px-3 py-1.5 text-right font-mono">{fmtMoney(r.roiPct)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function NhlParlayCheckBody({ data }: { data: any }) {
  const h = data?.history ?? {};
  const avg = (n: number) => (data?.avgParlay ?? []).find((x: any) => x.legs === n);
  const bands: any[] = data?.bands ?? [];
  const best = bands[bands.length - 1];
  return (
    <div className="space-y-4" data-testid="nhl-parlay-check">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Kpi tone="green" label="One favorite +2.5 wins" value={pct(h.legWinPct)} detail={`Lost by 3+ in ${h.lostBy3Plus ?? "—"} of ${(h.favoriteGames ?? 0).toLocaleString("en-US")} games`} />
        <Kpi tone="amber" label="3-leg parlay wins" value={pct(avg(3)?.winPct)} detail={`Break-even ${fmtOdds(avg(3)?.breakEven)}`} />
        <Kpi tone="red" label="4-leg parlay wins" value={pct(avg(4)?.winPct)} detail={`Break-even ${fmtOdds(avg(4)?.breakEven)}`} />
        <Kpi label={`Safest legs (${best?.band ?? "—"})`} value={pct(best?.plus25WinPct)} detail={`${best?.games ?? 0} games`} />
      </div>

      <Builder tonight={data?.tonight} tonightError={data?.tonightError ?? null} />

      <History data={data} />

      <div className="bg-card border border-border rounded-xl overflow-hidden" data-testid="parlay-bands">
        <div className="p-3 border-b border-border">
          <h3 className="text-sm font-bold text-foreground">How often favorites lost by 3 or more, by price</h3>
          <p className="text-[11px] text-muted-foreground">Bigger favorites are safer legs. {h.from && h.through ? `${h.from} to ${h.through}, regular season and playoffs.` : ""}</p>
        </div>
        <table className="w-full text-xs">
          <thead className="bg-accent/40 text-foreground/70"><tr>
            <th className="px-3 py-2 text-left">Favorite's moneyline</th>
            <th className="px-2 py-2 text-right">Games</th>
            <th className="px-2 py-2 text-right">Lost by 3+</th>
            <th className="px-3 py-2 text-right">+2.5 wins</th>
          </tr></thead>
          <tbody>
            {bands.map(b => (
              <tr key={b.band} className="border-t border-border">
                <td className="px-3 py-1.5 font-semibold">{b.band}</td>
                <td className="px-2 py-1.5 text-right font-mono">{b.games.toLocaleString("en-US")}</td>
                <td className="px-2 py-1.5 text-right font-mono">{b.lostBy3Plus} ({pct(b.lostBy3PlusPct)})</td>
                <td className="px-3 py-1.5 text-right font-mono font-bold">{pct(b.plus25WinPct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <details className="bg-card border border-border rounded-xl p-3" data-testid="parlay-how">
        <summary className="text-sm font-bold text-foreground cursor-pointer">How this is calculated</summary>
        <ol className="list-decimal pl-5 mt-2 space-y-1.5 text-xs text-foreground">
          <li>One leg wins unless the favorite loses by 3 or more goals. The favorite is the team with the more negative closing moneyline.</li>
          <li>Each leg's chance comes from past favorites at a similar moneyline. The parlay chance is leg 1 chance x leg 2 chance x leg 3 chance.</li>
          <li>The break-even price comes from the parlay chance. A 63% chance needs to pay -170 or better: 63 wins x $59 is about the same as 37 losses x $100.</li>
          <li>If your sportsbook's price is worse than break-even, the bet loses money over time even though it wins most nights. CLOSE means within {data?.closeCents ?? 10} cents of break-even.</li>
        </ol>
        <p className="text-[11px] text-muted-foreground mt-2">
          Information only. This is not a Best Bet and is never added to Best Bets. History has {(h.games ?? 0).toLocaleString("en-US")} games; {h.pickem ?? 0} pick'em games with equal prices are left out. Overtime and shootout losses always count as 1-goal losses.
        </p>
      </details>
    </div>
  );
}
