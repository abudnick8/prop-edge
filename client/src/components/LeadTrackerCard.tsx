import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

/**
 * Owner-only tracker for the tracked leads (Lead Tracking Plan step T6; NHL plan step N4).
 * Everything here is "Tracking – not verified"; it is not a Best Bet.
 */

interface TodayRow {
  id: string; snapshot: string; decision: "BET" | "PASS" | "NO_BET"; awayTeam: string; homeTeam: string;
  startAt: string; savedAt: string; wording: string; hold: string | null; grade: { outcome: string; units: number } | null;
}
interface RecordBox { w: number; l: number; p: number; v: number; decided: number; units: number; roi: number | null; winPct: number | null; pending?: number; basis: string }
interface LeadSummary {
  lead: string; label: string; sport: string; name: string; today: TodayRow[];
  record: RecordBox; secondaryRecord: RecordBox | null;
  clv: { average: number | null; averagePp: number | null; bets: number; unit: string; benchmark: string | null;
    last10?: { window: number; bets: number; average: number | null; averagePp: number | null; beatClose: number } };
  checkpoint: { decided: number; at: number; remaining: number | null; clvWindow: number };
  stop: { pause: boolean; reasons: string[]; checks: Array<{ at: string; decided: number; roi: number }> };
  backtest: { title: string; rows: Array<{ period: string; line: string; record: string; winRate: string; roi: string }>; cautions: readonly string[] };
  cautions: string[];
}
interface Summary { label: string; today: string; mlbEnabled?: boolean; nflEnabled?: boolean; nhlEnabled?: boolean; leads: LeadSummary[]; error?: string }

const MINUS = "\u2212";
const pct = (n: number | null) => (n == null ? "—" : `${n >= 0 ? "+" : MINUS}${Math.abs(n * 100).toFixed(1)}%`);
const units = (n: number) => `${n >= 0 ? "+" : MINUS}${Math.abs(n).toFixed(2)}`;
const time = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " CT";

const decisionStyle: Record<string, string> = {
  BET: "bg-emerald-600/10 text-emerald-700 dark:text-emerald-400 border-emerald-600/30",
  PASS: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30",
  NO_BET: "bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/30",
};

function RecordLine({ r, clv }: { r: RecordBox; clv?: LeadSummary["clv"] }) {
  return (
    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center" data-testid="lead-record">
      <Stat label="W-L-P" value={`${r.w}-${r.l}-${r.p}`} />
      <Stat label="Units" value={units(r.units)} />
      <Stat label="Return" value={pct(r.roi)} />
      <Stat label="Win rate" value={r.winPct == null ? "—" : `${(r.winPct * 100).toFixed(1)}%`} />
      {clv ? <Stat label="Avg CLV" value={clv.average == null ? "—" : `${clv.average >= 0 ? "+" : MINUS}${Math.abs(clv.average).toFixed(2)} ${clv.unit === "runs" ? "runs" : "pts"}`} /> : <Stat label="Voids" value={String(r.v)} />}
      <Stat label="Pending" value={r.pending == null ? "—" : String(r.pending)} />
    </div>
  );
}

const clvText = (v: number | null, unit: string) => (v == null ? "—" : `${v >= 0 ? "+" : MINUS}${Math.abs(v).toFixed(2)} ${unit === "runs" ? "runs" : "pts"}`);

