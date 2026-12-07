import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { apiRequest } from "@/lib/queryClient";
import { TrendingUp, Trophy, LayoutGrid, ChevronRight, Sparkles } from "lucide-react";
import { useFadePublicData, matchVerifiedStrategies } from "@/components/PublicFadeTracker";
import { BREAKDOWN_MODULES } from "@/pages/DataBreakdown";

/**
 * Today's Highlights — one compact card per key page (Line Movement, Beat the
 * Streak, NFL End Zone, Data Breakdown). Each card reads the same live
 * endpoints as its page and refreshes on its own interval, so the dashboard
 * stays current without a reload. Cards load independently.
 */

const card: React.CSSProperties = {
  background: "#fff", border: "1px solid rgba(19,35,58,0.07)", borderRadius: 14,
  padding: "12px 13px", display: "flex", flexDirection: "column", gap: 8, minWidth: 0,
};
const row: React.CSSProperties = {
  display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8,
  fontSize: 12, padding: "6px 8px", borderRadius: 9, background: "rgba(19,35,58,0.035)", minWidth: 0,
};
const muted: React.CSSProperties = { fontSize: 11, color: "#64748b", margin: 0 };
const ellip: React.CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 };

function CardHead({ icon, title, to, badge, testId }: { icon: React.ReactNode; title: string; to: string; badge?: string; testId: string }) {
  return (
    <Link href={to}>
      <div data-testid={`${testId}-link`} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, cursor: "pointer" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          {icon}
          <span style={{ fontSize: 13, fontWeight: 800, color: "#131A24", ...ellip }}>{title}</span>
          {badge && (
            <span style={{ fontSize: 10, fontWeight: 800, padding: "2px 7px", borderRadius: 10, background: "rgba(21,128,61,0.10)", color: "#15803D", whiteSpace: "nowrap" }}>{badge}</span>
          )}
        </div>
        <span style={{ display: "inline-flex", alignItems: "center", fontSize: 11, fontWeight: 700, color: "#3b82f6", whiteSpace: "nowrap" }}>
          Open <ChevronRight size={13} />
        </span>
      </div>
    </Link>
  );
}

function Loading() { return <p style={muted}>Loading…</p>; }

