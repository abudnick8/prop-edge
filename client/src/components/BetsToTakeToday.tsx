import { Link } from "wouter";
import { Target, ChevronRight } from "lucide-react";
import { useBestBets, type BetTier } from "@/lib/bestBets";
import { EdgeCard, TIER_STYLE } from "@/components/EdgeCard";

/** Dashboard hero: counts by tier + top 3 Edge Cards + verified record. */
export function BetsToTakeToday() {
  const { bets, counts, portfolio, isLoading } = useBestBets();
  const top = bets.filter(b => b.tier !== "Unverified").slice(0, 3);
  // Hide an empty Verified box so Strong and Lean sit side by side.
  const tiers = (["Verified", "Strong", "Lean"] as BetTier[]).filter(t => isLoading || t !== "Verified" || counts[t] > 0);

  return (
    <section data-testid="bets-to-take-today" style={{ background: "#fff", border: "1px solid rgba(19,35,58,0.08)", borderRadius: 16, padding: "12px 13px", display: "flex", flexDirection: "column", gap: 9 }}>
      <Link href="/best-bets">
        <div data-testid="bets-to-take-link" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 15, fontWeight: 900, color: "#131A24" }}>
            <Target size={16} style={{ color: "#15803D" }} /> Bets to Take Today
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", fontSize: 11.5, fontWeight: 700, color: "#3b82f6" }}>All Best Bets <ChevronRight size={13} /></span>
        </div>
      </Link>

      <div style={{ display: "grid", gridTemplateColumns: `repeat(${tiers.length}, 1fr)`, gap: 6 }}>
        {tiers.map(t => (
          <div key={t} style={{ background: TIER_STYLE[t].bg, border: `1px solid ${TIER_STYLE[t].border}`, borderRadius: 10, padding: "6px 8px" }}>
            <div style={{ fontSize: 18, fontWeight: 900, color: TIER_STYLE[t].color, lineHeight: 1.1 }}>{isLoading ? "—" : counts[t]}</div>
            <div style={{ fontSize: 10, fontWeight: 700, color: "#64748b" }}>{TIER_STYLE[t].label}</div>
          </div>
        ))}
      </div>

      {portfolio && (
        <p style={{ fontSize: 11, color: "#64748b", margin: 0 }}>
          Strategy archive record (unverified closes): <b style={{ color: "#131A24" }}>{portfolio.w}-{portfolio.l}</b> · <b style={{ color: portfolio.units >= 0 ? "#15803D" : "#dc2626" }}>{portfolio.units >= 0 ? "+" : ""}{portfolio.units.toFixed(1)}u</b>
          {portfolio.roi != null && <> · {portfolio.roi >= 0 ? "+" : ""}{portfolio.roi.toFixed(1)}% ROI</>}
        </p>
      )}

      {isLoading ? <p style={{ fontSize: 12, color: "#64748b", margin: 0 }}>Loading today's bets…</p>
        : top.length ? top.map(b => <EdgeCard key={b.id} bet={b} compact />)
        : <p style={{ fontSize: 12, color: "#64748b", margin: 0 }}>No bets meet the bar right now — passing is a position too.</p>}
    </section>
  );
}
