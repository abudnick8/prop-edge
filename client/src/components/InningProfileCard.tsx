import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { ChevronDown, ChevronUp, Flame, Shield, ExternalLink } from "lucide-react";

export interface MatchupInningProfileData {
  away: { abbr: string; name: string; color: string; f5RunsPerG: number; bpRunsPerG: number; f5AllowedPerG: number; bpAllowedPerG: number; yrfiTopPct: number; lineupTrafficTier: "High" | "Avg" | "Low"; peakInning: number };
  home: { abbr: string; name: string; color: string; f5RunsPerG: number; bpRunsPerG: number; f5AllowedPerG: number; bpAllowedPerG: number; yrfiBotPct: number; lineupTrafficTier: "High" | "Avg" | "Low"; peakInning: number };
  yrfi: { top1stPct: number; bot1stPct: number; combinedProb: number; lean: "YRFI" | "NRFI" | "PASS"; reason: string };
  f5VsFull: { projectedF5Total: number; projectedLateTotal: number; lean: string };
  innings: Array<{
    inning: number;
    label: string;
    awayRunRate: number;
    homeRunRate: number;
    awayHitRate: number;
    homeHitRate: number;
    awayAllowedByHome: number;
    homeAllowedByAway: number;
    combinedHeat: number;
  }>;
  tags: string[];
  season: number;
}

export function InningProfileCard({
  away,
  home,
  defaultOpen = true,
}: {
  away?: string | null;
  home?: string | null;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const enabled = Boolean(away && home);

  const { data, isLoading } = useQuery<MatchupInningProfileData>({
    queryKey: ["/api/mlb/inning-matchup", away, home],
    queryFn: () =>
      apiRequest(
        "GET",
        `/api/mlb/inning-matchup?away=${encodeURIComponent(away || "")}&home=${encodeURIComponent(home || "")}`,
      ).then(r => {
        if (!r.ok) throw new Error("not found");
        return r.json();
      }),
    enabled,
    staleTime: 30 * 60 * 1000,
    retry: false,
  });

  if (!enabled || isLoading || !data) return null;

  const yrfiColor =
    data.yrfi.lean === "YRFI" ? "#16a34a" : data.yrfi.lean === "NRFI" ? "#2563eb" : "#64748b";
  const yrfiBg =
    data.yrfi.lean === "YRFI" ? "rgba(22,163,74,0.10)" : data.yrfi.lean === "NRFI" ? "rgba(37,99,235,0.10)" : "rgba(100,116,139,0.10)";

  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden" data-testid="inning-profile-card">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-accent/40 transition-colors"
      >
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-bold text-foreground">
            Inning Scoring Profile &amp; 1st-Inning Edge
          </span>
          <span
            className="text-[11px] font-bold px-2 py-0.5 rounded-full"
            style={{ color: yrfiColor, background: yrfiBg }}
          >
            {data.yrfi.lean === "PASS" ? `YRFI ${data.yrfi.combinedProb}%` : `${data.yrfi.lean} · ${data.yrfi.combinedProb}%`}
          </span>
          <span className="text-[11px] text-muted-foreground">
            {data.away.abbr} @ {data.home.abbr} · {data.season} MLB Stats API
          </span>
        </div>
        {open ? <ChevronUp size={16} className="text-muted-foreground" /> : <ChevronDown size={16} className="text-muted-foreground" />}
      </button>

      {open && (
        <div className="px-4 pb-4 pt-2 border-t border-border space-y-3">
          {/* YRFI / NRFI + F5 vs Bullpen summary row */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <div className="rounded-lg border border-border/70 bg-background/60 p-3">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground flex items-center gap-1">
                  <Flame size={12} style={{ color: yrfiColor }} /> 1st-Inning (YRFI / NRFI)
                </span>
                <span className="text-xs font-mono font-bold" style={{ color: yrfiColor }}>
                  {data.yrfi.combinedProb}% YRFI
                </span>
              </div>
              <p className="text-xs text-foreground/90">{data.yrfi.reason}</p>
              <div className="flex items-center gap-3 mt-2 text-[11px] text-muted-foreground font-mono">
                <span>Top 1st ({data.away.abbr}): <strong className="text-foreground">{data.yrfi.top1stPct}%</strong></span>
                <span>Bot 1st ({data.home.abbr}): <strong className="text-foreground">{data.yrfi.bot1stPct}%</strong></span>
              </div>
            </div>

            <div className="rounded-lg border border-border/70 bg-background/60 p-3">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground flex items-center gap-1">
                  <Shield size={12} className="text-amber-600" /> F5 (1–5) vs. Bullpen (6–9)
                </span>
                <span className="text-xs font-mono font-bold text-foreground">
                  F5 {data.f5VsFull.projectedF5Total} · Late {data.f5VsFull.projectedLateTotal}
                </span>
              </div>
              <p className="text-xs text-foreground/90">{data.f5VsFull.lean}</p>
              <div className="flex items-center gap-3 mt-2 text-[11px] text-muted-foreground font-mono">
                <span>{data.away.abbr} BP Allow: <strong className="text-foreground">{data.away.bpAllowedPerG}</strong></span>
                <span>{data.home.abbr} BP Allow: <strong className="text-foreground">{data.home.bpAllowedPerG}</strong></span>
              </div>
            </div>
          </div>

          {/* 9-Inning visual comparison strip */}
          <div>
            <div className="flex items-center justify-between text-[10px] text-muted-foreground mb-1.5">
              <span>Runs per game by inning ({data.away.abbr} top vs. {data.home.abbr} bottom)</span>
              <a
                href={`/#/data-breakdown?team=${data.home.abbr}&view=slate`}
                className="inline-flex items-center gap-1 text-primary font-semibold hover:underline"
              >
                Open in Data Breakdown <ExternalLink size={10} />
              </a>
            </div>
            <div className="grid grid-cols-9 gap-1">
              {data.innings.map(inn => {
                const heatBg =
                  inn.combinedHeat >= 75 ? "rgba(239,68,68,0.16)" :
                  inn.combinedHeat >= 60 ? "rgba(245,158,11,0.14)" :
                  "rgba(100,116,139,0.08)";
                return (
                  <div
                    key={inn.inning}
                    className="rounded-md border border-border/60 p-1.5 text-center"
                    style={{ background: heatBg }}
                    title={`${inn.label}: ${data.away.abbr} ${inn.awayRunRate} R/G (top) · ${data.home.abbr} ${inn.homeRunRate} R/G (bot)`}
                  >
                    <div className="text-[10px] font-bold text-muted-foreground">{inn.label}</div>
                    <div className="text-[11px] font-mono font-semibold text-foreground mt-0.5">{inn.awayRunRate.toFixed(2)}</div>
                    <div className="text-[11px] font-mono font-semibold text-primary">{inn.homeRunRate.toFixed(2)}</div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