// ── Line Movement ────────────────────────────────────────────────────────────
function LineMovementCard() {
  const { data: fade } = useFadePublicData("all");
  const { data: lm, isLoading } = useQuery<any>({
    queryKey: ["/api/line-movement", "today", ""],
    queryFn: () => apiRequest("GET", "/api/line-movement?day=today").then(r => r.json()),
    refetchInterval: 5 * 60 * 1000,
    staleTime: 4 * 60 * 1000,
  });
  const games: any[] = Array.isArray(lm) ? lm : (lm?.games ?? []);
  const strategies = fade?.verifiedStrategies?.strategies;
  const portfolio = fade?.verifiedStrategies?.portfolio;

  const alerts = useMemo(() => {
    const out: { key: string; sport: string; matchup: string; label: string }[] = [];
    for (const g of games) {
      if (g.finalScore) continue;
      const hits = matchVerifiedStrategies({
        sport: g.sport ?? "", awayTeam: g.awayTeam, homeTeam: g.homeTeam,
        spreadCurrent: g.spread?.current, spreadAwayTix: g.spread?.awayPublic, spreadHomeTix: g.spread?.homePublic,
        mlAwayOdds: g.moneyline?.awayCurrent, mlHomeOdds: g.moneyline?.homeCurrent,
        mlAwayTix: g.moneyline?.awayPublic, mlHomeTix: g.moneyline?.homePublic,
        mlAwayMoney: g.moneyline?.awayMoney, mlHomeMoney: g.moneyline?.homeMoney,
        overTix: g.total?.overPublic, underTix: g.total?.underPublic,
        overMoney: g.total?.overMoney, underMoney: g.total?.underMoney,
      }, strategies);
      hits.forEach((h, i) => out.push({ key: `${g.id}-${i}`, sport: String(g.sport ?? "").toUpperCase(), matchup: `${g.awayTeam} @ ${g.homeTeam}`, label: h.label }));
    }
    return out;
  }, [games, strategies]);

  return (
    <div style={card} data-testid="highlight-line-movement">
      <CardHead testId="highlight-line-movement" to="/line-movement" title="Line Movement"
        icon={<TrendingUp size={15} style={{ color: "#3b82f6" }} />}
        badge={isLoading ? undefined : `${alerts.length} active`} />
      {portfolio && (
        <p style={muted}>
          Strategies, archive record (unverified closes): <b style={{ color: "#131A24" }}>{portfolio.w}-{portfolio.l}</b> ·{" "}
          <b style={{ color: portfolio.units >= 0 ? "#15803D" : "#dc2626" }}>{portfolio.units >= 0 ? "+" : ""}{portfolio.units.toFixed(1)}u</b>
          {portfolio.roi != null && <> · {portfolio.roi >= 0 ? "+" : ""}{portfolio.roi.toFixed(1)}% ROI</>}
        </p>
      )}
      {isLoading ? <Loading /> : alerts.length === 0 ? (
        <p style={muted}>No strategy alerts active right now.</p>
      ) : alerts.slice(0, 3).map(a => (
        <div key={a.key} style={row}>
          <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
            <span style={{ fontWeight: 800, color: "#15803D", ...ellip }}>{a.label}</span>
            <span style={{ fontSize: 10.5, color: "#64748b", ...ellip }}>{a.sport} · {a.matchup}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

// ── Beat the Streak ──────────────────────────────────────────────────────────
function BtsCard() {
  const { data: picksData, isLoading } = useQuery<any>({
    queryKey: ["/api/bts-picks"],
    queryFn: () => apiRequest("GET", "/api/bts-picks").then(r => r.json()),
    refetchInterval: 10 * 60 * 1000,
  });
  const { data: streak } = useQuery<any>({
    queryKey: ["/api/bts/ciq-streak"],
    queryFn: () => apiRequest("GET", "/api/bts/ciq-streak").then(r => r.json()),
    refetchInterval: 15 * 60 * 1000,
  });
  const picks: any[] = picksData?.picks ?? [];
  const offseason = !isLoading && picks.length === 0;
  const w = streak?.totalWins ?? 0, l = streak?.totalLosses ?? 0;
  const rate = w + l > 0 ? Math.round((w / (w + l)) * 100) : null;

  return (
    <div style={card} data-testid="highlight-bts">
      <CardHead testId="highlight-bts" to="/bts" title="Beat the Streak"
        icon={<Trophy size={15} style={{ color: "#D4A843" }} />}
        badge={offseason ? "Offseason" : picks.length ? `${picks.length} picks` : undefined} />
      <div style={{ display: "flex", gap: 6 }}>
        {[
          { k: "Streak", v: streak ? String(streak.currentStreak ?? 0) : "—" },
          { k: "Best", v: streak ? String(streak.bestStreak ?? 0) : "—" },
          { k: "Hit Rate", v: rate != null ? `${rate}%` : "—" },
          { k: "Record", v: w + l > 0 ? `${w}-${l}` : "—" },
        ].map(s => (
          <div key={s.k} style={{ flex: 1, textAlign: "center", background: "rgba(212,168,67,0.08)", borderRadius: 9, padding: "6px 2px", minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 900, color: "#131A24" }}>{s.v}</div>
            <div style={{ fontSize: 9.5, color: "#94a3b8" }}>{s.k}</div>
          </div>
        ))}
      </div>
      {isLoading ? <Loading /> : offseason ? (
        <p style={muted}>No MLB games today — showing last season's Clubhouse IQ streak record.</p>
      ) : picks.slice(0, 3).map((p, i) => (
        <div key={i} style={row}>
          <span style={{ fontWeight: 800, color: "#131A24", ...ellip }}>{p.name} <span style={{ fontWeight: 500, color: "#64748b" }}>· {p.team}</span></span>
          <span style={{ fontWeight: 800, color: "#15803D", whiteSpace: "nowrap" }}>{Math.round(p.hitProbability)}%</span>
        </div>
      ))}
    </div>
  );
}

// ── NFL End Zone ─────────────────────────────────────────────────────────────
function NflCard() {
  const { data: pow, isLoading: powL } = useQuery<any>({
    queryKey: ["/api/nfl/pick-of-week"],
    queryFn: () => apiRequest("GET", "/api/nfl/pick-of-week").then(r => r.json()),
    staleTime: 60 * 60 * 1000,
    refetchInterval: 60 * 60 * 1000,
  });
  const { data: props, isLoading: propsL } = useQuery<any>({
    queryKey: ["/api/nfl/props", "dashboard-highlights"],
    queryFn: () => apiRequest("GET", "/api/nfl/props").then(r => r.json()),
    refetchInterval: 15 * 60 * 1000,
  });
  const { data: nflLm } = useQuery<any>({
    queryKey: ["/api/nfl/line-movement"],
    queryFn: () => apiRequest("GET", "/api/nfl/line-movement").then(r => r.json()),
    refetchInterval: 10 * 60 * 1000,
  });
  const p = pow?.primary;
  const topProps: any[] = [...(props?.rows ?? [])].sort((a, b) => (b.edge ?? 0) - (a.edge ?? 0)).slice(0, 3);
  const bigMove = useMemo(() => {
    const gs: any[] = nflLm?.games ?? [];
    let best: any = null;
    for (const g of gs) {
      const m = Math.max(Math.abs(g.lineMove ?? 0), Math.abs(g.totalMove ?? 0));
      if (m > 0 && (!best || m > best.m)) best = { ...g, m };
    }
    return best;
  }, [nflLm]);
  const fmtMl = (n: number | null | undefined) => (n == null ? "" : n > 0 ? `+${n}` : String(n));

  return (
    <div style={card} data-testid="highlight-nfl">
      <CardHead testId="highlight-nfl" to="/endzone" title="NFL End Zone"
        icon={<span style={{ fontSize: 14 }}>🏈</span>}
        badge={pow?.week ? String(pow.week).replace(/^\d{4}-W/, "Wk ") : undefined} />
      {powL ? <Loading /> : p ? (
        <div style={{ ...row, background: "rgba(59,130,246,0.07)" }}>
          <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
            <span style={{ fontSize: 10, fontWeight: 700, color: "#3b82f6" }}>PICK OF THE WEEK</span>
            <span style={{ fontWeight: 800, color: "#131A24", ...ellip }}>{p.pickTeam} ML {fmtMl(p.pickML)}</span>
            <span style={{ fontSize: 10.5, color: "#64748b", ...ellip }}>vs {p.oppTeam}{p.modelWinPct != null ? ` · ${p.modelWinPct}% model win` : ""}</span>
          </div>
          {p.grade && <span style={{ fontWeight: 900, color: "#15803D", whiteSpace: "nowrap" }}>{p.grade}</span>}
        </div>
      ) : <p style={muted}>No pick of the week yet.</p>}
      {propsL ? null : topProps.map(r => (
        <div key={r.id} style={row}>
          <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
            <span style={{ fontWeight: 800, color: "#131A24", ...ellip }}>{r.playerName} {r.pickSide} {r.line}</span>
            <span style={{ fontSize: 10.5, color: "#64748b", ...ellip }}>{r.market} · {r.team} vs {r.opponent}</span>
          </div>
          <span style={{ fontWeight: 800, color: "#15803D", whiteSpace: "nowrap" }}>+{Number(r.edge ?? 0).toFixed(1)}%</span>
        </div>
      ))}
      {bigMove && (
        <p style={muted} data-testid="highlight-nfl-bigmove">
          Biggest move: <b style={{ color: "#131A24" }}>{bigMove.away} @ {bigMove.home}</b> — spread {bigMove.openSpread} → {bigMove.currentSpread}, total {bigMove.openTotal} → {bigMove.currentTotal}
          {bigMove.sharpHeadline ? ` · ${bigMove.sharpHeadline}` : ""}
        </p>
      )}
    </div>
  );
}

// ── Data Breakdown ───────────────────────────────────────────────────────────
function DataBreakdownCard() {
  const mods = [...BREAKDOWN_MODULES].sort((a, b) => b.addedOrder - a.addedOrder);
  const newest = mods[0]?.addedOrder;
  return (
    <div style={card} data-testid="highlight-data-breakdown">
      <CardHead testId="highlight-data-breakdown" to="/data-breakdown" title="Data Breakdown"
        icon={<LayoutGrid size={15} style={{ color: "#a855f7" }} />}
        badge={`${mods.length} views`} />
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
        {mods.slice(0, 6).map(m => (
          <Link key={m.id} href={`/data-breakdown?module=${m.id}`}>
            <div data-testid={`highlight-db-tile-${m.id}`} style={{ cursor: "pointer", background: "rgba(168,85,247,0.06)", border: "1px solid rgba(168,85,247,0.14)", borderRadius: 9, padding: "6px 8px", minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <span style={{ fontSize: 9.5, fontWeight: 800, color: "#7c3aed" }}>{m.sport}</span>
                {m.addedOrder === newest && (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 2, fontSize: 9, fontWeight: 800, color: "#15803D" }}><Sparkles size={9} />New</span>
                )}
              </div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#131A24", lineHeight: 1.25, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" as any }}>
                {m.title.replace(/^(MLB|NFL)\s*—\s*/i, "")}
              </div>
            </div>
          </Link>
        ))}
      </div>
      {mods.length > 6 && (
        <Link href="/data-breakdown"><span style={{ fontSize: 11, fontWeight: 700, color: "#3b82f6", cursor: "pointer" }}>See all {mods.length} views →</span></Link>
      )}
    </div>
  );
}

export function TodaysHighlights() {
  return (
    <section data-testid="todays-highlights" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
        <h2 style={{ fontSize: 15, fontWeight: 900, color: "#131A24", margin: 0 }}>Today's Highlights</h2>
        <span style={{ fontSize: 10.5, color: "#94a3b8" }}>Auto-updating</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 8 }}>
        <LineMovementCard />
        <NflCard />
        <BtsCard />
        <DataBreakdownCard />
      </div>
    </section>
  );
}
