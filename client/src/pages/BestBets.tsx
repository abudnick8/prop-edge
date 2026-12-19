import { useMemo, useState } from "react";
import { TrackRecordChart } from "@/components/PickCharts";
import { Link } from "wouter";
import { Target, ChevronDown, ChevronUp } from "lucide-react";
import { useBestBets, useBestBetsResults, useBestBetsTrackRecord, type BetTier, type ResultPick, type TierRec } from "@/lib/bestBets";
import { EdgeCard, TIER_STYLE, BoardStatusLine, RED } from "@/components/EdgeCard";
import { isRed } from "@shared/board-lock";
import { ARCHIVE_BANNER } from "@shared/strategy-evidence";

const SPORTS = ["All", "NFL", "NBA", "NHL", "MLB"] as const;

export default function BestBets() {
  const { bets, portfolio, isLoading, btsInfo, captureError, strictMoneylines } = useBestBets();
  const [view, setView] = useState<"Today" | "Results">("Today");
  const [sport, setSport] = useState<(typeof SPORTS)[number]>("All");
  const [showUnverified, setShowUnverified] = useState(false);
  const [showAllLeans, setShowAllLeans] = useState(false);

  const filtered = useMemo(() => bets.filter(b => sport === "All" || b.sport === sport), [bets, sport]);
  const byTier = (t: BetTier) => filtered.filter(b => b.tier === t);
  const leans = byTier("Lean");

  const pill = (active: boolean): React.CSSProperties => ({
    padding: "5px 11px", borderRadius: 20, fontSize: 12, fontWeight: 700, cursor: "pointer",
    border: `1px solid ${active ? "#131A24" : "rgba(19,35,58,0.12)"}`, background: active ? "#131A24" : "#fff", color: active ? "#fff" : "#334155",
  });

  const Section = ({ tier, children, extra }: { tier: BetTier; children: React.ReactNode; extra?: React.ReactNode }) => {
    const t = TIER_STYLE[tier];
    return (
      <section data-testid={`best-bets-${tier.toLowerCase()}`} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
          <h2 style={{ fontSize: 15, fontWeight: 900, color: t.color, margin: 0 }}>{t.label} <span style={{ color: "#64748b", fontWeight: 700 }}>({byTier(tier).length})</span></h2>
          {extra}
        </div>
        <p style={{ fontSize: 11, color: "#64748b", margin: 0 }}>{t.hint}</p>
        {children}
      </section>
    );
  };

  return (
    <div data-testid="best-bets-page" style={{ background: "#F6F1E7", minHeight: "100vh", paddingBottom: 90, maxWidth: 720, margin: "0 auto", padding: "20px 16px 90px", color: "#131A24", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", display: "flex", flexDirection: "column", gap: 14 }}>
      <header style={{ display: "flex", flexDirection: "column", gap: 3 }}>
        <h1 style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 22, fontWeight: 900, margin: 0 }}><Target size={20} /> Best Bets</h1>
        <p style={{ fontSize: 12, color: "#64748b", margin: 0 }}>
          {strictMoneylines ? "Moneylines that qualify at the current price under a reviewed rule. If none qualifies, pass." : "Today's highest-confidence picks, logged before start and graded automatically."}
        </p>
      </header>

      <div data-testid="best-bets-view" className="grid grid-cols-2 rounded-xl border border-[rgba(19,35,58,0.10)] bg-white p-1" role="group" aria-label="Best Bets view">
        {(["Today", "Results"] as const).map(name => (
          <button key={name} aria-pressed={view === name} onClick={() => setView(name)}
            className={`min-h-10 rounded-lg text-sm font-bold transition-colors ${view === name ? "bg-[#131A24] text-white" : "text-slate-600 hover:text-slate-900"}`}>
            {name}
          </button>
        ))}
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {SPORTS.map(s => (
          <button key={s} data-testid={`best-bets-sport-${s}`} aria-pressed={sport === s} onClick={() => setSport(s)} style={pill(sport === s)}>
            {s} {s !== "All" && <span style={{ opacity: 0.6 }}>{bets.filter(b => b.sport === s && b.tier !== "Unverified").length}</span>}
          </button>
        ))}
      </div>

      {view === "Results" ? (
        <>
          <ResultsSection sport={sport} />
          <TrackRecordSection />
          <section className="space-y-1.5 rounded-xl border border-[rgba(19,35,58,0.10)] bg-white p-3">
            <h2 className="text-sm font-bold">Strategy archive</h2>
            {portfolio && (
              <p style={{ fontSize: 12, margin: 0 }}>
                Strategy archive record (unverified closes): <b>{portfolio.w}-{portfolio.l}</b> · <b style={{ color: portfolio.units >= 0 ? "#15803D" : "#dc2626" }}>{portfolio.units >= 0 ? "+" : ""}{portfolio.units.toFixed(1)}u</b>
                {portfolio.roi != null && <> · {portfolio.roi >= 0 ? "+" : ""}{portfolio.roi.toFixed(1)}% ROI</>}
              </p>
            )}
            <p data-testid="best-bets-archive-banner" style={{ fontSize: 11, color: "#475569", margin: 0 }}>{ARCHIVE_BANNER}</p>
          </section>
        </>
      ) : (
        <>
          <details data-testid="best-bets-how-chosen" style={{ fontSize: 11.5, color: "#475569" }}>
            <summary style={{ cursor: "pointer", fontWeight: 700, color: "#1d4ed8", fontSize: 12 }}>How picks qualify</summary>
            <p style={{ margin: "6px 0 0", lineHeight: 1.45 }}>
              {strictMoneylines ? "Moneylines must qualify at a current price under a reviewed rule. No moneyline fillers or spread conversions. If none qualifies, pass. Original tickets are graded at their saved price." : "Only the highest-confidence moneyline, total and plus-spread picks: every line-movement strategy hit, shown as Tracking – not verified until it passes the pregame evidence check (minus spreads become moneylines), the top 2 NFL game picks, the top 1–2 NFL props and the top 1–2 Beat the Streak picks. On light days the board tops up to at least 2 plays with Daily Minimum picks (shown as Lean). Filtered by a one-year backtest (65% → 72% win rate). Every card is logged before start time and graded automatically."}
            </p>
          </details>
          {isLoading && <p style={{ fontSize: 12, color: "#64748b" }}>Loading today's bets…</p>}
          {captureError && <p role="status">Pregame capture is delayed. No new board has been confirmed.</p>}
          {!isLoading && !captureError && byTier("Strong").length === 0 && (
            <p role="status" className="text-sm text-slate-600">No Strong picks for this filter. Passing is a position too.</p>
          )}
          {byTier("Strong").length > 0 && (
            <Section tier="Strong">
              {byTier("Strong").map(b => <EdgeCard expandable key={b.id} bet={b} />)}
            </Section>
          )}

          {byTier("Verified").length > 0 && (
            <Section tier="Verified">
              {byTier("Verified").map(b => <EdgeCard expandable key={b.id} bet={b} />)}
            </Section>
          )}

          {leans.length > 0 && (
            <Section tier="Lean" extra={leans.length > 5 && (
              <button data-testid="best-bets-leans-toggle" onClick={() => setShowAllLeans(v => !v)} style={{ fontSize: 11, fontWeight: 700, color: "#1d4ed8", background: "none", border: "none", cursor: "pointer" }}>
                {showAllLeans ? "Show fewer" : `Show all ${leans.length}`}
              </button>
            )}>
              {(showAllLeans ? leans : leans.slice(0, 5)).map(b => <EdgeCard expandable key={b.id} bet={b} compact />)}
            </Section>
          )}

          {(sport === "All" || sport === "MLB") && <BtsSection info={{ ...btsInfo, picks: bets.filter(b => b.grade?.kind === "bts") }} />}

          {byTier("Unverified").length > 0 && (
            <section data-testid="best-bets-unverified" style={{ background: "rgba(185,28,28,0.04)", border: "1px solid rgba(185,28,28,0.18)", borderRadius: 12, padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
              <button data-testid="best-bets-unverified-toggle" onClick={() => setShowUnverified(v => !v)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "none", border: "none", cursor: "pointer", padding: 0, textAlign: "left" }}>
                <span style={{ fontSize: 13, fontWeight: 900, color: "#b91c1c" }}>Unverified edges ({byTier("Unverified").length})</span>
                {showUnverified ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>
              <p style={{ fontSize: 11, color: "#7f1d1d", margin: 0 }}>
                The model shows edges above 10% here (for example 98% vs. the book's 50%). Edges that big are usually a model calibration issue, not a real bet — pass until it's recalibrated.
              </p>
              {showUnverified && byTier("Unverified").map(b => <EdgeCard expandable key={b.id} bet={b} compact />)}
            </section>
          )}
        </>
      )}

      <p style={{ fontSize: 10.5, color: "#94a3b8", margin: 0 }}>Not financial advice. Records are from backtests and graded history; past results don't guarantee future wins.</p>
    </div>
  );
}

/** Beat the Streak players — always shown on Best Bets so the daily hit picks sit next to the team bets. */
function BtsSection({ info }: { info: { picks: any[]; note?: string; streak: any; lock?: { wins: number; total: number; pct: number }; isLoading: boolean } }) {
  const st = info.streak;
  const games = st ? (st.totalWins ?? 0) + (st.totalLosses ?? 0) : 0;
  const pct = games ? Math.round((st.totalWins / games) * 100) : null;
  return (
    <section data-testid="best-bets-bts" style={{ display: "flex", flexDirection: "column", gap: 8, background: "#fff", border: "1px solid rgba(19,35,58,0.10)", borderRadius: 12, padding: "10px 12px" }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
        <h2 style={{ fontSize: 14, fontWeight: 900, margin: 0 }}>⚾ Beat the Streak Picks</h2>
        <Link href="/bts"><span style={{ fontSize: 11, fontWeight: 700, color: "#3b82f6", cursor: "pointer" }}>BTS page →</span></Link>
      </div>
      {st && games > 0 && (
        <p style={{ fontSize: 11.5, margin: 0, color: "#334155" }}>
          Season record <b>{st.totalWins}-{st.totalLosses}</b>{pct != null && <> (<b style={{ color: pct >= 70 ? "#15803D" : pct >= 60 ? "#a16207" : "#b91c1c" }}>{pct}%</b>)</>} · current streak <b>{st.currentStreak}</b> · best <b>{st.bestStreak}</b>
        </p>
      )}
      {info.lock && info.lock.total > 0 && (
        <p data-testid="best-bets-bts-lock-record" style={{ fontSize: 11.5, margin: 0, color: "#334155" }}>
          🔒 <b>Lock</b> = hit probability 75%+. Graded <b>{info.lock.wins}-{info.lock.total - info.lock.wins}</b> (<b style={{ color: info.lock.pct >= 70 ? "#15803D" : "#a16207" }}>{info.lock.pct}%</b>). Bet Locks first.
        </p>
      )}
      {info.isLoading ? (
        <p style={{ fontSize: 12, color: "#94a3b8", margin: 0 }}>Loading today's BTS picks…</p>
      ) : info.picks.length ? (
        info.picks.map((b: any, i: number) => {
          const hp = Math.round(b.edge?.model ?? 0);
          const red = isRed(b.status);
          return (
            <Link key={b.permanentId ?? b.id} href="/bts">
              <div data-testid="best-bets-bts-pick" data-status={b.status?.state} style={{ cursor: "pointer", display: "flex", flexDirection: "column", gap: 4, padding: "7px 9px", borderRadius: 10, border: `1px solid ${red ? RED.border : "rgba(19,35,58,0.08)"}`, background: red ? "#FEF6F6" : i === 0 ? "rgba(21,128,61,0.06)" : "#fff" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span style={{ minWidth: 0 }}>
                    {!red && hp >= 75 && <span data-testid="best-bets-bts-lock" style={{ fontSize: 9, fontWeight: 900, color: "#fff", background: "#15803D", borderRadius: 5, padding: "1px 5px", marginRight: 5 }}>🔒 LOCK</span>}
                    <span style={{ fontSize: 9.5, fontWeight: 800, color: red ? RED.color : "#15803D", marginRight: 5 }}>{red ? "PASS" : "BET"}</span>
                    <b style={{ fontSize: 13, textDecoration: red ? "line-through" : undefined }}>{b.pick}</b>
                    <span style={{ display: "block", fontSize: 11, color: "#64748b" }}>{b.matchup}</span>
                  </span>
                  <span style={{ fontSize: 13, fontWeight: 900, color: red ? RED.color : hp >= 75 ? "#15803D" : "#a16207", whiteSpace: "nowrap" }}>{hp}% hit</span>
                </div>
                <BoardStatusLine bet={b} compact />
              </div>
            </Link>
          );
        })
      ) : (
        <p style={{ fontSize: 12, color: "#64748b", margin: 0 }}>
          {info.note && /no mlb games/i.test(info.note) ? "No MLB games today (offseason) — daily BTS picks return automatically when games are on the schedule." : "No BTS picks posted yet today — they post automatically once lineups are set."}
        </p>
      )}
    </section>
  );
}

const RESULT_STYLE: Record<ResultPick["result"], { label: string; color: string; bg: string }> = {
  won:     { label: "WON",     color: "#15803D", bg: "rgba(21,128,61,0.12)" },
  lost:    { label: "LOST",    color: "#B91C1C", bg: "rgba(185,28,28,0.10)" },
  push:    { label: "PUSH",    color: "#475569", bg: "rgba(71,85,105,0.12)" },
  pending: { label: "PENDING", color: "#B45309", bg: "rgba(180,83,9,0.10)" },
};

/** Today's picks with won/lost results, plus the previous 5 days. Grades itself as games finish. */
function ResultsSection({ sport }: { sport: string }) {
  const { days, loading } = useBestBetsResults(5);
  const [sel, setSel] = useState(0);
  const filt = (list: ResultPick[]) => list.filter(p => sport === "All" || p.sport === sport);
  const rec = (list: ResultPick[]) => {
    const w = list.filter(p => p.result === "won").length, l = list.filter(p => p.result === "lost").length;
    return { w, l, pct: w + l ? Math.round((w / (w + l)) * 100) : null, pending: list.filter(p => p.result === "pending").length };
  };
  const all = rec(days.flatMap(d => filt(d.picks)));
  const day = days[sel];
  const list = day ? filt(day.picks) : [];
  const dr = rec(list);
  const pctColor = (pct: number | null) => pct == null ? "#64748b" : pct >= 70 ? "#15803D" : pct >= 55 ? "#B45309" : "#B91C1C";
  return (
    <section data-testid="best-bets-results" style={{ background: "#fff", border: "1px solid rgba(19,35,58,0.12)", borderRadius: 14, padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <h2 style={{ fontSize: 15, fontWeight: 900, margin: 0 }}>📋 Picks &amp; Results</h2>
        <span data-testid="best-bets-results-total" style={{ fontSize: 12, fontWeight: 800, color: pctColor(all.pct) }}>
          Last 6 days: {all.w}-{all.l}{all.pct != null ? ` (${all.pct}%)` : ""}
        </span>
      </div>
      <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 2 }}>
        {days.map((d, i) => {
          const r = rec(filt(d.picks));
          const active = i === sel;
          return (
            <button key={d.date} data-testid={`best-bets-results-day-${i}`} onClick={() => setSel(i)} style={{
              flexShrink: 0, padding: "5px 9px", borderRadius: 10, cursor: "pointer", textAlign: "center",
              border: `1px solid ${active ? "#131A24" : "rgba(19,35,58,0.12)"}`, background: active ? "#131A24" : "#FAF8F3", color: active ? "#fff" : "#334155",
            }}>
              <div style={{ fontSize: 11, fontWeight: 800 }}>{d.label}</div>
              <div style={{ fontSize: 10.5, fontWeight: 700, opacity: 0.85 }}>{r.w + r.l ? `${r.w}-${r.l}` : r.pending ? `${r.pending} live` : "—"}</div>
            </button>
          );
        })}
      </div>
      {day && (
        <p style={{ fontSize: 11.5, margin: 0, color: "#334155" }}>
          <b>{day.label}:</b> {list.length} pick{list.length === 1 ? "" : "s"}{list.some(p => p.noLongerRecommended) ? ` (${list.filter(p => p.noLongerRecommended).length} no longer recommended)` : ""} · <b style={{ color: pctColor(dr.pct) }}>{dr.w}-{dr.l}{dr.pct != null ? ` (${dr.pct}%)` : ""}</b>{dr.pending ? ` · ${dr.pending} pending` : ""}
        </p>
      )}
      {day && (
        <p data-testid="best-bets-results-basis" style={{ fontSize: 10.5, margin: 0, fontWeight: 700, color: day.basis === "logged" ? "#15803D" : "#B45309" }}>
          {day.basis === "logged"
            ? "✓ Picks exactly as shown on the board before game time."
            : "Rebuilt from closing lines. No saved board for this day, so these may differ from what was shown before the games."}
        </p>
      )}
      {loading && !list.length && <p style={{ fontSize: 12, color: "#64748b", margin: 0 }}>Loading graded picks…</p>}
      {!loading && !list.length && <p style={{ fontSize: 12, color: "#94a3b8", margin: 0 }}>No picks for this day{sport !== "All" ? ` in ${sport}` : ""}.</p>}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {list.map(p => {
          const st = RESULT_STYLE[p.result];
          return (
            <div key={p.id} data-testid="best-bets-result-row" style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 9px", borderRadius: 10, background: "#FAF8F3", border: "1px solid rgba(19,35,58,0.07)" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12.5, fontWeight: 800, overflowWrap: "anywhere" }}>
                  {p.pick}{p.odds ? <span style={{ color: "#64748b", fontWeight: 700 }}> {p.odds}</span> : null}
                </div>
                <div style={{ fontSize: 10.5, color: "#64748b", overflowWrap: "anywhere" }}>
                  {p.sport} · {p.source === "Favorite" ? "Favorite price band" : p.source}{p.matchup ? ` · ${p.matchup}` : ""}{p.score ? ` · ${p.score}` : ""}
                </div>
                {p.noLongerRecommended && <div data-testid="best-bets-result-not-recommended" style={{ fontSize: 10.5, fontWeight: 800, color: RED.color }}>Not recommended anymore before the game (graded at the original terms)</div>}
                {p.permanentId && <a href={`/api/best-bets/originals/${p.permanentId}`} target="_blank" rel="noopener noreferrer" style={{fontSize:11}}>Original pregame record</a>}
              </div>
              <span data-testid={`best-bets-result-${p.result}`} style={{ flexShrink: 0, fontSize: 10, fontWeight: 900, padding: "3px 8px", borderRadius: 8, color: st.color, background: st.bg }}>{st.label}</span>
            </div>
          );
        })}
      </div>
      <p style={{ fontSize: 10, color: "#94a3b8", margin: 0 }}>Days with a saved board show those exact picks. Older days are rebuilt: team bets are strategy picks graded on the archive closing line, which may include post-start numbers (minus spreads graded as moneylines). BTS shows the top pick plus Locks. Days with fewer than 2 plays are topped up with Daily Minimum picks. NFL props are graded in the Track Record above.</p>
    </section>
  );
}

/** Track record by tier (logged + graded server-side) vs the 70% target, with auto-demotion status. */
function TrackRecordSection() {
  const { data, isLoading } = useBestBetsTrackRecord();
  const [open, setOpen] = useState(false);
  if (isLoading || !data?.byTier) return null;
  const target = data.target ?? 70;
  const fmt = (r?: TierRec) => !r || r.w + r.l + r.p === 0 ? "—" : `${r.w}-${r.l}${r.p ? `-${r.p}` : ""}`;
  const pctColor = (r?: TierRec) => r?.pct == null ? "#94a3b8" : r.pct >= target ? "#15803D" : r.pct >= 55 ? "#b8930a" : "#dc2626";
  const tiers = (["Verified", "Strong", "Lean"] as BetTier[]);
  const cell: React.CSSProperties = { fontSize: 11.5, fontWeight: 800, textAlign: "center", padding: "5px 2px" };
  return (
    <section data-testid="best-bets-track-record" style={{ background: "#fff", border: "1px solid rgba(19,35,58,0.12)", borderRadius: 12, padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <h2 style={{ fontSize: 14, fontWeight: 900, margin: 0 }}>Track Record by Tier</h2>
        <span style={{ fontSize: 10.5, color: "#64748b", fontWeight: 700 }}>Target {target}%{data.pending ? ` · ${data.pending} pending` : ""}</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr 1fr 1fr", alignItems: "center", rowGap: 2 }}>
        <span style={{ fontSize: 10, color: "#64748b", fontWeight: 800 }}>TIER</span>
        {["7 DAYS", "30 DAYS", "SEASON"].map(h => <span key={h} style={{ fontSize: 10, color: "#64748b", fontWeight: 800, textAlign: "center" }}>{h}</span>)}
        {tiers.map(t => {
          const r = (data.shownByTier ?? data.byTier)[t];
          return (
            <div key={t} data-testid={`track-tier-${t.toLowerCase()}`} style={{ display: "contents" }}>
              <span style={{ fontSize: 12, fontWeight: 900, color: TIER_STYLE[t].color, display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                {TIER_STYLE[t].label}
                {data.demote?.[t] && <span data-testid={`track-demoted-${t.toLowerCase()}`} style={{ fontSize: 9, fontWeight: 800, color: "#b91c1c", background: "rgba(185,28,28,0.08)", borderRadius: 6, padding: "1px 5px" }}>Demoted</span>}
              </span>
              {[r?.d7, r?.d30, r?.season].map((x, i) => (
                <span key={i} style={{ ...cell, color: pctColor(x) }}>
                  {fmt(x)}{x?.pct != null && <span style={{ display: "block", fontSize: 10, fontWeight: 700 }}>{x.pct}% · {x.units >= 0 ? "+" : ""}{x.units}u</span>}
                </span>
              ))}
            </div>
          );
        })}
      </div>
      <TrackRecordChart target={target} rows={tiers.map(t => ({ label: TIER_STYLE[t].label, color: TIER_STYLE[t].color, ...((data.shownByTier ?? data.byTier)[t] ?? {}) }))} />
      {(() => {
        const moved = tiers.map(t => ({ t, n: data.shownFromOtherTier?.[t] ?? 0 })).filter(x => x.n > 0);
        if (!moved.length) return null;
        const raw = data.byTier.Verified?.d30;
        return (
          <p data-testid="track-shown-tier-note" style={{ fontSize: 10.5, color: "#64748b", margin: 0, lineHeight: 1.45 }}>
            Each row counts picks under the tier they were shown as on the board.{" "}
            {moved.map(x => `${TIER_STYLE[x.t].label} includes ${x.n} pick${x.n === 1 ? "" : "s"} moved down from a higher tier`).join("; ")}.{" "}
            Demotion is checked on each pick's original tier{raw && raw.w + raw.l > 0 ? ` (${TIER_STYLE.Verified.label} 30 days: ${raw.w}-${raw.l}, ${raw.pct}%, ${raw.units >= 0 ? "+" : ""}${raw.units}u)` : ""}.
          </p>
        );
      })()}
      {data.bySource?.length > 0 && (
        <>
          <button onClick={() => setOpen(o => !o)} style={{ alignSelf: "flex-start", fontSize: 11, fontWeight: 700, color: "#3b82f6", background: "none", border: "none", cursor: "pointer", padding: 0 }}>
            {open ? "Hide" : "Show"} 30-day record by source
          </button>
          {open && data.bySource.map(s => (
            <div key={s.label} style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5 }}>
              <span style={{ color: "#334155", fontWeight: 700 }}>{s.label}</span>
              <span style={{ fontWeight: 800, color: pctColor(s) }}>{fmt(s)}{s.pct != null ? ` (${s.pct}%)` : ""} · {s.units >= 0 ? "+" : ""}{s.units}u</span>
            </div>
          ))}
        </>
      )}
      <p style={{ fontSize: 10.5, color: "#64748b", margin: 0 }}>
        Each card is logged before its start time and graded from final scores. If Tracking or Strong falls under {target}% while losing units over 30 days (20+ graded), its new cards drop one tier until it recovers.
      </p>
    </section>
  );
}
