import { Link } from "wouter";
import {useQuery} from "@tanstack/react-query";
import {evidenceDay, pickTier, withEvidence, type TierCard} from "@/lib/pickTier";
import { ShieldCheck, Zap, TrendingUp, AlertTriangle, ChevronRight, Hourglass } from "lucide-react";
import { TRACKING_LABEL, VERIFIED_LABEL } from "@shared/strategy-evidence";
import type { BestBet, BetTier } from "@/lib/bestBets";
import { isRed } from "@shared/board-lock";
import {cardAction,showTimingNote} from "@/lib/brainDecision";
import { priceCheck } from "@shared/ticket-guidance";
import { PickReasoning } from "@/components/PickCharts";
import { MatchupReview } from "@/components/MatchupReview";
import { strategyName } from "@/lib/strategyNames";

export {cardAction};
export function TimingNote({bet,action}:{bet:BestBet;action:string}){
  if(!showTimingNote(bet,action,isRed(bet.status)))return null;
  return <small style={{display:"block",color:"#64748b",fontSize:11,lineHeight:1.45}}>Timing: across 2,194 games in 2026, the average Robinhood price for a favorite changed by less than 1 cent from 48 hours out to the start. No need to rush or wait.</small>;
}

export const RED = { color: "#B91C1C", bg: "rgba(185,28,28,0.08)", border: "rgba(185,28,28,0.45)" };

/** Lock status line: red banner when the bet is no longer recommended, quiet note otherwise. */
export function BoardStatusLine({ bet, compact = false }: { bet: Pick<BestBet, "status">; compact?: boolean }) {
  const s = bet.status;
  if (!s) return null;
  if (isRed(s)) return (
    <div data-testid="edge-card-not-recommended" role="status" style={{ fontSize: compact ? 11 : 12, fontWeight: 800, color: RED.color, background: RED.bg, border: `1px solid ${RED.border}`, borderRadius: 8, padding: "6px 8px", lineHeight: 1.35 }}>
      <span style={{ fontSize: 9.5, fontWeight: 900, letterSpacing: 0.4, marginRight: 5 }}>NOT RECOMMENDED ANYMORE</span>{(t => t.charAt(0).toUpperCase() + t.slice(1))(s.text.replace(/^Game started, locked\. /, "").replace(/^Not recommended anymore[:.]?\s*/, ""))}
      {s.state === "started" && <span style={{ display: "block", fontSize: 10.5, fontWeight: 700, marginTop: 2 }}>Game started, locked.</span>}
    </div>
  );
  return <span data-testid="edge-card-status" style={{ fontSize: 10.5, fontWeight: 700, color: "#475569" }}>{s.text}</span>;
}

export const TIER_STYLE: Record<BetTier, { label: string; color: string; bg: string; border: string; Icon: any; hint: string }> = {
  Verified:   { label: TRACKING_LABEL,    color: "#475569", bg: "rgba(71,85,105,0.08)",  border: "rgba(71,85,105,0.30)",  Icon: Hourglass,     hint: "Signals under review. A historical record alone does not establish value at the current line." },
  Strong:     { label: "Strong",          color: "#1d4ed8", bg: "rgba(29,78,216,0.08)",  border: "rgba(29,78,216,0.28)",  Icon: Zap,           hint: "Check the market and price. NFL and NBA strategies need an independent review first." },
  Lean:       { label: "Lean",            color: "#a16207", bg: "rgba(161,98,7,0.08)",   border: "rgba(161,98,7,0.25)",   Icon: TrendingUp,    hint: "Signals to track, not Strong picks. Follow the latest ticket status." },
  Tracking:   { label: "Tracking",        color: "#475569", bg: "rgba(71,85,105,0.07)",  border: "rgba(71,85,105,0.25)",  Icon: Hourglass,     hint: "Not proven yet. Strong needs 30+ graded pregame picks at 70%+ with positive units. 0.5u max until then." },
  Unverified: { label: "Unverified edge", color: "#b91c1c", bg: "rgba(185,28,28,0.07)",  border: "rgba(185,28,28,0.22)",  Icon: AlertTriangle, hint: "Model edge too large to trust until recalibrated" },
};

/** Style once a strategy has passed the pregame evidence check. */
export const PREGAME_VERIFIED_STYLE = { label: VERIFIED_LABEL, color: "#15803D", bg: "rgba(21,128,61,0.10)", border: "rgba(21,128,61,0.32)", Icon: ShieldCheck, hint: "Strategy passed on lines frozen 5–10 minutes before start" };