function RollingClv({ clv }: { clv: LeadSummary["clv"] }) {
  const r = clv.last10;
  if (!r) return null;
  return (
    <div className="space-y-1" data-testid="lead-clv-last10">
      <div className="text-xs font-semibold text-muted-foreground pt-1">Last {r.window} CLV · Tracking – not verified</div>
      {r.bets === 0 ? (
        <p className="text-[11px] text-muted-foreground">No bets with a close yet.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
            <Stat label={`Last ${r.window} avg`} value={clvText(r.average, clv.unit)} />
            {r.averagePp != null && <Stat label="Price pts" value={`${r.averagePp >= 0 ? "+" : MINUS}${Math.abs(r.averagePp).toFixed(2)}`} />}
            <Stat label="Beat the close" value={`${r.beatClose} of ${r.bets}`} />
            <Stat label="All bets avg" value={clvText(clv.average, clv.unit)} />
          </div>
          {r.bets < r.window && <p className="text-[11px] text-muted-foreground">{r.bets} of {r.window} so far; small sample.</p>}
        </>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border px-2 py-1.5 min-w-0">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground truncate">{label}</div>
      <div className="text-sm font-semibold tabular-nums text-foreground">{value}</div>
    </div>
  );
}

function LeadBlock({ s }: { s: LeadSummary }) {
  const [showBacktest, setShowBacktest] = useState(false);
  return (
    <section className="rounded-xl border border-border p-3 sm:p-4 space-y-3 min-w-0 overflow-hidden" data-testid={`lead-${s.sport}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-bold text-foreground">{s.name}</h3>
        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400" data-testid="lead-label">
          {s.label}
        </span>
        {s.stop.pause && (
          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full border border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-400">
            Paused for review
          </span>
        )}
      </div>

      <div>
        <div className="text-xs font-semibold text-muted-foreground mb-1.5">Today</div>
        {s.today.length === 0 ? (
          <p className="text-xs text-muted-foreground">No qualifying games saved today.</p>
        ) : (
          <ul className="space-y-1.5">
            {s.today.map(r => (
              <li key={r.id} className="rounded-lg border border-border px-2.5 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${decisionStyle[r.decision]}`}>{r.decision.replace("_", " ")}</span>
                  <span className="font-semibold text-foreground">{r.awayTeam} at {r.homeTeam}</span>
                  <span className="text-muted-foreground">Starts {time(r.startAt)} · saved {time(r.savedAt)}</span>
                </div>
                <div className="mt-1 text-foreground break-words">{r.wording}</div>
                {r.hold && <div className="mt-0.5 text-muted-foreground">{r.hold}</div>}
                {r.grade && <div className="mt-0.5 font-semibold">Result: {r.grade.outcome} ({units(r.grade.units)} u)</div>}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="text-xs font-semibold text-muted-foreground">Tracked record · {s.record.basis}</div>
        <RecordLine r={s.record} clv={s.clv} />
        <RollingClv clv={s.clv} />
        {s.secondaryRecord && (
          <>
            <div className="text-xs font-semibold text-muted-foreground pt-1">Second record · {s.secondaryRecord.basis}</div>
            <RecordLine r={s.secondaryRecord} />
          </>
        )}
        <p className="text-[11px] text-muted-foreground">
          {s.checkpoint.remaining == null
            ? `Return checkpoint at ${s.checkpoint.at} decided bets reached.`
            : `${s.checkpoint.remaining} decided bets to the return checkpoint (${s.checkpoint.decided} of ${s.checkpoint.at}).`}
          {" "}Closing-line check over the last {s.checkpoint.clvWindow} bets ({s.clv.bets} so far).
          {s.clv.benchmark ? ` ${s.clv.benchmark}` : ""}
        </p>
        <p className="text-[11px]" data-testid="lead-stop">
          Stop rule: {s.stop.pause ? `pause and review: ${s.stop.reasons.join("; ")}.` : "no pause triggered."}
        </p>
      </div>

      <div className="rounded-lg border border-dashed border-border bg-muted/30 p-2.5" data-testid="lead-backtest">
        <button type="button" className="w-full flex items-center justify-between text-xs font-semibold text-foreground"
          onClick={() => setShowBacktest(v => !v)} aria-expanded={showBacktest}>
          <span>{s.backtest.title}</span>
          <span className="text-muted-foreground">{showBacktest ? "Hide" : "Show"}</span>
        </button>
        {showBacktest && (
          <div className="mt-2 space-y-2">
            <ul className="sm:hidden space-y-1.5">
              {s.backtest.rows.map(r => (
                <li key={r.period + r.line} className="rounded-md border border-border px-2 py-1.5 text-[11px]">
                  <div className="font-semibold text-foreground">{r.period}</div>
                  <div className="text-muted-foreground">{r.line}</div>
                  <div className="tabular-nums">{r.record} · {r.winRate} · {r.roi}</div>
                </li>
              ))}
            </ul>
            <div className="hidden sm:block">
              <table className="w-full text-[11px]">
                <thead className="text-muted-foreground">
                  <tr><th className="text-left font-medium py-1 pr-2">Period</th><th className="text-left font-medium pr-2">Line</th><th className="text-right font-medium pr-2">Record</th><th className="text-right font-medium pr-2">Win rate</th><th className="text-right font-medium">Return</th></tr>
                </thead>
                <tbody>
                  {s.backtest.rows.map(r => (
                    <tr key={r.period + r.line} className="border-t border-border">
                      <td className="py-1 pr-2">{r.period}</td><td className="pr-2">{r.line}</td>
                      <td className="text-right tabular-nums pr-2">{r.record}</td><td className="text-right tabular-nums pr-2">{r.winRate}</td><td className="text-right tabular-nums">{r.roi}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="list-disc pl-4 text-[11px] text-muted-foreground space-y-0.5">
              {s.backtest.cautions.map(c => <li key={c}>{c}</li>)}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

export function LeadTrackerCard() {
  const { data, isLoading, isError } = useQuery<Summary>({
    queryKey: ["/api/lead-tracking/summary"],
    queryFn: () => apiRequest("GET", "/api/lead-tracking/summary").then(r => r.json()),
    refetchInterval: 5 * 60 * 1000,
    staleTime: 4 * 60 * 1000,
  });
  return (
    <div className="rounded-xl border border-border p-3 sm:p-4 space-y-3 mt-2" data-testid="lead-tracker-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-bold text-foreground">Lead Tracker <span className="text-xs font-normal text-muted-foreground">(owner only)</span></h2>
        {data && (
          <span className="text-[11px] text-muted-foreground">
            MLB capture {data.mlbEnabled ? "on" : "off"} · NFL capture {data.nflEnabled ? "on" : "off"} · NHL capture {data.nhlEnabled ? "on" : "off"}
          </span>
        )}
      </div>
      {isLoading && <p className="text-xs text-muted-foreground">Loading tracker…</p>}
      {(isError || data?.error) && <p className="text-xs text-red-600">Tracker unavailable right now.</p>}
      {data?.leads?.map(s => <LeadBlock key={s.lead} s={s} />)}
      {data?.leads?.[0] && (
        <ul className="list-disc pl-4 text-[11px] text-muted-foreground space-y-0.5">
          {data.leads[0].cautions.map(c => <li key={c}>{c}</li>)}
        </ul>
      )}
    </div>
  );
}
