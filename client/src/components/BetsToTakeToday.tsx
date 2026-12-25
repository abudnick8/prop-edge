import { Link } from "wouter";
import { Target, ChevronRight } from "lucide-react";
import { useBestBets } from "@/lib/bestBets";
import { boardPreview } from "@/lib/boardPreview";
import { canSwitch } from "@shared/board-lock";
import { BoardStatusLine, EdgeCard, TierChip } from "@/components/EdgeCard";

/** Home hero: one count line, up to 3 active Strong picks, then any pick changes. */
export function BetsToTakeToday() {
  const { brain,bets, counts, portfolio, isLoading, captureError } = useBestBets();
  const { changes } = boardPreview(bets, brain.now);
  const active=bets.filter(b=>b.tier==="Strong"&&brain.actionFor(b)==="BET");

  return (
    <section data-testid="bets-to-take-today" style={{ background: "#fff", border: "1px solid rgba(19,35,58,0.08)", borderRadius: 16, padding: "12px 13px", display: "flex", flexDirection: "column", gap: 9, minWidth: 0 }}>
      <Link href="/best-bets">
        <div data-testid="bets-to-take-link" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 15, fontWeight: 900, color: "#131A24" }}>
            <Target size={16} style={{ color: "#15803D" }} /> Strong picks
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", fontSize: 11.5, fontWeight: 700, color: "#1d4ed8" }}>All Best Bets <ChevronRight size={13} /></span>
        </div>
      </Link>

      {isLoading ? <p role="status" style={{ fontSize: 12, color: "#64748b", margin: 0 }}>Loading today's board…</p>
        : captureError ? <p role="status" style={{ fontSize: 12.5, color: "#991b1b", margin: 0 }}>Board update delayed. Check Best Bets before placing a bet.</p>
        : (
          <>
            <div data-testid="bets-to-take-counts" style={{ display: "flex", flexWrap: "wrap", columnGap: 10, rowGap: 2, fontSize: 12 }}>
              <span style={{ fontWeight: 800, color: "#1d4ed8" }}>{active.length} active Strong</span>
              <span style={{ color: "#475569" }}>{counts.Lean} Lean</span>
              {counts.Verified > 0 && <span style={{ color: "#475569" }}>{counts.Verified} strategy card{counts.Verified === 1 ? "" : "s"}</span>}
              {changes.length > 0 && <span style={{ fontWeight: 800, color: "#991b1b" }}>{changes.length} changed</span>}
            </div>
            {portfolio && (
              <p style={{ fontSize: 11, color: "#64748b", margin: 0 }}>
                Archive record (unverified closes): <b style={{ color: "#131A24" }}>{portfolio.w}-{portfolio.l}</b> · <b style={{ color: portfolio.units >= 0 ? "#15803D" : "#dc2626" }}>{portfolio.units >= 0 ? "+" : ""}{portfolio.units.toFixed(1)}u</b>
                {portfolio.roi != null && <> · {portfolio.roi >= 0 ? "+" : ""}{portfolio.roi.toFixed(1)}% ROI</>}
              </p>
            )}
            {active.length === 0 && (
              <p style={{ fontSize: 12.5, color: "#475569", margin: 0, padding: "8px 10px", borderRadius: 10, background: "rgba(19,35,58,0.04)" }}>Pass for now. No active Strong picks before game time.</p>
            )}
            {active.slice(0, 3).map(b => <EdgeCard expandable key={b.id} bet={b} decision={brain.actionFor(b)} compact />)}
            {active.length > 3 && (
              <Link href="/best-bets" className="text-xs font-bold text-blue-800">See {active.length - 3} more Strong picks</Link>
            )}
          </>
        )}

      {changes.length > 0 && (
        <section data-testid="pick-changes" aria-label="Pick changes" style={{ borderRadius: 12, border: "1px solid rgba(185,28,28,0.22)", background: "#FEF6F6", padding: "6px 10px" }}>
          <h3 style={{ fontSize: 13, fontWeight: 900, color: "#7f1d1d", margin: "2px 0" }}>Pick changes</h3>
          {changes.map(b => (
            <details className="ciq-fold" key={b.id} style={{ borderTop: "1px solid rgba(185,28,28,0.12)" }}>
              <summary className="ciq-press" style={{ cursor: "pointer", padding: "7px 0", fontSize: 12.5, fontWeight: 700, color: "#7f1d1d" }}>
                <TierChip card={b}/> {canSwitch(b.status) ? "Switch only if unbought or exited" : "PASS if new, HOLD if bought"} · {b.pick} {b.odds}
                {b.matchup && <span style={{ display: "block", fontWeight: 500, color: "#475569" }}>{b.matchup}</span>}
                {canSwitch(b.status) && <span style={{ display: "block" }}>Switch to {b.status?.switchTo}</span>}
              </summary>
              <div style={{ paddingBottom: 7 }}><BoardStatusLine bet={b} compact /></div>
            </details>
          ))}
        </section>
      )}
    </section>
  );
}