function tierStyle(card: TierCard) {
  const tier = pickTier(card);
  return tier === "Verified" ? PREGAME_VERIFIED_STYLE : TIER_STYLE[tier ?? "Unverified"];
}

function SavedTier({card, day}: {card: TierCard; day: string}) {
  // One shared query per date, not one request per ticket. Never use a current
  // board or a score to reclassify a historical pick.
  const {data, isLoading} = useQuery({
    queryKey: ["/api/best-bets/originals", day], staleTime: 300_000, retry:false,
    queryFn: async ({signal}) => {
      const response = await fetch("/api/best-bets/originals?date="+day, {signal});
      if (!response.ok) throw new Error("Saved tier evidence unavailable");
      const result = await response.json();
      return result.day === day && Array.isArray(result.rows) ? result.rows : [];
    }
  });
  if (isLoading) return <span className="text-xs text-slate-600">Checking tier…</span>;
  return <TierLabel card={withEvidence(card, data)}/>;
}

export function TierChip({card}: {card: TierCard}) {
  const day = evidenceDay(card);
  return day ? <SavedTier card={card} day={day}/> : <TierLabel card={card}/>;
}

function TierLabel({card}: {card: TierCard}) {
  const tier = pickTier(card);
  if (!tier && card.tier !== "Unverified") return null;
  const t = tierStyle(card);
  return (
    <span data-testid="pick-tier" data-tier={tier ?? "Unverified"} title={t.hint}
      style={{display:"inline-flex",alignItems:"center",verticalAlign:"middle",justifySelf:"start",gap:4,fontSize:11,lineHeight:1.4,fontWeight:800,padding:"2px 7px",borderRadius:8,color:t.color,background:t.bg,border:`1px solid ${t.border}`,whiteSpace:"nowrap"}}>
      <t.Icon aria-hidden="true" size={12}/> {tier ? "Tier: "+tier : t.label}
    </span>
  );
}

const ellip: React.CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 };

function fmtTime(iso?: string | null) {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit",timeZone:"America/Chicago" })+" CT";
}

export function EdgeCard({ bet, decision, compact = false, expandable = false, grouped=false }: { bet: BestBet; decision?:string; compact?: boolean; expandable?: boolean; grouped?: boolean }) {
  const base = tierStyle(bet);
  const red = isRed(bet.status);
  const t = red ? { ...base, ...RED } : base;
  const e = bet.edge;
  const trial = ["NBA","NFL"].includes(bet.sport);
  const check = priceCheck(Number(bet.odds),e?.model==null?null:e.model/100);
  const edgeText = trial ? [
    e?.model==null?null:"Model "+e.model.toFixed(1)+"%",
    bet.priceCheck?null:check.required==null?"No saved price":"Break-even "+(100*check.required).toFixed(1)+"%",
    check.ev==null?null:"Est. return "+(100*check.ev).toFixed(1)+"%",
    e?.label,
  ].filter(Boolean).join(" · ") : [
    e?.model != null && e?.book != null ? `Model ${Math.round(e.model)}% vs book ${Math.round(e.book)}%` : e?.model != null ? `Model ${Math.round(e.model)}%` : null,
    e?.pct != null ? `${e.pct > 0 ? "+" : ""}${e.pct.toFixed(1)}% edge` : null,
    e?.label ?? null,
  ].filter(Boolean).join(" · ");
  const time = fmtTime(bet.gameTime);
  const action=decision??cardAction(bet);

  return (
    <div className="ciq-play-card" data-testid="edge-card" data-tier={bet.tier} data-status={bet.status?.state} style={{ background: red ? "#FEF6F6" : "#fff", border: `1px solid ${t.border}`, borderLeft: `4px solid ${t.color}`, borderRadius: 12, padding: compact ? "8px 10px" : "10px 12px", display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
      <Link href={bet.link} style={{ cursor: "pointer", display: "flex", flexDirection: "column", gap: 4, minWidth: 0, color: "inherit", textDecoration: "none" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <TierChip card={bet} />
          {!grouped&&<span style={{ fontSize: 11, fontWeight: 700, color: "#64748b" }}>{bet.sport} · {strategyName(bet)}</span>}
          {time && <span style={{ fontSize: 10, color: "#94a3b8", marginLeft: "auto" }}>{time}</span>}
        </div>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, minWidth: 0 }}>
          <span style={{ fontSize: compact ? 13 : 14, fontWeight: 900, color: "#131A24", minWidth: 0, lineHeight: 1.25 }}>
            <span style={{ fontSize: 9.5, fontWeight: 800, color: t.color, letterSpacing: 0.4, marginRight: 5, verticalAlign: 1 }}>{action}</span><span style={red ? { textDecoration: "line-through", textDecorationThickness: 1 } : undefined}>{bet.pick}</span>
          </span>
          {bet.odds && <span style={{ fontSize: 13, fontWeight: 900, color: t.color, whiteSpace: "nowrap" }}>{bet.permanentId?"Saved ":""}{bet.odds}</span>}
        </div>
        {bet.matchup && <span style={{ fontSize: 11, color: "#64748b", ...ellip }}>{bet.matchup}</span>}
        <BoardStatusLine bet={bet} compact={compact} />
        {trial&&!bet.reviewPR&&!bet.status&&<span className="text-xs text-slate-600">PASS for a new ticket. If already bought, HOLD. No verified better exit.</span>}
        {edgeText && <span style={{ fontSize: 11, fontWeight: 700, color: bet.tier === "Unverified" ? "#b91c1c" : "#131A24" }}>{edgeText}</span>}
        {bet.priceCheck && <span data-testid="edge-card-price-check" style={{ fontSize: 11, fontWeight: 700, color: bet.priceCheck.margin != null && bet.priceCheck.margin < 0 ? "#b45309" : "#334155" }}>{bet.priceCheck.text}</span>}
        {bet.stakeNote && action==="BET" && !red && <span data-testid="edge-card-stake" style={{ alignSelf: "flex-start", fontSize: 10.5, fontWeight: 800, color: "#475569", background: "rgba(71,85,105,0.08)", borderRadius: 6, padding: "1px 6px" }}>{bet.stakeNote}</span>}
        {bet.howTo && action==="BET" && !red && bet.status?.state!=="started" && !bet.status?.text.includes(bet.howTo) && (
          <div data-testid="edge-card-howto" style={{ fontSize: compact ? 11 : 12, fontWeight: 700, color: "#131A24", background: t.bg, border: `1px solid ${t.border}`, borderRadius: 8, padding: "6px 8px", lineHeight: 1.35 }}>
            <span style={{ fontSize: 9.5, fontWeight: 900, color: t.color, letterSpacing: 0.4, marginRight: 5 }}>HOW TO BET</span>{bet.howTo}
          </div>
        )}
        <TimingNote bet={bet} action={action}/>
        {!expandable && bet.record && <span style={{ fontSize: 11, fontWeight: 700, color: "#15803D" }}>Record: {bet.record}</span>}
        {!expandable && !compact && bet.reasons.length > 0 && <span style={{ fontSize: 10, fontWeight: 800, color: "#64748b", letterSpacing: 0.3 }}>WHY</span>}
        {!expandable && !compact && bet.reasons.slice(0, 3).map((r, i) => (
          <span key={i} style={{ fontSize: 11, color: "#475569", lineHeight: 1.35 }}>• {r}</span>
        ))}
        {!expandable && !compact && (
          <span style={{ display: "inline-flex", alignItems: "center", fontSize: 10.5, fontWeight: 700, color: "#3b82f6" }}>Details <ChevronRight size={12} /></span>
        )}
      </Link>
      <MatchupReview compact={compact} matchup={bet.matchupReview} decision={bet.matchupDecision} isProp={bet.grade?.kind === "prop"} />
      {expandable ? (
        <details data-testid="edge-card-details" className="ciq-fold group">
          <summary className="ciq-press cursor-pointer list-none py-0.5 text-xs font-bold text-blue-800 inline-flex items-center gap-1">
            <ChevronRight size={13} className="transition-transform group-open:rotate-90" /> Analysis &amp; details
          </summary>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, paddingTop: 6 }}>
            {bet.record && <span style={{ fontSize: 11, fontWeight: 700, color: "#15803D" }}>Record: {bet.record}</span>}
            {bet.reasons.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <span style={{ fontSize: 10, fontWeight: 800, color: "#64748b", letterSpacing: 0.3 }}>WHY</span>
                {bet.reasons.slice(0, 4).map((r, i) => (
                  <span key={i} style={{ fontSize: 11, color: "#475569", lineHeight: 1.35 }}>• {r}</span>
                ))}
              </div>
            )}
            <PickReasoning bet={bet} includeReasons={false} bare />
            <Link href={bet.link} className="inline-flex items-center text-xs font-bold text-blue-800">Open source view <ChevronRight size={13} /></Link>
          </div>
        </details>
      ) : (
        <PickReasoning bet={bet} includeReasons={compact} />
      )}
    </div>
  );
}
