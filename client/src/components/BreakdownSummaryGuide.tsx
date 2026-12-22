import { useState } from "react";
import { BookOpen, Tv, Trophy, TrendingUp, SlidersHorizontal, HelpCircle, Sparkles, ChevronDown, ChevronUp, X } from "lucide-react";

export type AllBreakdownId =
  | "mlb-innings"
  | "nfl-qb-betrayal"
  | "nfl-punter-epa"
  | "mlb-swing-profiles"
  | "mlb-pitch-movement"
  | "mlb-october-shifts"
  | "mlb-postseason-pool"
  | "mlb-luck-meter"
  | "mlb-hr-quality"
  | "mlb-speed-steals"
  | "mlb-swing-take"
  | "mlb-plate-discipline"
  | "nfl-qb-zones"
  | "nfl-rush-direction"
  | "nfl-usage"
  | "nfl-pressure-blitz"
  | "nfl-play-style"
  | "nfl-epa-wp"
  | "mlb-park-factors"
  | "mlb-umpire-zones"
  | "mlb-bullpen-fatigue"
  | "nfl-draft-strategy"
  | "nfl-adp-history"
  | "nhl-parlay-check"
  | "parlay-check";

interface GuideSection {
  title: string;
  overview: string;
  viewsAndFilters: Array<{ name: string; whatItShows: string }>;
  followingSport: string[];
  fantasyUse: string[];
  bettingUse: string[];
  glossary: Array<{ term: string; meaning: string }>;
}

interface LiveInsight {
  scopeBadge: string;
  selectionLabel?: string;
  headline: string;
  fanTakeaway: string;
  fantasyTakeaway: string;
  bettingTakeaway: string;
  keyStats: Array<{ label: string; value: string }>;
}

const ord = (n: number) => {
  if (n === 10) return "Extras";
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

function buildLiveInsight(moduleId: AllBreakdownId, ctx: any): LiveInsight | null {
  if (!ctx) return null;

  // ── 1. MLB — Runs & Hits by Inning ────────────────────────────────────────
  if (moduleId === "mlb-innings" && ctx.data) {
    const d = ctx.data;
    const team = ctx.activeTeam ?? null;
    const gameTypeLabel =
      ctx.gameType === "regular" ? "Regular Season" : ctx.gameType === "postseason" ? "Postseason" : "All Games";
    const splitLabel = ctx.split === "home" ? "Home Only" : ctx.split === "away" ? "Road Only" : "Home + Road";
    const windowLabel = ctx.windowRange === "14d" ? "Last 14 Days" : ctx.windowRange === "30d" ? "Last 30 Days" : "Full Season";

    const selectedInning: number | null = ctx.selectedInning ?? null;

    // Interactive chart click: specific inning selected (either for activeTeam or league-wide)
    if (selectedInning != null) {
      const innLabel = ord(selectedInning);
      if (team) {
        const ti = team.innings?.[String(selectedInning)];
        const runs = ti?.runs ?? 0;
        const hits = ti?.hits ?? 0;
        const scoreFreq = ti?.scoringFreq ?? 0;
        const hitFreq = ti?.hitFreq ?? 0;
        const allowed = ti?.runsAllowed ?? null;
        return {
          scopeBadge: `${d.meta.season} MLB · ${team.name} (${team.abbr}) · ${innLabel} Inning`,
          selectionLabel: `${team.abbr} — ${innLabel} Inning`,
          headline: `In the ${innLabel} inning, ${team.name} produced ${runs.toLocaleString()} runs and ${hits.toLocaleString()} hits — scoring in ${scoreFreq.toFixed(1)}% of frames and recording a hit in ${hitFreq.toFixed(1)}% of frames${allowed != null ? ` (allowing ${allowed} runs defensively)` : ""}.`,
          fanTakeaway: `${team.peakInning === selectedInning ? `The ${innLabel} is ${team.abbr}'s single highest-scoring inning of the entire game.` : `Compare this ${innLabel}-inning output (${runs} R) against ${team.abbr}'s peak frame in the ${ord(team.peakInning)} (${team.peakInningRuns} R).`} ${team.weakestPitchInning === selectedInning ? `Defensively, the ${innLabel} is also ${team.abbr}'s most vulnerable pitching frame.` : ""}`,
          fantasyTakeaway: `With a ${hitFreq.toFixed(1)}% ${innLabel}-inning hit frequency, ${team.abbr} hitters ${hitFreq >= 55 ? "consistently generate baserunners in this frame — a strong spot for Beat the Streak and live DFS rallies." : "produce below-average traffic in this frame compared to their peak innings."}`,
          bettingTakeaway: `${selectedInning === 1 ? `At a ${scoreFreq.toFixed(1)}% 1st-inning scoring rate, ${team.abbr} leans ${scoreFreq >= 30 ? "YRFI (Yes Run First Inning)" : "NRFI (No Run First Inning)"}.` : selectedInning <= 5 ? `Because the ${innLabel} inning falls inside First 5 Innings (F5) markets, ${scoreFreq >= 28 ? "this frame adds upside to F5 Overs and Team Totals." : "this quieter frame supports F5 Unders."}` : `Late-inning (${innLabel}) scoring of ${runs} R (${scoreFreq.toFixed(1)}% score rate) directly impacts Full-Game Overs and live late-inning comeback spots.`}`,
          keyStats: [
            { label: `${innLabel} Inning Runs`, value: `${runs.toLocaleString()} R` },
            { label: `${innLabel} Inning Hits`, value: `${hits.toLocaleString()} H` },
            { label: "Scoring Frequency", value: `${scoreFreq.toFixed(1)}%` },
            { label: "Hit Frequency", value: `${hitFreq.toFixed(1)}%` },
          ],
        };
      }

      const innObj = (d.innings ?? []).find((i: any) => i.inning === selectedInning);
      if (innObj) {
        const rankedTeams = [...(d.teams ?? [])].sort(
          (a: any, b: any) => (b.innings?.[String(selectedInning)]?.runs ?? 0) - (a.innings?.[String(selectedInning)]?.runs ?? 0),
        );
        const topT = rankedTeams[0];
        const lowT = rankedTeams[rankedTeams.length - 1];
        const topRuns = innObj.topRuns ?? 0;
        const botRuns = innObj.botRuns ?? 0;
        const avgPerGame = d.meta.totalGames > 0 ? (innObj.runs / d.meta.totalGames).toFixed(2) : "—";
        return {
          scopeBadge: `${d.meta.season} MLB · ${innLabel} Inning Breakdown · ${gameTypeLabel} · ${splitLabel}`,
          selectionLabel: `${innLabel} Inning (Chart Bar)`,
          headline: `In the ${innLabel} inning across ${d.meta.totalGames.toLocaleString()} games, MLB teams scored ${innObj.runs.toLocaleString()} runs (${avgPerGame} R/game) and ${innObj.hits.toLocaleString()} hits, with a ${innObj.scoringFreq.toFixed(1)}% scoring rate and ${innObj.hitFreq.toFixed(1)}% hit rate.`,
          fanTakeaway: `Top vs. Bottom split in the ${innLabel}: Road bats scored ${topRuns.toLocaleString()} runs while Home bats scored ${botRuns.toLocaleString()} runs. ${topT ? `${topT.name} (${topT.innings?.[String(selectedInning)]?.runs ?? 0} R)` : "Top offenses"} led MLB in the ${innLabel}, while ${lowT ? `${lowT.name} (${lowT.innings?.[String(selectedInning)]?.runs ?? 0} R)` : "slower lineups"} scored the fewest.`,
          fantasyTakeaway: `A ${innObj.hitFreq.toFixed(1)}% hit frequency means ${innObj.hitFreq >= 55 ? "this is one of the highest-traffic frames in baseball — prime for stacking top-of-the-order bats." : "pitchers hold a relative edge in this frame compared to peak early/middle innings."} Target ${rankedTeams.slice(0, 3).map((t: any) => t.abbr).join(", ")} for ${innLabel}-inning offense.`,
          bettingTakeaway: `${selectedInning === 1 ? `League-wide 1st-inning scoring is ${innObj.scoringFreq.toFixed(1)}% per half-inning — pair fast-starting clubs (${topT?.abbr ?? "top YRFI"}) for YRFI or slow starters (${lowT?.abbr ?? "low YRFI"}) for NRFI.` : selectedInning <= 5 ? `With ${avgPerGame} runs/game in the ${innLabel}, this frame is a key driver of First 5 Innings (F5) totals — especially when starting pitchers face a lineup a second time.` : `Late-inning bullpen matchups in the ${innLabel} average ${avgPerGame} runs/game (${innObj.scoringFreq.toFixed(1)}% scoring rate) — watch live Unders when elite high-leverage arms enter.`}`,
          keyStats: [
            { label: `${innLabel} Total Runs`, value: `${innObj.runs.toLocaleString()} (${avgPerGame}/G)` },
            { label: "Top vs. Bottom", value: `${topRuns.toLocaleString()} vs ${botRuns.toLocaleString()} R` },
            { label: "Score / Hit Rate", value: `${innObj.scoringFreq.toFixed(1)}% · ${innObj.hitFreq.toFixed(1)}%` },
            { label: `#1 Team in ${innLabel}`, value: topT ? `${topT.abbr} (${topT.innings?.[String(selectedInning)]?.runs ?? 0} R)` : "—" },
          ],
        };
      }
    }

    if (team) {
      const inn1 = team.innings?.["1"];
      const lateRuns = ["7", "8", "9"].reduce((s: number, k: string) => s + (team.innings?.[k]?.runs ?? 0), 0);
      const earlyRuns = ["1", "2", "3"].reduce((s: number, k: string) => s + (team.innings?.[k]?.runs ?? 0), 0);
      const lateShare = team.totalRuns > 0 ? ((lateRuns / team.totalRuns) * 100).toFixed(1) : "0.0";
      const earlyShare = team.totalRuns > 0 ? ((earlyRuns / team.totalRuns) * 100).toFixed(1) : "0.0";
      return {
        scopeBadge: `${d.meta.season} MLB · ${team.name} (${team.abbr}) · ${gameTypeLabel} · ${splitLabel}`,
        headline: `${team.name} scored ${team.totalRuns.toLocaleString()} runs and ${team.totalHits.toLocaleString()} hits, peaking in the ${ord(team.peakInning)} inning (${team.peakInningRuns} runs) with a ${team.yrfiOverallPct.toFixed(1)}% 1st-inning scoring rate.`,
        fanTakeaway: `Watch the ${ord(team.peakInning)} inning for ${team.abbr} — that is their loudest frame (${team.peakInningRuns} runs), while innings 1–3 account for ${earlyShare}% of their offense and innings 7–9 account for ${lateShare}%. Defensively, their pitching gives up the most damage in the ${ord(team.weakestPitchInning)} inning.`,
        fantasyTakeaway: `${team.abbr} carries a ${team.lineupTrafficTier} Lineup Traffic rating (${team.totalHits.toLocaleString()} total hits; ${inn1 ? inn1.hitFreq.toFixed(1) : "—"}% 1st-inning hit frequency). ${team.lineupTrafficTier === "High" ? "Strong Beat the Streak and DFS stack foundation — their hitters consistently reach base." : "Be selective with DFS stacks and prioritize matchups against weak opposing bullpens."}`,
        bettingTakeaway: `At a ${team.yrfiOverallPct.toFixed(1)}% 1st-inning scoring rate, ${team.abbr} leans ${team.yrfiOverallPct >= 30 ? "YRFI (Yes Run First Inning)" : "NRFI (No Run First Inning)"} when paired with a similar opponent. Because their pitching is most vulnerable in the ${ord(team.weakestPitchInning)} inning, ${team.weakestPitchInning <= 5 ? "First 5 Innings (F5) opponents' team totals" : "Full-Game Overs / live late-inning plays"} are the sharpest angle.`,
        keyStats: [
          { label: "Total Runs / Hits", value: `${team.totalRuns.toLocaleString()} R · ${team.totalHits.toLocaleString()} H` },
          { label: "Peak Offensive Frame", value: `${ord(team.peakInning)} (${team.peakInningRuns} R)` },
          { label: "1st-Inning Score %", value: `${team.yrfiOverallPct.toFixed(1)}%` },
          { label: "Weakest Pitch Frame", value: ord(team.weakestPitchInning) },
        ],
      };
    }

    const innings: any[] = d.innings ?? [];
    const inn1 = innings.find(i => i.inning === 1);
    const top = d.highlights?.topInning;
    const quiet = d.highlights?.quietInning;
    const topTeams = [...(d.teams ?? [])].sort((a, b) => b.totalRuns - a.totalRuns);
    const topYrfiTeams = [...(d.teams ?? [])].sort((a, b) => b.yrfiOverallPct - a.yrfiOverallPct);
    const bestOff = topTeams[0];
    const bestYrfi = topYrfiTeams[0];
    const lowestYrfi = topYrfiTeams[topYrfiTeams.length - 1];
    const topHalfRuns = innings.slice(0, 9).reduce((s, i) => s + (i.topRuns ?? 0), 0);
    const botHalfRuns = innings.slice(0, 9).reduce((s, i) => s + (i.botRuns ?? 0), 0);

    return {
      scopeBadge: `${d.meta.season} MLB · ${ctx.division && ctx.division !== "All" ? ctx.division : "League-Wide Default"} · ${gameTypeLabel} · ${windowLabel} · ${splitLabel}`,
      headline: `Across ${d.meta.totalGames.toLocaleString()} games (${d.meta.totalRuns.toLocaleString()} runs, ${d.meta.totalHits.toLocaleString()} hits), the ${top?.label ?? "1st"} inning is the highest-scoring frame (${top?.runs?.toLocaleString() ?? "—"} runs) while the ${quiet?.label ?? "9th"} inning is the quietest (${quiet?.runs?.toLocaleString() ?? "—"} runs).`,
      fanTakeaway: `Baseball's biggest scoring burst happens right out of the gate: the ${top?.label ?? "1st"} inning leads MLB with ${top?.runs?.toLocaleString() ?? "—"} runs (${inn1 ? inn1.scoringFreq.toFixed(1) : "—"}% of 1st innings produce a run), while ${bestOff ? `${bestOff.name} (${bestOff.totalRuns} R)` : "top offenses"} lead the league in total scoring. Road bats (Top: ${topHalfRuns.toLocaleString()} R) vs. Home bats (Bottom: ${botHalfRuns.toLocaleString()} R) show how much late-inning skip-bottoms shape raw totals.`,
      fantasyTakeaway: `Hitters get their highest-probability hit chances early (${inn1 ? `${inn1.hitFreq.toFixed(1)}%` : "—"} hit rate in the 1st inning). For Beat the Streak and DFS stacks, start with high-traffic lineups like ${topTeams.slice(0, 3).map(t => `${t.abbr} (${t.totalHits} H)`).join(", ")} — click any team card in Season Explorer to see its exact peak innings.`,
      bettingTakeaway: `League-wide 1st-inning scoring sits at ${inn1 ? `${inn1.scoringFreq.toFixed(1)}%` : "—"} per half-inning. For YRFI spots, look toward fast-starting clubs like ${bestYrfi ? `${bestYrfi.abbr} (${bestYrfi.yrfiOverallPct.toFixed(1)}%)` : "top YRFI teams"}; for NRFI spots, target slower-starting teams like ${lowestYrfi ? `${lowestYrfi.abbr} (${lowestYrfi.yrfiOverallPct.toFixed(1)}%)` : "low YRFI clubs"} or check Today's Slate Matrix for combined matchup tags.`,
      keyStats: [
        { label: "Games Analyzed", value: d.meta.totalGames.toLocaleString() },
        { label: "Highest-Scoring Inning", value: `${top?.label ?? "—"} (${top?.runs?.toLocaleString() ?? "—"} R)` },
        { label: "1st-Inn Score / Hit %", value: inn1 ? `${inn1.scoringFreq.toFixed(1)}% / ${inn1.hitFreq.toFixed(1)}%` : "—" },
        { label: "Top Scoring Club", value: bestOff ? `${bestOff.abbr} (${bestOff.totalRuns} R)` : "—" },
      ],
    };
  }

  // ── 2. NFL — QB Betrayal Index ────────────────────────────────────────────
  if (moduleId === "nfl-qb-betrayal" && ctx.data) {
    const d = ctx.data;
    const qbs: any[] = d.players ?? d.qbs ?? [];
    const qbName = (q: any) => q?.player ?? q?.name ?? "—";

    // Interactive chart click: specific QB selected on scatter plot
    if (ctx.selectedQb) {
      const q = ctx.selectedQb;
      const epa = Number(q.qbEpaPerDropback ?? 0);
      const defEpa = Number(q.defEpaPerGame ?? 0);
      const bi = Number(q.betrayalIndex ?? 0);
      const quadrant =
        epa >= 0 && defEpa > 0
          ? "Betrayed Star"
          : epa >= 0 && defEpa <= 0
            ? "Elite Contender"
            : epa < 0 && defEpa <= 0
              ? "Carried by Defense"
              : "Struggling Team";
      return {
        scopeBadge: `${d.season} NFL · ${qbName(q)} (${q.team}) · ${quadrant}`,
        selectionLabel: `${qbName(q)} (${q.team})`,
        headline: `${qbName(q)} (${q.team}) sits in the ${quadrant} quadrant with ${epa >= 0 ? "+" : ""}${epa.toFixed(3)} QB EPA/dropback, ${defEpa >= 0 ? "+" : ""}${defEpa.toFixed(1)} defensive EPA allowed/game, and a ${bi >= 0 ? "+" : ""}${bi.toFixed(1)} Betrayal Index across ${q.dropbacks ?? "—"} dropbacks.`,
        fanTakeaway: `${bi >= 4 ? `${qbName(q)} is playing well above his team's defensive support — his defense surrenders ${defEpa >= 0 ? `+${defEpa.toFixed(1)}` : defEpa.toFixed(1)} EPA/game, forcing him to carry the scoreboard.` : bi <= -4 ? `${qbName(q)} benefits from a top-tier defense (${defEpa.toFixed(1)} EPA/game allowed), taking pressure off the passing game.` : `${qbName(q)} gets roughly balanced offensive-to-defensive support (${bi >= 0 ? "+" : ""}${bi.toFixed(1)} index).`}`,
        fantasyTakeaway: `${bi >= 3 ? `High-volume passing script alert: ${q.team}'s defense keeps ${qbName(q)} throwing late, boosting passing yards, attempts, and WR/TE stacking upside.` : `Expect more balanced or run-heavy scripts for ${qbName(q)} when ${q.team} holds a lead — target efficiency props rather than raw passing volume.`}`,
        bettingTakeaway: `${bi >= 4 ? `Games featuring ${q.team} lean toward Game Overs and ${qbName(q)} Passing Yards/Attempts Overs because the defense struggles to get stops.` : bi <= -4 && epa < 0 ? `${q.team} is a classic 'Carried by Defense' fade candidate when laying points against efficient opposing offenses.` : `Compare ${qbName(q)}'s ${epa >= 0 ? "+" : ""}${epa.toFixed(3)} EPA/dropback against the opposing defense's pass EPA to find spread value.`}`,
        keyStats: [
          { label: "QB EPA / Dropback", value: `${epa >= 0 ? "+" : ""}${epa.toFixed(3)}` },
          { label: "Def EPA Allowed/G", value: `${defEpa >= 0 ? "+" : ""}${defEpa.toFixed(1)}` },
          { label: "Betrayal Index", value: `${bi >= 0 ? "+" : ""}${bi.toFixed(1)}` },
          { label: "Quadrant / Dropbacks", value: `${quadrant} (${q.dropbacks ?? "—"})` },
        ],
      };
    }

    const mostBetrayed = d.summary?.mostBetrayed ?? qbs[0];
    const mostSupported = d.summary?.mostSupported ?? qbs[qbs.length - 1];
    const severelyBetrayed = qbs.filter(q => (q.tier ?? q.betrayalTier) === "Severely Betrayed").slice(0, 3);
    const carried = qbs.filter(q => (q.tier ?? q.betrayalTier) === "Carried by Defense").slice(0, 3);
    return {
      scopeBadge: `${d.season} NFL · ${d.summary?.totalQbs ?? qbs.length} Qualified QBs (60+ Dropbacks)`,
      headline: mostBetrayed
        ? `${qbName(mostBetrayed)} (${mostBetrayed.team}) is currently the most betrayed QB in the NFL (Betrayal Index +${mostBetrayed.betrayalIndex}), while ${qbName(mostSupported)} (${mostSupported?.team ?? "—"}) gets the strongest defensive support (Index ${mostSupported?.betrayalIndex ?? "—"}).`
        : `Analyzing ${d.summary?.totalQbs ?? qbs.length} qualified NFL quarterbacks in ${d.season}.`,
      fanTakeaway: `Don't judge QB play by team record alone: ${mostBetrayed ? `${qbName(mostBetrayed)} (${mostBetrayed.team})` : "top betrayed QBs"} carries one of the heaviest offensive loads with minimal defensive help, while ${mostSupported ? `${qbName(mostSupported)} (${mostSupported.team})` : "defense-supported QBs"} enjoys top-tier defensive cushioning.`,
      fantasyTakeaway: `Prioritize passing stacks around 'Severely Betrayed' QBs (${severelyBetrayed.length ? severelyBetrayed.map(q => `${qbName(q)} (${q.team})`).join(", ") : qbName(mostBetrayed)}) — leaky defenses keep them throwing deep into the 4th quarter. Temper expectations on 'Carried by Defense' passers (${carried.length ? carried.map(q => qbName(q)).join(", ") : qbName(mostSupported)}) who face conservative game scripts.`,
      bettingTakeaway: `Games featuring ${severelyBetrayed.length ? severelyBetrayed.slice(0, 2).map(q => q.team).join(" or ") : mostBetrayed?.team ?? "Severely Betrayed teams"} naturally push toward Game Overs and QB Passing-Attempts/Yards Overs. Teams in the 'Carried by Defense' tier with negative QB EPA are prime spread-fade candidates against efficient offenses.`,
      keyStats: [
        { label: "Most Betrayed QB", value: mostBetrayed ? `${qbName(mostBetrayed)} (${mostBetrayed.team})` : "—" },
        { label: "Most Supported QB", value: mostSupported ? `${qbName(mostSupported)} (${mostSupported.team})` : "—" },
        { label: "Qualified QBs", value: String(d.summary?.totalQbs ?? qbs.length) },
        { label: "League Avg Pass EPA", value: d.summary?.avgPassEpaPerPlay != null ? `${d.summary.avgPassEpaPerPlay >= 0 ? "+" : ""}${d.summary.avgPassEpaPerPlay}` : "—" },
      ],
    };
  }

  // ── 3. NFL — Punter Field Position & EPA ──────────────────────────────────
  if (moduleId === "nfl-punter-epa" && ctx.data) {
    const d = ctx.data;
    const punters: any[] = d.rows ?? d.punters ?? d.players ?? [];
    const pName = (p: any) => p?.player ?? p?.name ?? "—";
    const leagueStart = Number(d.summary?.avgOppStartYardline ?? d.summary?.leagueAvgStartYl ?? 27.0);

    // Interactive chart click: specific punter selected on Field Position vs Punt EPA chart
    if (ctx.selectedPunter) {
      const p = ctx.selectedPunter;
      const totEpa = Number(p.puntEpaTotal ?? p.totalEpa ?? 0);
      const epaPer = Number(p.puntEpaPerPunt ?? 0);
      const oppYl = Number(p.avgOppStartYardline ?? leagueStart);
      const i20 = Number(p.inside20Pct ?? 0);
      const tb = Number(p.touchbackPct ?? 0);
      const oppTd = Number(p.oppTdRateAfterPunt ?? p.oppTdPct ?? 0);
      const ylDiff = +(leagueStart - oppYl).toFixed(1); // positive = pins deeper than league avg
      return {
        scopeBadge: `${d.season} NFL · ${pName(p)} (${p.team}) · ${p.tier ?? "Punter"}`,
        selectionLabel: `${pName(p)} (${p.team})`,
        headline: `${pName(p)} (${p.team}) has generated ${totEpa >= 0 ? "+" : ""}${totEpa.toFixed(2)} Total Punt EPA (${epaPer >= 0 ? "+" : ""}${epaPer.toFixed(3)}/punt across ${p.punts} punts), forcing opponents to start at their Own ${oppYl.toFixed(1)} (${ylDiff >= 0 ? `${ylDiff} yds deeper` : `${Math.abs(ylDiff)} yds shorter`} than the Own ${leagueStart.toFixed(1)} league average).`,
        fanTakeaway: `${pName(p)} pins ${i20.toFixed(1)}% of punts Inside the 20 with a ${tb.toFixed(1)}% touchback rate and ${Number(p.avgKickYards ?? 0).toFixed(1)}-yard average kick. Opposing offenses score touchdowns on ${oppTd.toFixed(1)}% of drives following his punts.`,
        fantasyTakeaway: `${totEpa >= 4 ? `Strong tiebreaker boost for ${p.team} Fantasy D/ST: ${pName(p)}'s field-flipping (${i20.toFixed(1)}% I20, Own ${oppYl.toFixed(1)} start) forces opposing offenses into longer drives and more 3rd-and-long sack/turnover spots.` : `Neutral-to-negative field-position support for ${p.team} D/ST (${totEpa >= 0 ? "+" : ""}${totEpa.toFixed(2)} Punt EPA, Own ${oppYl.toFixed(1)} opp start) — rely on defensive pass-rush and matchup rather than special teams.`}`,
        bettingTakeaway: `${totEpa >= 4 && oppYl <= leagueStart ? `Elite field-position weapon: ${p.team} opponents start backed up (Own ${oppYl.toFixed(1)}) and score TDs on ${oppTd.toFixed(1)}% of post-punt drives — a subtle tailwind for Game Unders and ${p.team} as a tight-spread underdog.` : `With opponents starting at Own ${oppYl.toFixed(1)} and scoring TDs on ${oppTd.toFixed(1)}% of post-punt drives, ${p.team} does not gain a hidden field-position Under edge from punting.`}`,
        keyStats: [
          { label: "Total / Per-Punt EPA", value: `${totEpa >= 0 ? "+" : ""}${totEpa.toFixed(2)} (${epaPer >= 0 ? "+" : ""}${epaPer.toFixed(3)})` },
          { label: "Opp Start YL", value: `Own ${oppYl.toFixed(1)} (Avg ${leagueStart.toFixed(1)})` },
          { label: "Inside-20 / TB%", value: `${i20.toFixed(1)}% I20 · ${tb.toFixed(1)}% TB` },
          { label: "Opp TD% After Punt", value: `${oppTd.toFixed(1)}% (${p.punts} punts)` },
        ],
      };
    }

    const topP = d.summary?.topEpaPunter ?? d.summary?.topPunter ?? punters[0];
    const bottomP = punters[punters.length - 1];
    const elites = punters.filter(p => (p.tier ?? p.weaponTier) === "Elite Weapon").slice(0, 3);
    return {
      scopeBadge: `${d.season} NFL · ${d.summary?.totalPunters ?? punters.length} Qualified Punters (${(d.summary?.totalPunts ?? 0).toLocaleString()} Punts)`,
      headline: topP
        ? `${pName(topP)} (${topP.team}) leads the NFL at +${topP.totalEpa ?? topP.totalPuntEpa} total Punt EPA (${topP.inside20Pct ?? "—"}% Inside-20, forcing opponents to start at their own ${topP.avgOppStartYardline ?? topP.avgOppStartYl ?? "—"}-yard line vs. league average Own ${leagueStart ?? "—"}).`
        : `Analyzing ${d.summary?.totalPunters ?? punters.length} qualified NFL punters.`,
      fanTakeaway: `Field position is the hidden third of football: ${topP ? `${pName(topP)} (${topP.team})` : "top punters"} consistently flips the field so opposing offenses score TDs on just ${topP?.oppTdPct ?? "—"}% of drives after punts${bottomP?.oppTdPct != null ? `, compared to ${bottomP.oppTdPct}% against ${bottomP.team}` : ""}.`,
      fantasyTakeaway: `When streaming Fantasy D/STs, give a tiebreaker boost to defenses backed by Elite Weapon punters (${elites.length ? elites.map(p => `${p.team} (${pName(p)})`).join(", ") : `${topP?.team ?? "top"} (${pName(topP)})`}) — long fields create more 3rd-and-long sacks and turnovers.`,
      bettingTakeaway: `When two Elite Weapon punters (${elites.length >= 2 ? elites.slice(0, 2).map(p => p.team).join(" vs. ") : topP?.team ?? "top field-position units"}) meet, expect longer drives and fewer red-zone trips — a subtle tailwind for Game Unders and tight-spread underdogs.`,
      keyStats: [
        { label: "#1 EPA Punter", value: topP ? `${pName(topP)} (${topP.team})` : "—" },
        { label: "Top Punt EPA", value: topP ? `+${topP.totalEpa ?? topP.totalPuntEpa}` : "—" },
        { label: "League Avg Opp Start", value: leagueStart ? `Own ${leagueStart} YL` : "—" },
        { label: "Total Punts Tracked", value: (d.summary?.totalPunts ?? 0).toLocaleString() },
      ],
    };
  }

  // ── 4. MLB — Hitter Swing Profiles ────────────────────────────────────────
  if (moduleId === "mlb-swing-profiles" && ctx.data) {
    const d = ctx.data;
    const hitters: any[] = d.hitters ?? [];

    // Interactive chart click: specific hitter selected on Bat Speed vs Swing Length scatter plot
    if (ctx.selectedHitter) {
      const h = ctx.selectedHitter;
      const spd = Number(h.batSpeed ?? h.avgBatSpeed ?? 0);
      const len = Number(h.swingLength ?? 0);
      const sq = h.squaredUpPct != null ? Number(h.squaredUpPct) : null;
      const blast = h.blastPct != null ? Number(h.blastPct) : null;
      const whiff = h.whiffPct != null ? Number(h.whiffPct) : null;
      const avgSpd = Number(d.summary?.avgBatSpeed ?? 71.5);
      const avgLen = Number(d.summary?.avgSwingLength ?? 7.3);
      return {
        scopeBadge: `${d.season} MLB Statcast · ${h.name} · ${h.archetype ?? "Swing Profile"}`,
        selectionLabel: `${h.name} (${h.archetype ?? "Batter"})`,
        headline: `${h.name} profiles as a ${h.archetype ?? "qualified"} hitter with ${spd.toFixed(1)} mph bat speed (${spd >= avgSpd ? `+${(spd - avgSpd).toFixed(1)}` : (spd - avgSpd).toFixed(1)} vs MLB avg) and a ${len.toFixed(1)} ft swing length (${len <= avgLen ? `${(len - avgLen).toFixed(1)} ft shorter/more compact` : `+${(len - avgLen).toFixed(1)} ft longer`}).`,
        fanTakeaway: `${h.archetype === "Compact Whip" ? `${h.name} combines above-average bat speed with a short, explosive path — one of the hardest swing profiles in baseball to beat with velocity.` : h.archetype === "Power Lever" ? `${h.name} generates thunder through a longer lever (${len.toFixed(1)} ft) and ${spd.toFixed(1)} mph speed, trading extra swing-and-miss for game-changing power.` : h.archetype === "Contact Precision" ? `${h.name} prioritizes a short, controlled barrel (${len.toFixed(1)} ft) to put balls in play and avoid strikeouts.` : `${h.name} carries a balanced swing path (${spd.toFixed(1)} mph, ${len.toFixed(1)} ft).`}`,
        fantasyTakeaway: `${blast != null && blast >= 15 ? `Elite ${blast.toFixed(1)}% Blast rate makes ${h.name} a prime Home Run & ISO upside play in DFS.` : sq != null && sq >= 30 ? `High ${sq.toFixed(1)}% Squared-Up rate gives ${h.name} a strong Beat the Streak and batting-average floor.` : `Monitor matchup handedness for ${h.name}${whiff != null ? ` (${whiff.toFixed(1)}% whiff rate)` : ""}.`}`,
        bettingTakeaway: `${blast != null && blast >= 14 ? `Target ${h.name} Total Bases and Home Run Overs against pitch-to-contact starters.` : len >= 7.6 ? `With a ${len.toFixed(1)} ft swing length, ${h.name} is vulnerable to high-IVB fastballs up in the zone — check Hitter Strikeout Overs against high-whiff arms.` : `With a compact ${len.toFixed(1)} ft path${sq != null ? ` and ${sq.toFixed(1)}% squared-up rate` : ""}, ${h.name} is a stronger 1+ Hit / Hits+Runs+RBIs candidate than a K-Over fade.`}`,
        keyStats: [
          { label: "Bat Speed", value: `${spd.toFixed(1)} mph` },
          { label: "Swing Length", value: `${len.toFixed(1)} ft` },
          { label: "Squared-Up / Blast", value: `${sq != null ? `${sq.toFixed(1)}%` : "—"} · ${blast != null ? `${blast.toFixed(1)}%` : "—"}` },
          { label: "Archetype / Whiff", value: `${h.archetype ?? "—"}${whiff != null ? ` (${whiff.toFixed(1)}%)` : ""}` },
        ],
      };
    }

    const fastest = d.summary?.fastestSwing ?? d.summary?.fastestBat ?? hitters[0];
    const topBlast = d.summary?.topBlast ?? d.summary?.highestBlast ?? hitters[0];
    const activeArchetype = ctx.archetype && ctx.archetype !== "All" ? ctx.archetype : null;
    const filtered = activeArchetype ? hitters.filter(h => h.archetype === activeArchetype) : hitters;
    const topContact = [...filtered].sort((a, b) => (a.whiffPct ?? 99) - (b.whiffPct ?? 99))[0];
    const fastSpeed = fastest?.batSpeed ?? fastest?.avgBatSpeed;
    return {
      scopeBadge: `${d.season} MLB Statcast · ${activeArchetype ? `${activeArchetype} Filter (${filtered.length} Hitters)` : `All ${d.summary?.totalHitters ?? hitters.length} Qualified Hitters`}`,
      headline: fastest
        ? `${fastest.name} leads MLB in bat speed (${fastSpeed} mph), while ${topBlast?.name ?? "—"} leads in Blast % (${topBlast?.blastPct ?? "—"}% fast + squared-up swings). League average sits at ${d.summary?.avgBatSpeed ?? "—"} mph bat speed and ${d.summary?.avgSwingLength ?? "—"} ft swing length.`
        : `Analyzing ${hitters.length} qualified MLB hitters.`,
      fanTakeaway: `Bat tracking shows how hitters create damage differently: ${topBlast ? `${topBlast.name} (${topBlast.archetype ?? "Power"})` : "elite hitters"} pairs speed with barrel precision, whereas ${topContact ? `${topContact.name} (${topContact.whiffPct}% whiff)` : "contact hitters"} wins with a short, disciplined path.`,
      fantasyTakeaway: `For high-floor Beat the Streak picks, target low-whiff Contact Precision & Compact Whip bats like ${topContact ? `${topContact.name} (${topContact.whiffPct}% whiff, ${topContact.squaredUpPct}% squared-up)` : "low-whiff hitters"}. For Home Run / ISO upside, prioritize high Blast % leaders like ${topBlast ? `${topBlast.name} (${topBlast.blastPct}%)` : "top Blast % bats"}.`,
      bettingTakeaway: `Target Total Bases & HR Overs on high-Blast % hitters (${topBlast ? topBlast.name : "top Blast %"}, ${fastest ? fastest.name : "top Bat Speed"}). For Hitter Strikeout Overs, look at Power Levers with long swing lengths (>7.5 ft) facing high-IVB fastball pitchers.`,
      keyStats: [
        { label: "Fastest Bat Speed", value: fastest ? `${fastest.name} (${fastSpeed} mph)` : "—" },
        { label: "Top Blast %", value: topBlast ? `${topBlast.name} (${topBlast.blastPct}%)` : "—" },
        { label: "Lowest Whiff (View)", value: topContact ? `${topContact.name} (${topContact.whiffPct}%)` : "—" },
        { label: "League Avg Speed/Len", value: `${d.summary?.avgBatSpeed ?? "—"} mph · ${d.summary?.avgSwingLength ?? "—"} ft` },
      ],
    };
  }

  // ── 5. MLB — Pitcher Movement Fingerprints ────────────────────────────────
  if (moduleId === "mlb-pitch-movement" && ctx.data) {
    const d = ctx.data;
    const active = ctx.activePitcher ?? d.pitchers?.[0];

    // Interactive chart click: specific pitch bubble clicked in Movement Plot
    if (active && ctx.selectedPitch) {
      const pt = ctx.selectedPitch;
      const diffZ = Number(pt.diffZ ?? 0);
      const diffX = Number(pt.diffX ?? 0);
      const ivb = Number(pt.ivb ?? 0);
      const hb = Number(pt.horizBreak ?? 0);
      return {
        scopeBadge: `${d.season} MLB Statcast · ${active.name} (${active.team}) · ${pt.pitchName}`,
        selectionLabel: `${active.name} — ${pt.pitchName} (${pt.pitchType})`,
        headline: `${active.name}'s ${pt.pitchName} (${pt.pitchType}) is thrown ${pt.usagePct.toFixed(1)}% of the time at ${pt.avgSpeed.toFixed(1)} mph, with ${ivb >= 0 ? "+" : ""}${ivb}" induced vertical break (${diffZ >= 0 ? "+" : ""}${diffZ}" vs MLB avg) and ${hb >= 0 ? "+" : ""}${hb}" horizontal break (${diffX >= 0 ? "+" : ""}${diffX}" vs MLB avg).`,
        fanTakeaway: `${Math.abs(diffZ) >= 2 || Math.abs(diffX) >= 2 ? `Outlier movement alert: this ${pt.pitchName} breaks significantly more than the average MLB ${pt.pitchName}, making it one of ${active.name}'s signature weapons.` : `This ${pt.pitchName} sits close to MLB average movement, relying on tunneling off ${active.name}'s ${active.arsenalScore}" overall arsenal spread and command.`}`,
        fantasyTakeaway: `${ivb >= 16 || Math.abs(hb) >= 14 ? `High-whiff shape (${ivb >= 16 ? "elite carry up in the zone" : "sharp horizontal sweep"}) boosts ${active.name}'s strikeout ceiling in DFS and season-long formats.` : `Solid pitch-mix piece at ${pt.usagePct.toFixed(1)}% usage — look for ${active.name} to use it to induce weak contact and pitch deeper into games.`}`,
        bettingTakeaway: `${ivb >= 16 && diffZ >= 1.5 ? `High-carry fastball/heater shape (+${ivb}" IVB) pairs especially well for Pitcher Strikeout Overs against Power Lever lineups with long swing lengths (>7.5 ft).` : Math.abs(hb) >= 14 ? `Wide horizontal sweep (${hb >= 0 ? "+" : ""}${hb}" HB) creates platoon advantages for K-prop Overs and NRFI spots against same-handed hitters.` : `Check how ${active.name}'s ${pt.pitchName} (${pt.avgSpeed.toFixed(1)} mph) plays off his other ${active.pitchCount - 1} offerings when evaluating Strikeout & Outs Recorded props.`}`,
        keyStats: [
          { label: "Pitch / Usage", value: `${pt.pitchName} (${pt.usagePct.toFixed(1)}%)` },
          { label: "Avg Velocity", value: `${pt.avgSpeed.toFixed(1)} mph` },
          { label: "Vertical Break (IVB)", value: `${ivb >= 0 ? "+" : ""}${ivb}" (${diffZ >= 0 ? "+" : ""}${diffZ}" vs avg)` },
          { label: "Horizontal Break (HB)", value: `${hb >= 0 ? "+" : ""}${hb}" (${diffX >= 0 ? "+" : ""}${diffX}" vs avg)` },
        ],
      };
    }

    const widest = d.summary?.widestArsenal;
    const hardest = d.summary?.hardestPitch;
    const primary = active?.pitches?.[0];
    return {
      scopeBadge: `${d.season} MLB Statcast · ${active ? `${active.name} (${active.team} · ${active.hand}HP)` : `${d.summary?.totalPitchers ?? 0} Pitchers`}`,
      headline: active
        ? `Currently inspecting ${active.name} (${active.team}, ${active.hand}HP): ${active.pitchCount}-pitch arsenal with ${active.arsenalScore}" total movement spread and ${active.maxVelo} mph peak velocity${primary ? `, led by his ${primary.pitchName} (${primary.usagePct}% usage, ${primary.avgSpeed} mph)` : ""}.`
        : `League-wide movement data across ${d.summary?.totalPitchers ?? 0} pitchers.`,
      fanTakeaway: `${widest ? `${widest.name} (${widest.team}) owns MLB's widest movement spread (${widest.arsenalScore}")` : "Top arsenals separate pitches vertically and horizontally"}, while ${hardest ? `${hardest.name} throws the hardest qualified pitch (${hardest.avgSpeed} mph ${hardest.pitchName})` : "velocity leaders dominate up in the zone"}. ${active ? `${active.name}'s ${active.arsenalScore}" spread shows how much his pitches diverge from the same release point.` : ""}`,
      fantasyTakeaway: `${active ? `${active.name}'s ${active.pitchCount}-pitch mix (${active.arsenalScore}" spread)` : "Wide-spread arsenals"} ${active && active.arsenalScore >= 32 ? "gives him strong strikeout and innings stability even when velocity fluctuates." : "relies heavily on locating his primary pitch — check opposing lineup whiff rates before starting."}`,
      bettingTakeaway: `For Pitcher Strikeout Overs and NRFI spots, target arms with wide Arsenal Spread (35"+) or primary pitches moving +2" more than MLB average. ${primary ? `Check ${active.name}'s ${primary.pitchName} (${primary.ivb}" IVB, ${primary.horizBreak}" HB) against the opposing lineup's swing length.` : ""}`,
      keyStats: [
        { label: "Selected Pitcher", value: active ? `${active.name} (${active.team})` : "—" },
        { label: "Arsenal Spread", value: active ? `${active.arsenalScore}" (${active.pitchCount} pitches)` : "—" },
        { label: "MLB Widest Arsenal", value: widest ? `${widest.name} (${widest.arsenalScore}")` : "—" },
        { label: "Hardest Pitch", value: hardest ? `${hardest.name} (${hardest.avgSpeed} mph)` : "—" },
      ],
    };
  }

  // ── 6. MLB — October Shifts ───────────────────────────────────────────────
  if (moduleId === "mlb-october-shifts" && ctx.data) {
    const d = ctx.data;
    const s = d.summary ?? {};
    const opsDelta = s.leagueOpsShift ?? 0;
    const eraDelta = s.leagueEraShift ?? 0;
    const riser = s.biggestRiser ?? s.topRiser;
    const faller = s.biggestFaller ?? s.topFaller;
    const hitCount = (d.hitters ?? []).length;
    const pitCount = (d.pitchers ?? []).length;
    return {
      scopeBadge: `${d.season} MLB · Regular Season vs. Postseason (${hitCount} Hitters · ${pitCount} Pitchers)`,
      headline: `In ${d.season} October baseball, league-wide hitter OPS shifted ${opsDelta >= 0 ? "+" : ""}${opsDelta.toFixed(3)} while pitcher ERA shifted ${eraDelta >= 0 ? "+" : ""}${eraDelta.toFixed(2)}. Biggest riser: ${riser ? `${riser.name} (${riser.opsDelta >= 0 ? "+" : ""}${riser.opsDelta.toFixed(3)} OPS)` : "—"}; biggest faller: ${faller ? `${faller.name} (${faller.opsDelta.toFixed(3)} OPS)` : "—"}.`,
      fanTakeaway: `Playoff baseball tightens every pitch: seeing a ${opsDelta >= 0 ? "+" : ""}${opsDelta.toFixed(3)} league OPS shift proves how facing only top-3 starters and high-leverage bullpens separates true October performers like ${riser?.name ?? "top risers"} from regular-season stars.`,
      fantasyTakeaway: `For postseason DFS and playoff pools, lean into hitters whose K% stayed flat or dropped in October and relievers whose K/9 jumped in short outings. Avoid chasing small-sample October hot streaks for next spring's drafts if regular-season metrics lagged.`,
      bettingTakeaway: `${opsDelta < 0 ? `With league OPS dropping ${opsDelta.toFixed(3)} in October, Postseason Game Unders and Pitcher Strikeout Overs gain a structural edge.` : `With October OPS up +${opsDelta.toFixed(3)}, be selective on blind playoff Unders and check individual bullpen ERA shifts.`}`,
      keyStats: [
        { label: "League OPS Shift", value: `${opsDelta >= 0 ? "+" : ""}${opsDelta.toFixed(3)}` },
        { label: "League ERA Shift", value: `${eraDelta >= 0 ? "+" : ""}${eraDelta.toFixed(2)}` },
        { label: "Biggest Oct Riser", value: riser ? `${riser.name} (+${riser.opsDelta.toFixed(3)})` : "—" },
        { label: "Biggest Oct Faller", value: faller ? `${faller.name} (${faller.opsDelta.toFixed(3)})` : "—" },
      ],
    };
  }

  // ── 7. MLB — Postseason Bonus Pool & Pay Leverage ─────────────────────────
  if (moduleId === "mlb-postseason-pool" && ctx.data) {
    const d = ctx.data;
    const s = d.summary ?? {};
    const champ =
      typeof s.champion === "string"
        ? (d.teams ?? []).find((t: any) => t.name === s.champion) ?? d.teams?.[0]
        : s.champion ?? d.teams?.[0];
    return {
      scopeBadge: `${d.season} MLB Postseason · ${s.playoffClubs ?? 12} Playoff Clubs · Est. Pool $${((s.totalPool ?? 0) / 1_000_000).toFixed(1)}M`,
      headline: champ
        ? `${champ.name} won the ${d.season} World Series, taking 36% of the players' pool (~$${champ.estFullSharePayout.toLocaleString()} per full share — a +${champ.minSalaryBoostPct}% annual pay boost for a league-minimum rookie).`
        : `Tracking ${s.playoffClubs ?? 12} playoff clubs and MLB's CBA postseason pool shares.`,
      fanTakeaway: `Postseason payouts jump dramatically by round: advancing from Wild Card (0.75%) to Division Series (3.25%) to LCS (12%) to World Series Champion (36%) turns a single October run into life-changing money for pre-arbitration rookies.`,
      fantasyTakeaway: `Clubhouses packed with young pre-arb talent often play with maximum urgency in September wild-card pushes and clinching games, keeping regular lineups intact longer down the stretch.`,
      bettingTakeaway: `While on-field talent drives market pricing, remember the biggest financial cliff in MLB is winning the LDS (jumping from 3.25% to 12% of the pool) — young, low-payroll contenders have massive per-player upside in early playoff rounds.`,
      keyStats: [
        { label: "World Series Champ", value: champ?.name ?? "TBD" },
        { label: "Est. Champ Full Share", value: champ ? `$${champ.estFullSharePayout.toLocaleString()}` : "—" },
        { label: "Rookie Pay Boost", value: champ ? `+${champ.minSalaryBoostPct}%` : "—" },
        { label: "Total Players' Pool", value: s.totalPool ? `$${(s.totalPool / 1_000_000).toFixed(1)}M` : "—" },
      ],
    };
  }


  // ── Baseball Savant Statcast modules ──────────────────────────────────────
  const a3 = (v: any) => (v == null || !Number.isFinite(+v) ? "—" : (+v).toFixed(3).replace(/^0\./, "."));
  const sg = (v: any, d = 1) => (v == null || !Number.isFinite(+v) ? "—" : `${+v > 0 ? "+" : ""}${(+v).toFixed(d)}`);

  if (moduleId === "mlb-luck-meter" && ctx.data) {
    const d = ctx.data, s = d.summary ?? {};
    const isHit = ctx.group !== "Pitchers";
    if (ctx.selected) {
      const r = ctx.selected;
      if (isHit) {
        const unlucky = (r.gap ?? 0) >= 0.02, lucky = (r.gap ?? 0) <= -0.02;
        return {
          scopeBadge: `${d.season} Statcast · ${r.name}`,
          selectionLabel: r.name,
          headline: `${r.name} owns a ${a3(r.woba)} wOBA against a ${a3(r.xwoba)} xwOBA — ${unlucky ? "his contact quality says he has been unlucky" : lucky ? "his results are running ahead of his contact quality" : "results match his contact quality"}.`,
          fanTakeaway: unlucky ? `Hard contact has been finding gloves. Expected stats are more predictive than surface stats, so his line should rise.` : lucky ? `Soft contact has been falling in. Expect the batting line to cool toward his expected numbers.` : `What you see is what he is — no big luck swing either way.`,
          fantasyTakeaway: unlucky ? `Buy-low target: trade for him or keep starting him through the slump.` : lucky ? `Sell-high candidate: his value may never be higher.` : `Value him on his current production.`,
          bettingTakeaway: unlucky ? `Lean hits and total bases overs; books often price off recent surface stats.` : lucky ? `Be careful backing his overs at short prices — regression risk.` : `No luck-based edge; use matchup and park instead.`,
          keyStats: [
            { label: "BA / xBA", value: `${a3(r.ba)} / ${a3(r.xba)}` },
            { label: "SLG / xSLG", value: `${a3(r.slg)} / ${a3(r.xslg)}` },
            { label: "wOBA / xwOBA", value: `${a3(r.woba)} / ${a3(r.xwoba)}` },
            { label: "Luck gap", value: a3(r.gap) },
          ],
        };
      }
      const unlucky = (r.gap ?? 0) >= 0.5, lucky = (r.gap ?? 0) <= -0.5;
      return {
        scopeBadge: `${d.season} Statcast · ${r.name}`,
        selectionLabel: r.name,
        headline: `${r.name} carries a ${r.era?.toFixed(2)} ERA against a ${r.xera?.toFixed(2)} xERA (${sg(r.gap, 2)}).`,
        fanTakeaway: unlucky ? `He has pitched better than his ERA shows — bad defense, sequencing or BABIP luck.` : lucky ? `His ERA is better than the contact he allows; some regression is likely.` : `His ERA matches the quality of contact he allows.`,
        fantasyTakeaway: unlucky ? `Buy-low arm: ratios should improve.` : lucky ? `Sell-high arm before the ERA climbs.` : `Value him on current ratios.`,
        bettingTakeaway: unlucky ? `Consider his team and unders when the market is pricing his ERA.` : lucky ? `Look at opponent runs or overs when he starts at a short price.` : `No regression edge; focus on matchup.`,
        keyStats: [
          { label: "ERA / xERA", value: `${r.era?.toFixed(2)} / ${r.xera?.toFixed(2)}` },
          { label: "wOBA / xwOBA", value: `${a3(r.woba)} / ${a3(r.xwoba)}` },
          { label: "ERA − xERA", value: sg(r.gap, 2) },
          { label: "PA faced", value: String(r.pa ?? "—") },
        ],
      };
    }
    return {
      scopeBadge: `${d.season} Statcast · ${isHit ? `${s.batters ?? 0} hitters` : `${s.pitchers ?? 0} pitchers`}${ctx.filter && ctx.filter !== "All" ? ` · ${ctx.filter}` : ""}`,
      headline: isHit
        ? `${s.unluckiestHitter?.name ?? "—"} has the biggest gap between expected and actual wOBA (${a3(s.unluckiestHitter?.gap)}), while ${s.luckiestHitter?.name ?? "—"} is outperforming his contact the most (${a3(s.luckiestHitter?.gap)}).`
        : `${s.unluckiestPitcher?.name ?? "—"} has the most bad luck (ERA ${sg(s.unluckiestPitcher?.gap, 2)} vs xERA), while ${s.luckiestPitcher?.name ?? "—"} has the most good luck (${sg(s.luckiestPitcher?.gap, 2)}).`,
      fanTakeaway: `Expected stats use exit velocity, launch angle and sprint speed to strip out defense and luck. Big gaps tend to close over time.`,
      fantasyTakeaway: `Use the "Unlucky (Buy)" filter to find trade targets and "Lucky (Sell)" to find sell-high candidates.`,
      bettingTakeaway: `Books often price players off surface stats. Unlucky hitters and pitchers are where overs and unders can be mispriced.`,
      keyStats: [
        { label: "Unluckiest hitter", value: s.unluckiestHitter?.name ?? "—" },
        { label: "Luckiest hitter", value: s.luckiestHitter?.name ?? "—" },
        { label: "Unluckiest pitcher", value: s.unluckiestPitcher?.name ?? "—" },
        { label: "Luckiest pitcher", value: s.luckiestPitcher?.name ?? "—" },
      ],
    };
  }

  if (moduleId === "mlb-hr-quality" && ctx.data) {
    const d = ctx.data, s = d.summary ?? {};
    if (ctx.selected) {
      const r = ctx.selected;
      const due = (r.diff ?? 0) <= -2, hot = (r.diff ?? 0) >= 2;
      return {
        scopeBadge: `${d.season} Statcast · ${r.name}`,
        selectionLabel: r.name,
        headline: `${r.name} has ${r.hr} homers against ${r.xhr} expected (${sg(r.diff)}); ${r.noDoubters ?? 0} were no-doubters and ${r.doubters ?? 0} would only leave a few parks.`,
        fanTakeaway: due ? `He has been robbed by parks and walls — the power is real.` : hot ? `Some of his homers were wall-scrapers that would not leave most parks.` : `His home run total matches the quality of his fly balls.`,
        fantasyTakeaway: due ? `Buy his power; HR pace should pick up.` : hot ? `Expect the HR pace to slow.` : `Bank on a similar HR rate.`,
        bettingTakeaway: due ? `HR and total bases props may be underpriced, especially in hitter-friendly parks.` : hot ? `Avoid paying a premium on his HR props.` : `Price his HR props off park and pitcher matchup.`,
        keyStats: [
          { label: "HR / xHR", value: `${r.hr} / ${r.xhr}` },
          { label: "No-doubters", value: `${r.noDoubters ?? 0} (${r.noDoubterPct ?? 0}%)` },
          { label: "Doubters", value: String(r.doubters ?? 0) },
          { label: "Avg HR trot", value: r.trot != null ? `${r.trot}s` : "—" },
        ],
      };
    }
    return {
      scopeBadge: `${d.season} Statcast · ${s.hitters ?? 0} hitters (5+ HR)${ctx.filter && ctx.filter !== "All" ? ` · ${ctx.filter}` : ""}`,
      headline: `${s.leader?.name ?? "—"} leads with ${s.leader?.hr ?? "—"} HR. ${s.mostDue?.name ?? "—"} is the most due for more (${sg(s.mostDue?.diff)} vs xHR), and ${s.mostFortunate?.name ?? "—"} has been the most fortunate (${sg(s.mostFortunate?.diff)}).`,
      fanTakeaway: `xHR replays every homer in all 30 parks. A no-doubter leaves every park; a doubter only leaves 7 or fewer.`,
      fantasyTakeaway: `Hitters below the gold line are power buy-lows; those well above it may see their HR pace slow.`,
      bettingTakeaway: `Pair "Due for More" hitters with fly-ball pitchers and hitter-friendly parks for HR prop value.`,
      keyStats: [
        { label: "HR leader", value: `${s.leader?.name ?? "—"} (${s.leader?.hr ?? "—"})` },
        { label: "Most due", value: s.mostDue?.name ?? "—" },
        { label: "Most fortunate", value: s.mostFortunate?.name ?? "—" },
        { label: "League no-doubter %", value: s.leagueNoDoubterPct != null ? `${s.leagueNoDoubterPct}%` : "—" },
      ],
    };
  }

  if (moduleId === "mlb-speed-steals" && ctx.data) {
    const d = ctx.data, s = d.summary ?? {};
    const isRun = ctx.group !== "Pitchers";
    if (ctx.selected) {
      const r = ctx.selected;
      if (isRun) {
        return {
          scopeBadge: `${d.season} Statcast · ${r.name}`,
          selectionLabel: r.name,
          headline: `${r.name} runs ${r.sprintSpeed} ft/s (league avg ${s.leagueAvgSprint ?? 27})${r.stealRuns != null ? ` with ${r.sb ?? 0} SB, ${r.cs ?? 0} CS and ${sg(r.stealRuns)} basestealing runs` : " with no tracked steal attempts yet"}.`,
          fanTakeaway: `Sprint speed is measured on his fastest one-second window on competitive runs. ${(r.sprintSpeed ?? 0) >= 29 ? "That is elite speed." : (r.sprintSpeed ?? 0) >= 27.5 ? "That is above average." : "That is average or below."}`,
          fantasyTakeaway: (r.stealRuns ?? 0) > 1 ? `An efficient basestealer — a reliable SB source.` : (r.sb ?? 0) >= 10 ? `Steals volume but watch his efficiency.` : `Not a major SB contributor.`,
          bettingTakeaway: `Stolen-base props are best when a fast, aggressive runner faces a pitcher that runners exploit (see the Pitchers view).`,
          keyStats: [
            { label: "Sprint speed", value: `${r.sprintSpeed} ft/s` },
            { label: "SB / CS", value: `${r.sb ?? "—"} / ${r.cs ?? "—"}` },
            { label: "Attempt rate", value: r.attemptRate != null ? `${r.attemptRate}%` : "—" },
            { label: "Steal runs", value: sg(r.stealRuns) },
          ],
        };
      }
      return {
        scopeBadge: `${d.season} Statcast · ${r.name}`,
        selectionLabel: r.name,
        headline: `${r.name} has allowed ${r.sb ?? 0} SB with ${r.cs ?? 0} caught and ${r.pickoffs ?? 0} pickoffs, for ${sg(r.runsPrevented)} run-game runs prevented.`,
        fanTakeaway: (r.runsPrevented ?? 0) < -0.5 ? `Runners take advantage of him.` : (r.runsPrevented ?? 0) > 0.5 ? `He controls the running game well.` : `Average at holding runners.`,
        fantasyTakeaway: (r.runsPrevented ?? 0) < -0.5 ? `Start speedsters against him.` : `No extra SB boost for opposing runners.`,
        bettingTakeaway: (r.runsPrevented ?? 0) < -0.5 ? `Opponent stolen-base overs gain value when he starts.` : `Avoid opponent SB overs against him.`,
        keyStats: [
          { label: "SB / CS", value: `${r.sb ?? "—"} / ${r.cs ?? "—"}` },
          { label: "Pickoffs", value: String(r.pickoffs ?? "—") },
          { label: "Attempt rate", value: r.attemptRate != null ? `${r.attemptRate}%` : "—" },
          { label: "Runs prevented", value: sg(r.runsPrevented) },
        ],
      };
    }
    return {
      scopeBadge: `${d.season} Statcast · ${isRun ? `${s.runners ?? 0} runners` : "pitchers (50+ opportunities)"}`,
      headline: `${s.fastest?.name ?? "—"} is the fastest runner (${s.fastest?.sprintSpeed ?? "—"} ft/s). ${s.topStealRuns?.name ?? "—"} adds the most value stealing (${sg(s.topStealRuns?.stealRuns)} runs), and ${s.easiestToRunOn?.name ?? "—"} is the easiest pitcher to run on.`,
      fanTakeaway: `League-average sprint speed is about ${s.leagueAvgSprint ?? 27} ft/s; 30+ ft/s runs are called Bolts.`,
      fantasyTakeaway: `Target fast runners with positive steal runs, especially against pitchers in the bottom of the Pitchers view.`,
      bettingTakeaway: `Stack the edges: fast runner + aggressive attempt rate + a pitcher who allows steals.`,
      keyStats: [
        { label: "Fastest", value: s.fastest?.name ?? "—" },
        { label: "Top steal runs", value: s.topStealRuns?.name ?? "—" },
        { label: "Easiest to run on", value: s.easiestToRunOn?.name ?? "—" },
        { label: "Toughest to run on", value: s.toughestToRunOn?.name ?? "—" },
      ],
    };
  }

  if (moduleId === "mlb-swing-take" && ctx.data) {
    const d = ctx.data, s = d.summary ?? {};
    const isHit = ctx.group !== "Pitchers";
    if (ctx.selected) {
      const r = ctx.selected;
      const regions = [["Heart", r.heart], ["Shadow", r.shadow], ["Chase", r.chase], ["Waste", r.waste]] as [string, number][];
      const best = [...regions].sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0];
      const worst = [...regions].sort((a, b) => (a[1] ?? 0) - (b[1] ?? 0))[0];
      return {
        scopeBadge: `${d.season} Statcast · ${r.name}`,
        selectionLabel: r.name,
        headline: `${r.name} totals ${sg(r.all)} swing/take runs. His best region is ${best[0]} (${sg(best[1])}) and his weakest is ${worst[0]} (${sg(worst[1])}).`,
        fanTakeaway: isHit ? `Heart runs come from punishing mistakes; chase and waste runs come from laying off bad pitches.` : `Heart runs show how well he survives in the zone; chase runs show how often he gets hitters to expand.`,
        fantasyTakeaway: isHit ? ((r.chase ?? 0) > 5 ? `His discipline is a skill — OBP and walks should hold up.` : `Watch for slumps if pitchers keep attacking his ${worst[0].toLowerCase()} region.`) : `${worst[0]} is where hitters do damage against him.`,
        bettingTakeaway: isHit ? `Positive total swing/take value supports hits, walks and runs props.` : `Positive totals support strikeout overs and under-runs-allowed angles.`,
        keyStats: regions.map(([k, v]) => ({ label: k, value: sg(v) })),
      };
    }
    return {
      scopeBadge: `${d.season} Statcast · ${isHit ? `${s.batters ?? 0} hitters` : `${s.pitchers ?? 0} pitchers`} · sorted by ${ctx.sortKey ?? "Total"}`,
      headline: `${s.topBatter?.name ?? "—"} leads hitters (${sg(s.topBatter?.all)} runs) and ${s.topPitcher?.name ?? "—"} leads pitchers (${sg(s.topPitcher?.all)}). ${s.bestChaseDiscipline?.name ?? "—"} gains the most by not chasing.`,
      fanTakeaway: `Savant splits every pitch into Heart, Shadow, Chase and Waste regions and credits runs for each swing or take.`,
      fantasyTakeaway: `Hitters who win the Chase region tend to keep OBP high even when slumping.`,
      bettingTakeaway: `Big Heart-damage hitters punish pitchers who live in the zone; pair them with low-K, pitch-to-contact starters.`,
      keyStats: [
        { label: "Top hitter", value: s.topBatter?.name ?? "—" },
        { label: "Top pitcher", value: s.topPitcher?.name ?? "—" },
        { label: "Best chase discipline", value: s.bestChaseDiscipline?.name ?? "—" },
        { label: "Most heart damage", value: s.bestHeartDamage?.name ?? "—" },
      ],
    };
  }

  if (moduleId === "mlb-plate-discipline" && ctx.data) {
    const d = ctx.data, s = d.summary ?? {};
    if (ctx.selected) {
      const r = ctx.selected;
      return {
        scopeBadge: `${d.season} Statcast · ${r.name}`,
        selectionLabel: `${r.name} (${r.archetype})`,
        headline: `${r.name} chases ${r.chasePct}% (league ${s.leagueChase ?? "—"}%) and whiffs ${r.whiffPct}% (league ${s.leagueWhiff ?? "—"}%), which profiles as ${r.archetype}.`,
        fanTakeaway: r.archetype === "Elite Eye" ? `He rarely expands the zone and rarely misses — pitchers have to come to him.` : r.archetype === "Free Swinger" ? `He expands the zone and swings through pitches often.` : r.archetype === "Patient Power" ? `He lays off bad pitches but swings big when he does swing.` : r.archetype === "Contact Chaser" ? `He expands the zone more than most but still puts the bat on the ball.` : r.archetype === "Bat-to-Ball" ? `An average chase rate paired with excellent contact skills.` : `An average approach at the plate.`,
        fantasyTakeaway: r.archetype === "Elite Eye" ? `Safe OBP and batting-average floor.` : r.archetype === "Free Swinger" ? `Strikeouts will cap his batting average.` : `Value him by his power and contact quality (xwOBA ${a3(r.xwoba)}).`,
        bettingTakeaway: r.archetype === "Free Swinger" ? `Strikeout overs gain value, especially against high-whiff pitchers.` : r.archetype === "Elite Eye" ? `Lean strikeout unders and walk overs.` : `Use matchup data before betting his strikeout line.`,
        keyStats: [
          { label: "Chase %", value: `${r.chasePct}%` },
          { label: "Whiff %", value: `${r.whiffPct}%` },
          { label: "K% / BB%", value: `${r.kPct ?? "—"} / ${r.bbPct ?? "—"}` },
          { label: "xwOBA", value: a3(r.xwoba) },
        ],
      };
    }
    const all: any[] = d.rows ?? [];
    const arch = ctx.archetype && ctx.archetype !== "All" ? ctx.archetype : null;
    const pool = arch ? all.filter(r => r.archetype === arch) : all;
    const best = [...pool].sort((a, b) => (b.xwoba ?? 0) - (a.xwoba ?? 0))[0];
    return {
      scopeBadge: `${d.season} Statcast · ${pool.length} hitters${arch ? ` · ${arch}` : ""}`,
      headline: `${s.lowestChase?.name ?? "—"} has the most selective eye (${s.lowestChase?.chasePct ?? "—"}% chase) and ${s.lowestWhiff?.name ?? "—"} the best bat-to-ball (${s.lowestWhiff?.whiffPct ?? "—"}% whiff).${best ? ` Best xwOBA in this view: ${best.name} (${a3(best.xwoba)}).` : ""}`,
      fanTakeaway: `Chase % is swings at pitches outside the zone; whiff % is misses per swing. Together they describe a hitter's approach.`,
      fantasyTakeaway: `Elite Eye hitters give the steadiest floors; Free Swingers are the most volatile.`,
      bettingTakeaway: `Free Swingers against high-whiff starters are the strongest batter strikeout over spots.`,
      keyStats: [
        { label: "League chase", value: `${s.leagueChase ?? "—"}%` },
        { label: "League whiff", value: `${s.leagueWhiff ?? "—"}%` },
        { label: "Lowest chase", value: s.lowestChase?.name ?? "—" },
        { label: "Lowest whiff", value: s.lowestWhiff?.name ?? "—" },
      ],
    };
  }

  // ── NFL Advanced modules ──────────────────────────────────────────────────
  const s2 = (v: any) => (v == null || !Number.isFinite(+v) ? "—" : `${+v > 0 ? "+" : ""}${(+v).toFixed(2)}`);
  const p1 = (v: any) => (v == null || !Number.isFinite(+v) ? "—" : `${(+v).toFixed(1)}%`);
  const nflBadge = (d: any, extra?: string) => `${d.season} NFL · thru Wk ${d.lastWeek ?? "—"}${extra ? ` · ${extra}` : ""}`;
  const zAgg = (zones: any[], depth: number) => {
    const c = (zones ?? []).slice(depth * 3, depth * 3 + 3);
    const att = c.reduce((s: number, z: any) => s + (z?.att ?? 0), 0);
    return { att, epa: att ? c.reduce((s: number, z: any) => s + (z?.epa ?? 0) * (z?.att ?? 0), 0) / att : null, cmp: att ? (c.reduce((s: number, z: any) => s + (z?.cmp ?? 0), 0) / att) * 100 : null };
  };

  if (moduleId === "nfl-qb-zones" && ctx.data) {
    const d = ctx.data, lg = d.league ?? [];
    const lDeep = zAgg(lg, 3), lShort = zAgg(lg, 1);
    if (ctx.selected) {
      const r = ctx.selected, deep = zAgg(r.zones, 3), short = zAgg(r.zones, 1), isDef = ctx.view === "Defenses";
      const cells = (r.zones ?? []).map((z: any, i: number) => ({ ...z, lg: lg[i] })).filter((z: any) => z.att >= (isDef ? 8 : 5) && z.epa != null && z.lg?.epa != null);
      const best = [...cells].sort((a: any, b: any) => (b.epa - b.lg.epa) - (a.epa - a.lg.epa))[0];
      const worst = [...cells].sort((a: any, b: any) => (a.epa - a.lg.epa) - (b.epa - b.lg.epa))[0];
      return {
        scopeBadge: nflBadge(d, r.name),
        selectionLabel: isDef ? `${r.team} pass defense` : `${r.name} (${r.team})`,
        headline: isDef
          ? `${r.team} allows ${s2(deep.epa)} EPA per deep attempt (league ${s2(lDeep.epa)}) and ${s2(short.epa)} on short throws (league ${s2(lShort.epa)}). Softest zone: ${best ? `${best.depth} ${best.width} (${s2(best.epa)})` : "—"}.`
          : `${r.name} produces ${s2(deep.epa)} EPA per deep attempt (league ${s2(lDeep.epa)}) on ${deep.att} throws of 20+ yards. Best zone vs league: ${best ? `${best.depth} ${best.width} (${s2(best.epa)})` : "—"}.`,
        fanTakeaway: isDef ? `Green cells are where offenses have found success against this defense.` : `His strongest zone shows where the offense is built to attack; his weakest (${worst ? `${worst.depth} ${worst.width}` : "—"}) is where defenses can push him.`,
        fantasyTakeaway: isDef ? `Receivers who live in ${best ? `${best.depth} ${best.width}` : "the green zones"} get a boost against ${r.team}.` : `Deep efficiency drives ceiling weeks; short efficiency drives floor.`,
        bettingTakeaway: isDef ? `A soft deep zone supports longest-completion and receiving-yards overs for downfield receivers.` : `Pair his best zone with an opponent that is soft in the same zone for passing-yards overs.`,
        keyStats: [
          { label: "Located attempts", value: String(r.att) },
          { label: "20+ yd EPA/att", value: s2(deep.epa) },
          { label: "20+ yd comp %", value: p1(deep.cmp) },
          { label: "0–9 yd EPA/att", value: s2(short.epa) },
        ],
      };
    }
    const qbs = (d.qbs ?? []).map((q: any) => ({ ...q, deep: zAgg(q.zones, 3) })).filter((q: any) => q.deep.att >= 15);
    const top = [...qbs].sort((a: any, b: any) => (b.deep.epa ?? -9) - (a.deep.epa ?? -9))[0];
    return {
      scopeBadge: nflBadge(d, `${(d.qbs ?? []).length} QBs`),
      headline: `League passers average ${s2(lDeep.epa)} EPA and ${p1(lDeep.cmp)} completions on 20+ yard throws, compared with ${s2(lShort.epa)} on 0–9 yard throws. ${top ? `${top.name} leads deep efficiency (${s2(top.deep.epa)}).` : ""}`,
      fanTakeaway: `Each cell splits passes by how far they travel in the air and which side of the field they go to.`,
      fantasyTakeaway: `Look for receivers whose QB is efficient in the same zones the upcoming defense gives up.`,
      bettingTakeaway: `Zone mismatches (strong QB zone vs soft defense zone) are the cleanest passing-prop edges.`,
      keyStats: [
        { label: "Lg 20+ EPA/att", value: s2(lDeep.epa) },
        { label: "Lg 20+ comp %", value: p1(lDeep.cmp) },
        { label: "Lg 0–9 EPA/att", value: s2(lShort.epa) },
        { label: "Top deep QB", value: top?.name ?? "—" },
      ],
    };
  }

  if (moduleId === "nfl-rush-direction" && ctx.data) {
    const d = ctx.data, lg = d.league ?? [];
    const agg = (lanes: any[], idx: number[]) => { const ls = idx.map(i => lanes?.[i]).filter(Boolean); const a = ls.reduce((s: number, l: any) => s + l.att, 0); return { att: a, ypc: a ? ls.reduce((s: number, l: any) => s + l.yds, 0) / a : null }; };
    const lOut = agg(lg, [0, 6]), lIn = agg(lg, [2, 3, 4]);
    if (ctx.selected) {
      const r = ctx.selected, isDef = ctx.view === "Defenses", out = agg(r.lanes, [0, 6]), ins = agg(r.lanes, [2, 3, 4]);
      const best = [...(r.lanes ?? [])].filter((l: any) => l.att >= (isDef ? 15 : 8)).sort((a: any, b: any) => (b.ypc ?? 0) - (a.ypc ?? 0))[0];
      const cmp = ctx.compare;
      return {
        scopeBadge: nflBadge(d, r.name),
        selectionLabel: isDef ? `${r.team} run defense` : `${r.name} (${r.team})`,
        headline: isDef
          ? `${r.team} allows ${ins.ypc?.toFixed(1) ?? "—"} YPC inside (league ${lIn.ypc?.toFixed(1) ?? "—"}) and ${out.ypc?.toFixed(1) ?? "—"} outside (league ${lOut.ypc?.toFixed(1) ?? "—"}). Weakest gap: ${best ? `${best.lane} (${best.ypc} YPC)` : "—"}.`
          : `${r.name} gains ${ins.ypc?.toFixed(1) ?? "—"} YPC inside and ${out.ypc?.toFixed(1) ?? "—"} outside on ${r.att} designed runs. Best gap: ${best ? `${best.lane} (${best.ypc} YPC)` : "—"}.${cmp ? ` Compared with ${cmp.team}'s run defense.` : ""}`,
        fanTakeaway: isDef ? `Shows which gaps this front struggles to hold.` : `Shows where his offensive line and scheme send him most and where he wins.`,
        fantasyTakeaway: isDef ? `Rushers who win in ${best?.lane ?? "this defense's weak gap"} get a matchup boost.` : `Inside-zone volume is steadier; outside runs create the long gains that swing weeks.`,
        bettingTakeaway: isDef ? `A leaky edge supports longest-rush and rushing-yards overs for outside runners.` : `Use the compare menu: his best gap vs. that defense's weakest gap is the rushing-yards edge.`,
        keyStats: [
          { label: "Designed runs", value: String(r.att) },
          { label: "Inside YPC", value: ins.ypc?.toFixed(1) ?? "—" },
          { label: "Outside YPC", value: out.ypc?.toFixed(1) ?? "—" },
          { label: "Best gap", value: best?.lane ?? "—" },
        ],
      };
    }
    return {
      scopeBadge: nflBadge(d, `${(d.rushers ?? []).length} rushers`),
      headline: `League runs average ${lIn.ypc?.toFixed(1) ?? "—"} YPC between the guards and ${lOut.ypc?.toFixed(1) ?? "—"} YPC outside the tackles.`,
      fanTakeaway: `Gaps come from the play-by-play run location and gap fields (end, tackle, guard, middle).`,
      fantasyTakeaway: `Match a rusher's best gap with the upcoming defense's weakest gap.`,
      bettingTakeaway: `Outside runs carry more explosive-play upside for longest-rush props.`,
      keyStats: [
        { label: "Lg inside YPC", value: lIn.ypc?.toFixed(1) ?? "—" },
        { label: "Lg outside YPC", value: lOut.ypc?.toFixed(1) ?? "—" },
        { label: "Rushers (40+)", value: String((d.rushers ?? []).length) },
        { label: "Defenses", value: String((d.defenses ?? []).length) },
      ],
    };
  }

  if (moduleId === "nfl-usage" && ctx.data) {
    const d = ctx.data, rows: any[] = d.rows ?? [];
    if (ctx.selected) {
      const r = ctx.selected;
      const role = (r.wopr ?? 0) >= 0.6 ? "an alpha target" : (r.wopr ?? 0) >= 0.45 ? "a strong No. 2 option" : (r.wopr ?? 0) >= 0.3 ? "a part-time option" : "a low-volume role";
      return {
        scopeBadge: nflBadge(d, r.name),
        selectionLabel: `${r.name} (${r.team} ${r.pos})`,
        headline: `${r.name} draws ${p1(r.targetShare)} of ${r.team}'s targets and ${p1(r.airShare)} of its air yards (WOPR ${r.wopr?.toFixed(2) ?? "—"}), which is ${role}.`,
        fanTakeaway: `aDOT ${r.adot ?? "—"} yards shows how far downfield he is targeted; RACR ${r.racr ?? "—"} shows how many yards he turns each air yard into.`,
        fantasyTakeaway: (r.wopr ?? 0) >= 0.5 ? `Volume this stable makes him a weekly starter.` : `Usage alone does not make him a reliable starter; lean on matchups.`,
        bettingTakeaway: (r.racr ?? 1) < 0.85 && (r.airShare ?? 0) > 25 ? `Low RACR on big air-yard share signals positive regression for receiving-yards overs.` : `Target share is the best single input for receptions props.`,
        keyStats: [
          { label: "Target share", value: p1(r.targetShare) },
          { label: "Air-yards share", value: p1(r.airShare) },
          { label: "WOPR", value: r.wopr?.toFixed(2) ?? "—" },
          { label: "RACR", value: r.racr?.toFixed(2) ?? "—" },
        ],
      };
    }
    const pool = ctx.pos && ctx.pos !== "All" ? rows.filter(r => r.pos === ctx.pos) : rows;
    const top = [...pool].sort((a, b) => (b.wopr ?? 0) - (a.wopr ?? 0))[0];
    return {
      scopeBadge: nflBadge(d, `${pool.length} players${ctx.pos && ctx.pos !== "All" ? ` · ${ctx.pos}` : ""}`),
      headline: `${top?.name ?? "—"} leads this view with a ${top?.wopr?.toFixed(2) ?? "—"} WOPR (${p1(top?.targetShare)} of targets, ${p1(top?.airShare)} of air yards). ${pool.filter(r => (r.wopr ?? 0) >= 0.6).length} players are at 0.60+.`,
      fanTakeaway: `Target share counts looks; air-yards share counts how valuable those looks are.`,
      fantasyTakeaway: `WOPR is the most predictive public usage stat for future fantasy points.`,
      bettingTakeaway: `High air share with low RACR flags receivers due for bigger yardage games.`,
      keyStats: [
        { label: "Top WOPR", value: top?.name ?? "—" },
        { label: "0.60+ WOPR", value: String(pool.filter(r => (r.wopr ?? 0) >= 0.6).length) },
        { label: "Players", value: String(pool.length) },
        { label: "Min targets", value: "15" },
      ],
    };
  }

  if (moduleId === "nfl-pressure-blitz" && ctx.data) {
    const d = ctx.data, L = d.league ?? {};
    if (ctx.selected?.kind === "def") {
      const r = ctx.selected;
      return {
        scopeBadge: nflBadge(d, `${r.team} defense`),
        selectionLabel: `${r.team} pass rush`,
        headline: `${r.team} blitzes on ${p1(r.blitzPct)} of dropbacks (league ${p1(L.blitzPct)}) and gets pressure on ${p1(r.pressurePct)} (league ${p1(L.pressurePct)}), allowing ${s2(r.epaAllowed)} EPA per dropback.`,
        fanTakeaway: (r.pressurePct ?? 0) > (L.pressurePct ?? 0) && (r.blitzPct ?? 0) < (L.blitzPct ?? 0) ? `They get home without extra rushers, which is the hardest rush to scheme against.` : (r.blitzPct ?? 0) > (L.blitzPct ?? 0) ? `They rely on extra rushers to create pressure.` : `A conservative, coverage-first rush.`,
        fantasyTakeaway: `QBs who struggle under pressure lose floor against this front.`,
        bettingTakeaway: (r.sackPct ?? 0) > 7 ? `A high sack rate supports QB sack overs and passing-yards unders.` : `Check the opposing QB's blitz split before betting his passing line.`,
        keyStats: [
          { label: "Blitz %", value: p1(r.blitzPct) },
          { label: "Pressure % (proxy)", value: p1(r.pressurePct) },
          { label: "Sack %", value: p1(r.sackPct) },
          { label: "EPA/db allowed", value: s2(r.epaAllowed) },
        ],
      };
    }
    if (ctx.selected?.kind === "qb") {
      const r = ctx.selected;
      return {
        scopeBadge: nflBadge(d, r.name),
        selectionLabel: `${r.name} (${r.team})`,
        headline: `${r.name} posts ${s2(r.blitz.epa)} EPA per dropback when blitzed and ${s2(r.noBlitz.epa)} when not (league ${s2(L.blitz?.epa)} / ${s2(L.noBlitz?.epa)}). Under pressure he is at ${s2(r.pressured.epa)} (league ${s2(L.pressured?.epa)}).`,
        fanTakeaway: r.blitz.epa > r.noBlitz.epa ? `He punishes the blitz, so defenses do better rushing four.` : `Extra rushers bother him, so expect blitz-heavy game plans.`,
        fantasyTakeaway: `His pressured EPA sets the floor in bad matchups.`,
        bettingTakeaway: `Pair his split with the opponent's blitz rate to lean his passing line.`,
        keyStats: [
          { label: "vs Blitz", value: s2(r.blitz.epa) },
          { label: "No Blitz", value: s2(r.noBlitz.epa) },
          { label: "Pressured", value: s2(r.pressured.epa) },
          { label: "Clean", value: s2(r.clean.epa) },
        ],
      };
    }
    return {
      scopeBadge: nflBadge(d, "FTN charting"),
      headline: `League defenses blitz on ${p1(L.blitzPct)} of charted dropbacks with ${L.avgRushers ?? "—"} rushers on average. Passers average ${s2(L.blitz?.epa)} EPA when blitzed and ${s2(L.noBlitz?.epa)} when not.`,
      fanTakeaway: `Blitzing sends five or more rushers; pressure here means a sack, QB hit or the QB being forced out of the pocket.`,
      fantasyTakeaway: `Pressure hurts QB floors much more than blitzing does.`,
      bettingTakeaway: `Clean-pocket EPA vs pressured EPA is the largest split in the game; target QBs facing weak rushes.`,
      keyStats: [
        { label: "Lg blitz %", value: p1(L.blitzPct) },
        { label: "Lg pressure %", value: p1(L.pressurePct) },
        { label: "Lg EPA pressured", value: s2(L.pressured?.epa) },
        { label: "Lg EPA clean", value: s2(L.clean?.epa) },
      ],
    };
  }

  if (moduleId === "nfl-play-style" && ctx.data) {
    const d = ctx.data, L = d.league ?? {};
    if (ctx.selected?.kind === "team") {
      const r = ctx.selected;
      return {
        scopeBadge: nflBadge(d, `${r.team} offense`),
        selectionLabel: `${r.team} offense`,
        headline: `${r.team} uses play-action on ${p1(r.playActionPct)} of dropbacks (league ${p1(L.playActionPct)}) and motion on ${p1(r.motionPct)} of plays (league ${p1(L.motionPct)}). EPA per dropback: ${s2(r.paEpa)} with play-action vs ${s2(r.nonPaEpa)} without.`,
        fanTakeaway: `Shotgun ${p1(r.shotgunPct)}, RPO ${p1(r.rpoPct)}, screens ${p1(r.screenPct)} and no-huddle ${p1(r.noHuddlePct)} describe how this offense plays.`,
        fantasyTakeaway: (r.noHuddlePct ?? 0) > (L.noHuddlePct ?? 0) ? `More no-huddle means more plays and more fantasy volume.` : `A methodical pace caps total play volume.`,
        bettingTakeaway: (r.paEpa ?? 0) - (r.nonPaEpa ?? 0) > 0.15 ? `Play-action makes this offense much more efficient; it matters most when they can run the ball.` : `Check pace and play-calling before betting their totals.`,
        keyStats: [
          { label: "Play-action %", value: p1(r.playActionPct) },
          { label: "Motion %", value: p1(r.motionPct) },
          { label: "Shotgun %", value: p1(r.shotgunPct) },
          { label: "Avg box", value: r.avgBox?.toFixed(2) ?? "—" },
        ],
      };
    }
    if (ctx.selected?.kind === "rec") {
      const r = ctx.selected;
      return {
        scopeBadge: nflBadge(d, r.name),
        selectionLabel: `${r.name} (${r.team})`,
        headline: `${r.name} has ${r.drops} drops on ${r.charted} charted targets (${p1(r.dropPct)} of catchable balls) and ${r.created} created receptions on off-target throws.`,
        fanTakeaway: `${p1(r.catchablePct)} of his targets were catchable and ${p1(r.contestedPct)} were contested.`,
        fantasyTakeaway: (r.dropPct ?? 0) >= 8 ? `Drops can cost him targets over time.` : `Reliable hands protect his target share.`,
        bettingTakeaway: (r.contestedPct ?? 0) > 20 ? `A high contested rate makes his receptions line more volatile.` : `Catchable-target volume supports receptions overs.`,
        keyStats: [
          { label: "Drops", value: String(r.drops) },
          { label: "Drop %", value: p1(r.dropPct) },
          { label: "Catchable %", value: p1(r.catchablePct) },
          { label: "Contested %", value: p1(r.contestedPct) },
        ],
      };
    }
    return {
      scopeBadge: nflBadge(d, "FTN charting"),
      headline: `League offenses use play-action on ${p1(L.playActionPct)} of dropbacks, motion on ${p1(L.motionPct)} of plays and shotgun on ${p1(L.shotgunPct)}, facing ${L.avgBox ?? "—"} defenders in the box on average.`,
      fanTakeaway: `These are charted tendencies from FTN Data that the box score does not show.`,
      fantasyTakeaway: `Motion and play-action-heavy offenses tend to create easier targets for receivers.`,
      bettingTakeaway: `No-huddle rate is a quick read on pace for game totals.`,
      keyStats: [
        { label: "Lg play-action", value: p1(L.playActionPct) },
        { label: "Lg motion", value: p1(L.motionPct) },
        { label: "Lg RPO", value: p1(L.rpoPct) },
        { label: "Lg avg box", value: L.avgBox?.toFixed?.(2) ?? "—" },
      ],
    };
  }

  if (moduleId === "nfl-epa-wp" && ctx.data) {
    const d = ctx.data, teams: any[] = d.teams ?? [];
    const g = ctx.game;
    const gameLine = g ? ` Selected game: ${g.away} ${g.awayScore ?? ""} at ${g.home} ${g.homeScore ?? ""}${g.bigPlays?.[0] ? `; biggest swing ${Math.round(Math.abs(g.bigPlays[0].swing) * 100)}% win probability` : ""}.` : "";
    if (ctx.selected) {
      const r = ctx.selected, rank = teams.findIndex(t => t.team === r.team) + 1;
      const last3 = (r.weekly ?? []).slice(-3), l3o = last3.length ? last3.reduce((s: number, w: any) => s + (w.offEpa ?? 0), 0) / last3.length : null;
      return {
        scopeBadge: nflBadge(d, r.team),
        selectionLabel: `${r.team}`,
        headline: `${r.team} ranks ${rank || "—"} of ${teams.length} in net EPA: offense ${s2(r.offEpa)} per play, defense ${s2(r.defEpa)} allowed. Last 3 games offense: ${s2(l3o)}.${gameLine}`,
        fanTakeaway: `EPA (expected points added) measures how much each play changes a team's expected score.`,
        fantasyTakeaway: (r.offEpa ?? 0) > 0.05 ? `An efficient offense supports more scoring chances for its skill players.` : `Inefficient offenses cap touchdown upside.`,
        bettingTakeaway: `Net EPA is a better power rating than record; compare it with the spread.`,
        keyStats: [
          { label: "Offense EPA", value: s2(r.offEpa) },
          { label: "Defense EPA", value: s2(r.defEpa) },
          { label: "Off success %", value: p1(r.offSuccess) },
          { label: "Net rank", value: rank ? String(rank) : "—" },
        ],
      };
    }
    const top = teams[0];
    return {
      scopeBadge: nflBadge(d, `${teams.length} teams`),
      headline: `${top?.team ?? "—"} leads the league in net EPA (offense ${s2(top?.offEpa)}, defense ${s2(top?.defEpa)}).${gameLine}`,
      fanTakeaway: `The win-probability chart shows how each play moved the game, with the biggest swings numbered.`,
      fantasyTakeaway: `Teams in the top-right of the map play in more high-scoring, competitive games.`,
      bettingTakeaway: `When net EPA ranks and point spreads disagree, the gap can point to value.`,
      keyStats: [
        { label: "Top net EPA", value: top?.team ?? "—" },
        { label: "Games charted", value: String((d.games ?? []).length) },
        { label: "Through week", value: String(d.lastWeek ?? "—") },
        { label: "Teams", value: String(teams.length) },
      ],
    };
  }

  if (moduleId === "mlb-park-factors" && ctx.data) {
    const d = ctx.data, parks: any[] = d.parks ?? [], sk = ctx.side ?? "all", st = ctx.stat ?? "hr", lab = ctx.statLabel ?? "HR";
    const sideName = sk === "L" ? "left-handed hitters" : sk === "R" ? "right-handed hitters" : "all hitters";
    const badge = `${d.yearRange ?? d.season} · ${d.rolling ?? 3}-yr rolling`;
    if (ctx.selected) {
      const p = ctx.selected;
      const hrL = p.L?.hr, hrR = p.R?.hr;
      return {
        scopeBadge: badge,
        selectionLabel: p.venue,
        headline: `${p.venue} (${p.team}): runs ${p.all?.runs ?? "—"}, HR ${p.all?.hr ?? "—"} (LHB ${hrL ?? "—"} / RHB ${hrR ?? "—"}), hits ${p.all?.hits ?? "—"}. 100 is a neutral park.`,
        fanTakeaway: hrL != null && hrR != null && Math.abs(hrL - hrR) >= 10 ? `This park plays very differently by side: home runs favor ${hrL > hrR ? "lefties" : "righties"} by ${Math.abs(hrL - hrR)} points.` : `This park treats lefties and righties about the same for home runs.`,
        fantasyTakeaway: (p.all?.runs ?? 100) >= 105 ? `Hitters get a boost here; pitchers lose a bit of value when they start here.` : (p.all?.runs ?? 100) <= 95 ? `A pitcher-friendly park: stream pitchers here, temper hitter expectations.` : `A fairly neutral run environment.`,
        bettingTakeaway: `Combine the side-specific HR factor with the lineup's handedness when pricing home-run props and totals.`,
        keyStats: [
          { label: "Runs", value: String(p.all?.runs ?? "—") },
          { label: "HR (LHB)", value: String(hrL ?? "—") },
          { label: "HR (RHB)", value: String(hrR ?? "—") },
          { label: "PA sample", value: (p.all?.pa ?? 0).toLocaleString() },
        ],
      };
    }
    const sorted = parks.filter(p => p[sk]?.[st] != null).sort((a, b) => b[sk][st] - a[sk][st]);
    const top = sorted[0], low = sorted[sorted.length - 1];
    return {
      scopeBadge: badge,
      headline: `For ${sideName}, ${top?.venue ?? "—"} boosts ${lab} the most (${top?.[sk]?.[st] ?? "—"}) and ${low?.venue ?? "—"} suppresses it the most (${low?.[sk]?.[st] ?? "—"}).`,
      fanTakeaway: `Park factors compare what happens in each park to what the same hitters do elsewhere, so they isolate the ballpark itself.`,
      fantasyTakeaway: `Use the LHB/RHB toggle: many parks help one side much more than the other.`,
      bettingTakeaway: `Run and HR factors are a starting point for totals and HR props; the 3-year view is more stable than a single season.`,
      keyStats: [
        { label: `Top ${lab}`, value: `${top?.team ?? "—"} ${top?.[sk]?.[st] ?? ""}` },
        { label: `Lowest ${lab}`, value: `${low?.team ?? "—"} ${low?.[sk]?.[st] ?? ""}` },
        { label: "Parks", value: String(parks.length) },
        { label: "Years", value: String(d.yearRange ?? "—") },
      ],
    };
  }

  if (moduleId === "mlb-umpire-zones" && ctx.data) {
    const d = ctx.data, s = d.summary ?? {};
    const f2 = (v: any) => (v == null ? "—" : `${+v > 0 ? "+" : ""}${(+v).toFixed(2)}`);
    if (ctx.selected) {
      const u = ctx.selected;
      const lean = u.hitterFavor >= 0.15 ? "hitters" : u.hitterFavor <= -0.15 ? "pitchers" : null;
      return {
        scopeBadge: `${d.season} · ${u.games} games`,
        selectionLabel: u.name,
        headline: `${u.name}: ${u.accuracy}% accuracy (${f2(u.aboveExpected)} vs expected), ${u.consistency}% consistency, missed calls net ${f2(u.hitterFavor)} runs per game for hitters.`,
        fanTakeaway: `${u.overturnPct ?? "—"}% of his ABS challenges were overturned (league ${s.leagueOverturnPct ?? "—"}%).`,
        fantasyTakeaway: lean === "pitchers" ? `His misses help pitchers: a small boost for strikeout props and pitcher streams.` : lean === "hitters" ? `His misses help hitters: a small boost for walks and run scoring.` : `No strong lean either way.`,
        bettingTakeaway: `Umpire effects are small per game; use them as a tiebreaker on totals and strikeout props, not a primary reason to bet.`,
        keyStats: [
          { label: "Accuracy", value: `${u.accuracy}%` },
          { label: "Vs expected", value: f2(u.aboveExpected) },
          { label: "Hitter favor/g", value: f2(u.hitterFavor) },
          { label: "ABS overturned", value: `${u.overturnPct ?? "—"}%` },
        ],
      };
    }
    return {
      scopeBadge: `${d.season} · ${s.umpires ?? 0} umpires`,
      headline: `League umpires call ${s.leagueAccuracy ?? "—"}% of pitches correctly. ${s.mostAccurate?.name ?? "—"} grades best against expectation; ${s.mostHitterFriendly?.name ?? "—"} leans most toward hitters and ${s.mostPitcherFriendly?.name ?? "—"} most toward pitchers.`,
      fanTakeaway: `Accuracy above expected adjusts for how hard the pitches were to call, so it's fairer than raw accuracy.`,
      fantasyTakeaway: `Check the home-plate umpire on Player Intel for each hitter's and pitcher's next game.`,
      bettingTakeaway: `A pitcher-friendly umpire can nudge strikeout overs and game unders by a fraction of a run.`,
      keyStats: [
        { label: "League accuracy", value: `${s.leagueAccuracy ?? "—"}%` },
        { label: "ABS overturned", value: `${s.leagueOverturnPct ?? "—"}%` },
        { label: "Games graded", value: (s.games ?? 0).toLocaleString() },
        { label: "Umpires", value: String(s.umpires ?? 0) },
      ],
    };
  }

  if (moduleId === "nfl-adp-history" && ctx.data) {
    const d = ctx.data;
    const pos = ctx.pos ?? "RB";
    const r1 = (d.hitRates?.[pos] ?? [])[0];
    const r2 = (d.hitRates?.[pos] ?? [])[1];
    const fmtL = ({ ppr: "PPR", half: "Half-PPR", std: "Standard" } as any)[d.fmt] ?? "PPR";
    return {
      scopeBadge: `${fmtL} · 2010–2025 · ${pos}`,
      headline: r1 ? `Round 1 ${pos}s hit Top-12 ${r1.top12}% of the time with a ${r1.bust}% bust rate and ${r1.avgVor >= 0 ? "+" : ""}${r1.avgVor} avg VOR across 16 seasons (n=${r1.n}).` : `16 seasons of ADP vs. actual finish.`,
      fanTakeaway: `Compare RB and WR cliff curves below to see why top-tier RBs dry up faster while usable WRs run deeper.`,
      fantasyTakeaway: r2 ? `Round 2 ${pos}s drop to ${r2.top12}% Top-12 hit rate (${r2.bust}% bust). Use the VOR table to find where each position returns peak value.` : `Use the VOR table to target positions where supply drops sharply.`,
      bettingTakeaway: `Check the Sleeper vs. ESPN gaps card to spot players priced a full round differently between platforms.`,
      keyStats: [
        { label: `R1 ${pos} Top-12`, value: r1?.top12 != null ? `${r1.top12}%` : "—" },
        { label: `R1 ${pos} Bust`, value: r1?.bust != null ? `${r1.bust}%` : "—" },
        { label: `R1 Avg VOR`, value: r1?.avgVor != null ? `${r1.avgVor >= 0 ? "+" : ""}${r1.avgVor}` : "—" },
        { label: "Seasons", value: "2010–2025" },
      ],
    };
  }

  if (moduleId === "nfl-draft-strategy" && ctx.data) {
    const d = ctx.data, b = ctx.build;
    const fmtL = ({ ppr: "PPR", half: "Half-PPR", std: "Standard", all: "All formats" } as any)[d.fmt] ?? "PPR";
    const rangeL = d.range === "all" ? `${d.seasons?.[0]}–${d.seasons?.[d.seasons.length - 1]}` : d.range.replace("-", "–");
    const slotL = d.slot === "all" ? "all draft slots" : `picks ${d.slot}`;
    const builds = (d.builds ?? []).filter((x: any) => x.build !== "All teams" && x.n >= 100).sort((x: any, y: any) => (y.title ?? 0) - (x.title ?? 0));
    const best = builds[0], worst = builds[builds.length - 1];
    const scope = `${fmtL} · ${rangeL} · ${slotL}`;
    if (b && !b.n) {
      return {
        scopeBadge: scope,
        selectionLabel: b.build,
        headline: `No ${b.build} teams match this filter (${scope}). Try All formats, All slots or more seasons.`,
        fanTakeaway: b.def,
        fantasyTakeaway: `PPR has the largest sample. Standard and single-slot filters can get thin.`,
        bettingTakeaway: `Small samples swing a lot; wait for at least 150 teams before trusting a rate.`,
        keyStats: [{ label: "Teams", value: "0" }],
      };
    }
    if (b) {
      const diff = (b.title ?? 0) - d.baseline;
      return {
        scopeBadge: scope,
        selectionLabel: b.build,
        headline: `${b.build} teams won ${b.title}% of titles (${b.titles} of ${b.n.toLocaleString()}), ${Math.abs(diff) < 0.05 ? "even with" : `${diff > 0 ? "+" : ""}${diff.toFixed(1)} points vs.`} the 8.3% baseline. They made the playoffs ${b.playoff}% of the time with an average finish of ${b.finish}.`,
        fanTakeaway: b.def,
        fantasyTakeaway: diff >= 1 ? `This build has beaten a coin flip in this sample. It still loses most of the time, so draft value matters more than the label.` : diff <= -1 ? `This build has trailed the baseline here. If you go this way, you need to hit on later-round picks.` : `This build has been close to average. The players you pick matter more than the structure.`,
        bettingTakeaway: `Outcomes swing by season (see the trend line). Don't treat one year as a rule.`,
        keyStats: [
          { label: "Title rate", value: `${b.title}%` },
          { label: "Playoffs", value: `${b.playoff}%` },
          { label: "Avg finish", value: String(b.finish) },
          { label: "Teams", value: b.n.toLocaleString() },
        ],
      };
    }
    return {
      scopeBadge: scope,
      headline: best && worst ? `${best.build} has the best title rate (${best.title}%) and ${worst.build} the worst (${worst.title}%) across ${(d.fmtTeams ?? 0).toLocaleString()} real teams. A random team wins 8.3% of the time.` : `Not enough teams for this filter yet.`,
      fanTakeaway: `Tap a build card to see its full record and season trend.`,
      fantasyTakeaway: `Start RB-RB has beaten Zero RB in recent seasons, but every build loses most leagues. Use this with ADP value, not instead of it.`,
      bettingTakeaway: `Results come from completed Sleeper leagues, so they update each year as new seasons finish.`,
      keyStats: [
        { label: "Leagues", value: Math.round((d.fmtTeams ?? 0) / 12).toLocaleString() },
        { label: "Best build", value: best ? `${best.build} ${best.title}%` : "—" },
        { label: "Worst build", value: worst ? `${worst.build} ${worst.title}%` : "—" },
        { label: "Baseline", value: `${d.baseline}%` },
      ],
    };
  }

  if (moduleId === "parlay-check" && ctx.data) {
    const d = ctx.data, st = d.status ?? {};
    const names: Record<string, string> = { nfl: "NFL", nba: "NBA", mlb: "MLB", nhl: "NHL" };
    const kinds: Record<string, string> = { ml: "moneyline", spread: "spread", total: "total" };
    const valid: string[] = [], market: string[] = [];
    for (const s of Object.keys(names)) for (const k of Object.keys(kinds)) (st?.[s]?.[k] === "validated" ? valid : market).push(`${names[s]} ${k === "spread" && s === "mlb" ? "run line" : k === "spread" && s === "nhl" ? "puck line" : kinds[k]}`);
    const games = Object.values(d.history ?? {}).reduce((a: number, h: any) => a + (h?.games ?? 0), 0);
    return {
      scopeBadge: "NFL · NBA · MLB · NHL",
      headline: `Checks 1 to 10 leg parlays against ${Number(games).toLocaleString("en-US")} past games and the fees where you bet.`,
      fanTakeaway: "Every leg you add multiplies the chance down. A ticket that feels safe can still pay too little.",
      fantasyTakeaway: "Not a fantasy tool. Player props here are priced from the market, not from player history.",
      bettingTakeaway: valid.length ? `Only calibrated leg types can say BET: ${valid.join(", ")}. Calibrated means the model matches the closing market, not that it has an edge. The rest stop at CLOSE.` : "No leg type is calibrated yet, so every check stops at CLOSE.",
      keyStats: [
        { label: "Calibrated, not an edge", value: String(valid.length) },
        { label: "Market check only", value: String(market.length + 4) },
        { label: "Games of history", value: Number(games).toLocaleString("en-US") },
        { label: "Max legs", value: String(d.maxLegs ?? 10) },
      ],
    };
  }

  if (moduleId === "nhl-parlay-check" && ctx.data) {
    const d = ctx.data, h = d.history ?? {};
    const a3 = (d.avgParlay ?? []).find((x: any) => x.legs === 3);
    const s3 = d.sims?.["1y"]?.["3"]?.summary;
    const odds = (o: number | null | undefined) => (o == null ? "—" : o > 0 ? `+${o}` : String(o));
    const normal = s3?.byPricing?.normal?.profit;
    return {
      scopeBadge: `${h.from ?? ""} to ${h.through ?? ""}`,
      headline: `A favorite +2.5 won ${h.legWinPct}% of the time. Favorites lost by 3 or more in ${h.lostBy3Plus} of ${Number(h.favoriteGames ?? 0).toLocaleString("en-US")} games.`,
      fanTakeaway: `A 3-leg parlay wins about ${a3?.winPct ?? "—"}% of nights and needs to pay ${odds(a3?.breakEven)} or better to break even.`,
      fantasyTakeaway: `Bigger favorites are safer legs: -251 or shorter won +2.5 far more often than -101 to -150.`,
      bettingTakeaway: normal == null ? `Only bet when your sportsbook's price beats break-even.` : `At normal sportsbook prices, 3 legs a night ${normal >= 0 ? "made" : "lost"} $${Math.abs(normal).toLocaleString("en-US")} over the last year on $100 a night. Only bet when the price beats break-even.`,
      keyStats: [
        { label: "+2.5 wins", value: `${h.legWinPct ?? "—"}%` },
        { label: "Lost by 3+", value: String(h.lostBy3Plus ?? "—") },
        { label: "3-leg break-even", value: odds(a3?.breakEven) },
        { label: "Games", value: h.favoriteGames != null ? Number(h.favoriteGames).toLocaleString("en-US") : "—" },
      ],
    };
  }

  if (moduleId === "mlb-bullpen-fatigue" && ctx.data) {
    const d = ctx.data, s = d.summary ?? {}, t = ctx.team;
    const off = d.mode === "offseason" ? " (final 5 days of the regular season)" : "";
    if (t) {
      const tired = (t.arms ?? []).filter((a: any) => a.status === "Unavailable").map((a: any) => a.name);
      return {
        scopeBadge: `${d.mode === "offseason" ? "Offseason" : "Live"} · last 5 days`,
        selectionLabel: t.name,
        headline: `${t.name}: freshness ${t.freshness ?? "—"}/100, ${t.last3} reliever pitches in the last 3 days${off}. ${t.available} available, ${t.limited} limited, ${t.unavailable} unavailable.`,
        fanTakeaway: tired.length ? `Likely unavailable: ${tired.slice(0, 4).join(", ")}${tired.length > 4 ? "…" : ""}.` : `No relievers flagged unavailable.`,
        fantasyTakeaway: (t.freshness ?? 100) < 50 ? `A tired bullpen helps opposing hitters late in games and can cost the starter a win.` : `A rested bullpen protects leads; saves chances are more reliable.`,
        bettingTakeaway: `Tired bullpens matter most for full-game totals and late-inning live bets, less for first-5-inning lines.`,
        keyStats: [
          { label: "Freshness", value: `${t.freshness ?? "—"}/100` },
          { label: "Last 3 days", value: `${t.last3} pitches` },
          { label: "Unavailable", value: String(t.unavailable) },
          { label: "League avg L3", value: String(s.leagueLast3 ?? "—") },
        ],
      };
    }
    return {
      scopeBadge: `${d.mode === "offseason" ? "Offseason" : "Live"} · last 5 days`,
      headline: `${s.mostTaxed?.name ?? "—"} has the most taxed bullpen${off}; ${s.freshest?.name ?? "—"} has the freshest.`,
      fanTakeaway: `Pitch counts in the grid come straight from MLB box scores.`,
      fantasyTakeaway: `Closers who pitched the last two days are often unavailable tonight.`,
      bettingTakeaway: `Fade tired bullpens on full-game totals.`,
      keyStats: [
        { label: "Teams", value: String(s.teams ?? 0) },
        { label: "Games", value: String(s.games ?? 0) },
        { label: "Unavailable arms", value: String(s.unavailableArms ?? 0) },
        { label: "League avg L3", value: String(s.leagueLast3 ?? "—") },
      ],
    };
  }

  return null;
}

const GUIDES: Record<AllBreakdownId, GuideSection> = {
  "mlb-innings": {
    title: "MLB — Runs & Hits by Inning",
    overview:
      "Breaks down every MLB run, hit, scoring frequency, and hit frequency inning-by-inning (1st through 9th + Extras), with home vs. road splits and an upcoming matchup Slate Matrix.",
    viewsAndFilters: [
      {
        name: "Season Explorer — Radial Wheel",
        whatItShows:
          "9-inning radial wheel showing where scoring and hitting peak across the game (1st inning spikes, mid-game starter fatigue in innings 5–6, and late bullpen innings).",
      },
      {
        name: "Season Explorer — Team Leaderboard",
        whatItShows:
          "Ranks all 30 MLB clubs by total runs, hits, 1st-inning scoring %, and late-inning output. Click any club to drill into its individual inning profile.",
      },
      {
        name: "Season Explorer — Home vs. Road Split",
        whatItShows:
          "Compares Top-of-Inning (road offense) vs. Bottom-of-Inning (home offense) to spot ballpark effects and home-field late-inning edges.",
      },
      {
        name: "Upcoming Slate Matrix",
        whatItShows:
          "Pairs the two teams in each upcoming game (regular season, playoffs, or offseason Spring Training / Opening Day) to flag YRFI/NRFI lean, 1st-inning danger, and late-inning surge matchups.",
      },
      {
        name: "Metric & Game-Type Filters",
        whatItShows:
          "Switch between Total Runs, Total Hits, Scoring Freq % (how often at least 1 run scores in that inning), and Hit Freq % (how often at least 1 hit occurs), filtered by Regular Season, Postseason, or Combined.",
      },
    ],
    followingSport: [
      "See immediately why the 1st inning is consistently the highest-scoring frame in baseball (guaranteed top of the lineup + cold starting pitchers).",
      "Spot which teams rely on early jump-starts vs. late-inning comebacks against opposing bullpens.",
      "Compare how scoring tightens in October postseason games vs. the 162-game regular season.",
    ],
    fantasyUse: [
      "Beat the Streak (BTS): Target hitters on teams with high Hit Freq % in innings 1–5 so your pick gets early, high-probability plate appearances.",
      "DFS Stacking: Stack lineups facing teams whose 4th–6th inning scoring allowed spikes (third time through the batting order).",
      "Relief Pitcher / Saves Streaming: Avoid middle relievers on clubs that consistently surrender 7th–8th inning runs.",
    ],
    bettingUse: [
      "NRFI / YRFI (1st-Inning Run Props): Use 1st-inning Scoring Freq % and the Slate Matrix tags to identify high-probability Yes/No Run First Inning games.",
      "First 5 Innings (F5) vs. Full Game Totals: If two clubs score heavily in innings 7–9 (weak bullpens), Full Game Overs have more value than F5 Overs.",
      "Live Betting: Teams with elite 6th–9th inning scoring rates are prime live-underdog targets when trailing early.",
    ],
    glossary: [
      { term: "Scoring Freq %", meaning: "Percentage of innings in which at least 1 run is scored." },
      { term: "Hit Freq %", meaning: "Percentage of innings in which at least 1 base hit is recorded." },
      { term: "Top vs. Bot", meaning: "Top of the inning = visiting team batting; Bottom = home team batting." },
      { term: "NRFI / YRFI", meaning: "No Run First Inning / Yes Run First Inning prop market." },
    ],
  },

  "nfl-qb-betrayal": {
    title: "NFL — QB Betrayal Index",
    overview:
      "Separates a quarterback's individual passing/playmaking value (QB EPA per dropback) from how much his defense and special teams help or hurt him.",
    viewsAndFilters: [
      {
        name: "QB Performance vs. Defensive Support Scatter Plot",
        whatItShows:
          "Plots every qualified QB (60+ dropbacks) across 4 quadrants: Betrayed Stars (top-right), Elite Contenders (bottom-right), Carried by Defense (bottom-left), and Struggling Teams (top-left).",
      },
      {
        name: "QB Betrayal Leaderboard & Search",
        whatItShows:
          "Ranks QBs from most betrayed to most supported with W-L record, dropbacks, QB EPA/dropback, Defense EPA allowed/game, Points Allowed/game, and Betrayal Tier.",
      },
      {
        name: "Season Filter (Auto / 2026 / 2025 / 2024)",
        whatItShows:
          "Auto-updates with the latest live nflverse play-by-play season and lets you compare prior seasons.",
      },
    ],
    followingSport: [
      "Cut through win-loss narratives: see which QBs are playing at an elite level despite a losing record caused by a bottom-tier defense.",
      "Identify quarterbacks whose winning records are heavily cushioned by top-5 defensive support.",
    ],
    fantasyUse: [
      "Target 'Severely Betrayed' QBs and their WR1/WR2s — bad defenses create negative game scripts, forcing high pass volume and garbage-time touchdowns.",
      "Be cautious starting 'Carried by Defense' QBs in fantasy; low-scoring, run-heavy game scripts cap passing attempts and ceiling.",
    ],
    bettingUse: [
      "Game Totals (Overs): Games featuring two 'Severely Betrayed' QBs (strong offense + leaky defense) are prime Over candidates.",
      "Passing Yards & Attempts Props: Betrayed QBs routinely clear passing-attempt and yardage props when playing from behind.",
      "Fade Overvalued Records: Teams 'Carried by Defense' with negative QB EPA are prime regression candidates against strong offenses.",
    ],
    glossary: [
      { term: "QB EPA / DB", meaning: "Expected Points Added per quarterback dropback (pass, sack, or scramble). Positive = above-average play." },
      { term: "Def EPA / G", meaning: "Offensive EPA allowed by the QB's defense per game. Positive = leaky defense; Negative = elite defense." },
      { term: "Betrayal Index", meaning: "Composite score combining QB EPA/game generated plus Defensive EPA allowed minus Special Teams EPA. Higher = more betrayed." },
    ],
  },

  "nfl-punter-epa": {
    title: "NFL — Punter Field Position & EPA",
    overview:
      "Quantifies the hidden field-position battle by tracking how much Expected Points Added (EPA) each NFL punter generates, where opponents start drives, and how often opponents score touchdowns after punts.",
    viewsAndFilters: [
      {
        name: "Top KPI Cards",
        whatItShows:
          "Highlights the #1 EPA punter, qualified punter count (15+ punts), total punts tracked, and league-average opponent starting yardline.",
      },
      {
        name: "Punter Field Position & EPA Leaderboard",
        whatItShows:
          "Ranks every qualified punter by Total Punt EPA, with Avg Kick Yards, Inside-20 %, Touchback %, Avg Opponent Starting Yardline, Opponent TD % after punts, and Weapon Tier.",
      },
      {
        name: "Season Filter",
        whatItShows:
          "Automatically pulls the current NFL season from nflverse play-by-play and lets you compare past seasons.",
      },
    ],
    followingSport: [
      "See why gross punt yards alone can mislead — a 55-yard kick into the end zone (touchback to the 20) is often worth less EPA than a 42-yard directional punt pinned at the 6-yard line.",
      "Track which special-teams units consistently force opponents into 85+ yard touchdown drives.",
    ],
    fantasyUse: [
      "D/ST Streaming: Pair a solid defense with an 'Elite Weapon' punter — pinning opponents inside their own 15 increases sacks, safeties, and forced interceptions.",
      "Lower Opponent Ceiling: Opposing offenses facing elite field-position punters have fewer short fields and lower TD efficiency.",
    ],
    bettingUse: [
      "Game Totals (Unders): Matchups between two 'Elite Weapon' punters and disciplined defenses create long fields and suppress scoring, favoring Unders.",
      "Underdog Spreads: Hidden special-teams EPA (+0.12 to +0.20 per punt) quietly flips 1–2 points of expected margin in tight 3-point spreads.",
    ],
    glossary: [
      { term: "Punt EPA", meaning: "Expected Points Added on punt plays relative to league-average outcomes from the same yardline." },
      { term: "Inside 20%", meaning: "Percentage of punts downed or fair-caught inside the opponent's 20-yard line." },
      { term: "Opp Start YL", meaning: "Average yardline (from opponent's own goal line) where the opponent begins its drive after a punt. Lower is better." },
      { term: "Opp TD%", meaning: "Percentage of opponent drives immediately following a punt that end in a touchdown." },
    ],
  },

  "mlb-swing-profiles": {
    title: "MLB — Hitter Swing Profiles (Bat Tracking)",
    overview:
      "Maps every qualified MLB hitter's Statcast bat speed against swing length to reveal who generates effortless power with a compact path vs. who swings long for maximum leverage.",
    viewsAndFilters: [
      {
        name: "Bat Speed vs. Swing Length Scatter Map",
        whatItShows:
          "4-quadrant Statcast map separating Compact Whips (fast + short), Power Levers (fast + long), Contact Precision (short + controlled), and Balanced Paths.",
      },
      {
        name: "Archetype Filter Pills & Search",
        whatItShows:
          "Filter the hitter table by Compact Whip, Power Lever, Contact Precision, or Balanced Path, or search any individual batter.",
      },
      {
        name: "Statcast Bat-Tracking Table",
        whatItShows:
          "Shows Avg Bat Speed (mph), Swing Length (ft), Fast Swing Rate %, Squared-Up %, Blast %, Whiff %, and Batter Run Value.",
      },
    ],
    followingSport: [
      "Understand why two .280 hitters look completely different: a 'Compact Whip' crushes high-velocity fastballs inside, while a 'Contact Precision' hitter rarely whiffs and sprays line drives.",
      "Watch Blast % (fast swing + squared-up contact simultaneously) — it is one of the strongest predictors of sustained extra-base power.",
    ],
    fantasyUse: [
      "Buy-Low / Breakout Targets: Hitters with top-tier Bat Speed and Blast % whose batting average lags early in the season are prime positive-regression targets.",
      "Beat the Streak / High-Floor DFS: Favor 'Contact Precision' and 'Compact Whip' profiles with low Whiff % and high Squared-Up %.",
      "Home Run Upside: Target 'Power Lever' and 'Compact Whip' hitters with Fast Swing Rate > 40%.",
    ],
    bettingUse: [
      "Total Bases & Home Run Props: Prioritize hitters with both high Bat Speed (74+ mph) and Blast % (>14%) facing fly-ball pitchers.",
      "Hitter Strikeout Props: 'Power Lever' hitters with long swing lengths (>7.5 ft) and high Whiff % are vulnerable to high-IVB four-seamers and sweepers.",
    ],
    glossary: [
      { term: "Bat Speed", meaning: "Average speed of the sweet spot of the bat (mph) on competitive swings." },
      { term: "Swing Length", meaning: "Total distance (feet) the bat barrel travels during the swing. Shorter = quicker to the zone." },
      { term: "Squared-Up %", meaning: "How often a swing captures at least 80% of the maximum possible exit velocity." },
      { term: "Blast %", meaning: "Swings that are both fast AND squared up — the highest-value contact in baseball." },
    ],
  },

  "mlb-pitch-movement": {
    title: "MLB — Pitcher Movement Fingerprints",
    overview:
      "Visualizes every qualified MLB pitcher's unique movement fingerprint by plotting Horizontal Break against Induced Vertical Break (IVB) for each pitch in their arsenal.",
    viewsAndFilters: [
      {
        name: "Pitcher Selector & Search",
        whatItShows:
          "Pick any of 200+ qualified pitchers (by name or team) to inspect their full pitch-type repertoire, velocity, and handedness.",
      },
      {
        name: "Movement Fingerprint SVG Plot",
        whatItShows:
          "Plots each pitch by Horizontal Break (X-axis) and Induced Vertical Break (Y-axis). Larger circles represent higher pitch usage %.",
      },
      {
        name: "Arsenal Breakdown Table",
        whatItShows:
          "Lists Usage %, Avg Velocity, IVB (inches), Horizontal Break (inches), and movement above/below MLB average for each pitch type.",
      },
    ],
    followingSport: [
      "See what makes elite pitchers unhittable: wide separation ('Arsenal Spread') between pitches that tunnel out of the same release point.",
      "High-IVB four-seamers (+17\" or more) appear to 'rise' through the top of the zone, generating whiffs even at 93–94 mph.",
    ],
    fantasyUse: [
      "Strikeout Upside: Target pitchers with wide Arsenal Spread (35\"+) or outlier IVB/Sweeper horizontal break — they maintain high K/9 even when velocity dips.",
      "Matchup Checks: Cross-check a pitcher's primary pitch movement against opposing hitters' swing profiles (long-swing hitters struggle against high-IVB fastballs).",
    ],
    bettingUse: [
      "Pitcher Strikeout Props (Overs): Pitchers with +2\" or more movement above league average on their primary put-away pitch consistently outperform K projections.",
      "NRFI / Under Spots: Starters with 4+ distinct movement clusters limit first-time-through-the-order hard contact.",
    ],
    glossary: [
      { term: "IVB (Induced Vertical Break)", meaning: "Vertical movement caused by spin (ignoring gravity). High positive IVB = 'rising' fastball; negative = sharp curveball drop." },
      { term: "HB (Horizontal Break)", meaning: "Side-to-side movement in inches (arm-side run vs. glove-side sweep)." },
      { term: "Arsenal Spread", meaning: "Combined vertical + horizontal range across a pitcher's repertoire — wider separation makes pitches harder to read." },
    ],
  },

  "mlb-october-shifts": {
    title: "MLB — October Shifts (Reg vs. Postseason)",
    overview:
      "Directly compares official regular-season production against October postseason performance for every qualified playoff hitter and pitcher to quantify how the game changes in the playoffs.",
    viewsAndFilters: [
      {
        name: "League-Wide October Shift KPIs",
        whatItShows:
          "Displays the overall league OPS shift, ERA shift, biggest October riser, and biggest October faller for the selected season.",
      },
      {
        name: "Hitters vs. Pitchers Toggle + Search",
        whatItShows:
          "Switch between qualified postseason hitters (12+ PA) and pitchers (4+ IP) to inspect Reg vs. Oct OPS, K%, ERA, and K/9 deltas.",
      },
      {
        name: "Season Filter",
        whatItShows:
          "Auto-loads the latest completed/active postseason and lets you compare 2026, 2025, and 2024.",
      },
    ],
    followingSport: [
      "See the 'October Tax' in real numbers: league-wide OPS typically drops and strikeout rates rise because teams face only top-3 starters and high-leverage bullpen arms.",
      "Spot true playoff risers whose plate discipline (lower K% shift) holds up against elite velocity.",
    ],
    fantasyUse: [
      "Postseason DFS / Playoff Pools: Favor hitters whose K% stays flat or drops in October and high-leverage relievers who gain K/9 in short bursts.",
      "Dynasty / Next-Season Drafts: Beware overpaying for small-sample October hot streaks if a hitter's underlying regular-season profile was mediocre.",
    ],
    bettingUse: [
      "Postseason Unders: When league OPS drops meaningfully in October while starter/bullpen usage tightens, Under totals historically gain an edge.",
      "Series & Player Props: Track pitchers whose ERA drops and K/9 rises in October when evaluating postseason strikeout and outs-recorded props.",
    ],
    glossary: [
      { term: "OPS Shift", meaning: "Postseason OPS minus Regular Season OPS. Positive (green) = performed better in October." },
      { term: "K% Shift", meaning: "Postseason Strikeout % minus Regular Season K%. Negative (green) = made more contact in October." },
      { term: "ERA Shift", meaning: "Postseason ERA minus Regular Season ERA. Negative (green) = pitched better in October." },
    ],
  },

  "mlb-postseason-pool": {
    title: "MLB — Postseason Bonus Pool & Pay Leverage",
    overview:
      "Connects live MLB postseason bracket finishes with MLB's official CBA players' pool distribution formula (36% / 24% / 12% / 3.25% / 0.75%) to show how much a playoff run actually pays each roster.",
    viewsAndFilters: [
      {
        name: "Top Pool & Champion KPIs",
        whatItShows:
          "Shows the season's World Series Champion, estimated champion full-share payout, pre-arb league-minimum pay boost %, and total players' pool.",
      },
      {
        name: "Interactive Roster Pay Leverage Calculator",
        whatItShows:
          "Select any postseason finish round and player base salary preset ($780K Min, $2.5M Arb, $12M Vet, $35M Star) to calculate the exact bonus check and % salary increase.",
      },
      {
        name: "Postseason Clubs & Estimated Shares Table",
        whatItShows:
          "Lists every playoff team from the live MLB bracket with its pool share %, total club pool, estimated full share, and minimum-salary boost.",
      },
    ],
    followingSport: [
      "Understand why postseason runs are life-changing financially for young, pre-arbitration rosters: a World Series full share can equal +70% to +80% of a rookie's entire annual salary, compared to ~1.5% for a $35M superstar.",
      "See how quickly pool shares jump between Wild Card (0.75%), Division Series (3.25%), LCS (12%), and World Series (24%–36%).",
    ],
    fantasyUse: [
      "Late-Season Motivation & Call-Ups: Contending clubs with young pre-arb cores often have extra clubhouse energy during September wild-card pushes and clinching series.",
    ],
    bettingUse: [
      "September & Wild Card Series Context: While talent still drives odds, young, low-payroll contenders fighting for a Wild Card or LDS berth have massive per-player financial upside compared to eliminated teams.",
      "Series Pricing Awareness: Remember that the biggest jump in pool payout occurs by winning the LDS (3.25% → 12% per club).",
    ],
    glossary: [
      { term: "Players' Pool", meaning: "Gate-receipt pool funded by MLB postseason games and split strictly by CBA round percentages." },
      { term: "Full Share", meaning: "One full player share voted by teammates (typically ~66–79 full shares plus partial shares per club)." },
      { term: "Pay Leverage", meaning: "Full-share bonus divided by a player's annual base salary — highest for pre-arbitration league-minimum players." },
    ],
  },
  "mlb-luck-meter": {
    title: "MLB — Luck Meter (Actual vs. Expected)",
    overview: "Compares every hitter's actual BA, SLG and wOBA with Statcast expected stats, and every pitcher's ERA with xERA, to find who has been lucky or unlucky.",
    viewsAndFilters: [
      { name: "Actual vs. Expected Scatter", whatItShows: "Each dot is a player. The gold line is where actual equals expected; distance from it is luck." },
      { name: "Hitters / Pitchers Toggle", whatItShows: "Switch between hitter wOBA vs. xwOBA and pitcher ERA vs. xERA." },
      { name: "Unlucky (Buy) / Lucky (Sell) Filters", whatItShows: "Show only players with a meaningful gap (.020 wOBA or 0.50 ERA)." },
    ],
    followingSport: [
      "Expected stats use exit velocity, launch angle and sprint speed, removing defense and ballpark noise.",
      "Over a full season, actual stats tend to move toward expected stats.",
    ],
    fantasyUse: [
      "Buy-low: hitters with xwOBA well above wOBA and pitchers with ERA well above xERA.",
      "Sell-high: players whose results are running well ahead of their contact quality.",
    ],
    bettingUse: [
      "Markets often price players off surface stats, so large luck gaps can create mispriced player props and totals.",
    ],
    glossary: [
      { term: "xwOBA", meaning: "Expected weighted on-base average based on quality of contact, strikeouts and walks." },
      { term: "xERA", meaning: "Expected ERA, built from xwOBA allowed and converted to the ERA scale." },
      { term: "Luck gap", meaning: "Expected minus actual (hitters) or ERA minus xERA (pitchers). Positive = unlucky." },
    ],
  },
  "mlb-hr-quality": {
    title: "MLB — Home Run Quality (HR vs. xHR)",
    overview: "Replays every home run in all 30 MLB parks to show which hitters deserve more homers, which have been lucky, and how many of their shots were no-doubters.",
    viewsAndFilters: [
      { name: "HR vs. xHR Scatter", whatItShows: "Actual homers vs. expected homers. Below the line = due for more." },
      { name: "Due for More / Running Hot Filters", whatItShows: "Show hitters 2+ homers below or above their expected total." },
      { name: "No-Doubter Bar", whatItShows: "Each hitter's homers split into no-doubters (30 parks), mostly gone (8–29) and doubters (7 or fewer)." },
    ],
    followingSport: ["A no-doubter would clear the fence in every ballpark; a doubter only in a handful.", "Home run trot time is included for fun."],
    fantasyUse: ["Hitters with fewer homers than xHR are power buy-lows.", "High no-doubter rates signal repeatable power."],
    bettingUse: ["Combine 'Due for More' hitters with hitter-friendly parks and fly-ball pitchers for HR props."],
    glossary: [
      { term: "xHR", meaning: "Expected home runs: how many of a hitter's batted balls would be homers in an average park." },
      { term: "No-doubter", meaning: "A home run that would leave all 30 MLB parks." },
      { term: "Doubter", meaning: "A home run that would leave 7 or fewer parks." },
    ],
  },
  "mlb-speed-steals": {
    title: "MLB — Speed & Stolen Base Edges",
    overview: "Combines Statcast sprint speed with basestealing run value for runners, and running-game data for pitchers, to find stolen-base edges.",
    viewsAndFilters: [
      { name: "Runners View", whatItShows: "Sprint speed vs. basestealing runs for runners with 3+ attempts." },
      { name: "Pitchers View", whatItShows: "Steal attempt rate allowed vs. run-game runs prevented. Bottom = easiest to run on." },
      { name: "Search & Table", whatItShows: "Sprint speed, home-to-first time, bolts, SB/CS, attempt rate, lead distance and steal runs." },
    ],
    followingSport: ["Sprint speed is feet per second in a runner's fastest one-second window.", "MLB average is about 27 ft/s; 30+ is elite."],
    fantasyUse: ["Target efficient runners with positive steal runs.", "Start speedsters against pitchers in the bottom of the Pitchers view."],
    bettingUse: ["Stolen-base props hit best when a fast, aggressive runner faces a pitcher who allows steals."],
    glossary: [
      { term: "Bolt", meaning: "A run with sprint speed of 30 ft/s or faster." },
      { term: "Steal runs", meaning: "Runs added by stolen-base attempts, net of caught stealing." },
      { term: "Runs prevented", meaning: "Runs a pitcher saves (or allows) through the running game, including pickoffs." },
    ],
  },
  "mlb-swing-take": {
    title: "MLB — Swing / Take Run Value",
    overview: "Credits runs for every swing and take, split by Savant's four attack regions: Heart, Shadow, Chase and Waste.",
    viewsAndFilters: [
      { name: "Region Bars (Top 15)", whatItShows: "Four mini diverging bars per player — Heart, Shadow, Chase, Waste — with total runs on the right." },
      { name: "Sort Pills", whatItShows: "Re-rank by total or by any single region." },
      { name: "Hitters / Pitchers Toggle", whatItShows: "Hitter runs gained or pitcher runs saved." },
    ],
    followingSport: ["Heart = middle of the zone, Shadow = edges, Chase = just off the plate, Waste = well outside."],
    fantasyUse: ["Strong chase-region value means walks and OBP should hold up.", "Heart damage points to power upside."],
    bettingUse: ["Heart-damage hitters punish pitch-to-contact starters; chase-region pitchers fuel strikeout overs."],
    glossary: [
      { term: "Run value", meaning: "Change in expected runs from a pitch outcome, summed across the season." },
      { term: "Shadow zone", meaning: "The band around the edge of the strike zone, about one baseball wide on each side." },
    ],
  },
  "mlb-plate-discipline": {
    title: "MLB — Plate Discipline Archetypes",
    overview: "Maps every hitter with 200+ PA by chase rate and whiff rate, then sorts them into approach archetypes.",
    viewsAndFilters: [
      { name: "Chase % vs. Whiff % Scatter", whatItShows: "Bottom-left = Elite Eye; top-right = Free Swinger. Dashed lines mark league average." },
      { name: "Archetype Filters", whatItShows: "Elite Eye, Patient Power, Bat-to-Ball, Contact Chaser, Free Swinger and Balanced — each defined against this season's league averages." },
      { name: "Discipline Table", whatItShows: "Chase, zone swing, whiff, K%, BB%, xwOBA and barrel rate." },
    ],
    followingSport: ["Chase rate measures pitch selection; whiff rate measures bat-to-ball skill."],
    fantasyUse: ["Elite Eye hitters provide stable floors.", "Free Swingers are boom-or-bust."],
    bettingUse: ["Free Swingers against high-whiff pitchers are prime batter strikeout overs; Elite Eye hitters lean unders."],
    glossary: [
      { term: "Chase %", meaning: "Swings at pitches outside the strike zone divided by pitches outside the zone." },
      { term: "Whiff %", meaning: "Swinging strikes divided by total swings." },
      { term: "Elite Eye", meaning: "Chase and whiff rates both 3+ points below the league average." },
      { term: "Free Swinger", meaning: "Chase and whiff rates both 3+ points above the league average." },
    ],
  },
  "nfl-qb-zones": {
    title: "NFL — QB Passing Zones",
    overview: "Splits every pass attempt into 12 zones (4 depth bands by left / middle / right) for every QB and every pass defense, compared with the league in the same zone.",
    viewsAndFilters: [
      { name: "Zone Heat Map", whatItShows: "Pick a QB or a defense. Each cell shows the chosen metric, attempts and the league value; green is good for the offense." },
      { name: "Metric Pills", whatItShows: "EPA per attempt, completion %, yards per attempt or share of attempts." },
      { name: "Table", whatItShows: "Short, intermediate and deep EPA, deep completion %, deep attempt rate and middle-of-field rate." },
    ],
    followingSport: ["Depth uses air yards (how far the ball travels past the line of scrimmage)."],
    fantasyUse: ["Find receivers whose QB is efficient in the zones the next defense gives up."],
    bettingUse: ["Zone mismatches drive passing-yards and longest-completion edges."],
    glossary: [
      { term: "EPA", meaning: "Expected points added: the change in expected points from before the play to after it." },
      { term: "Air yards", meaning: "Distance the pass travels in the air past the line of scrimmage." },
    ],
  },
  "nfl-rush-direction": {
    title: "NFL — Rush Direction",
    overview: "Every designed run split into seven gaps across the offensive line, for every rusher and every run defense.",
    viewsAndFilters: [
      { name: "Lane Chart", whatItShows: "Bars by gap over an offensive-line diagram; the red dashed line is the league average. Compare a rusher with any defense." },
      { name: "Metric Pills", whatItShows: "Yards per carry, success rate, 10+ yard run rate or share of carries." },
      { name: "Table", whatItShows: "Inside vs outside YPC, success rate, explosive rate and best (or weakest) gap." },
    ],
    followingSport: ["Scrambles and kneels are excluded; only designed runs count."],
    fantasyUse: ["A rusher's best gap against a defense's weakest gap is a strong matchup signal."],
    bettingUse: ["Leaky edges support longest-rush overs for outside runners."],
    glossary: [
      { term: "Success rate", meaning: "Share of runs with positive EPA." },
      { term: "End / Tackle / Guard", meaning: "Outside the tackle, between guard and tackle, and between center and guard." },
    ],
  },
  "nfl-usage": {
    title: "NFL — Usage & Air Yards",
    overview: "Season target share, air-yards share, WOPR, RACR and aDOT for every pass catcher with 15+ targets.",
    viewsAndFilters: [
      { name: "Target vs Air-Yards Scatter", whatItShows: "Top-right = alpha options; above the diagonal = deep threats; below = short-area volume." },
      { name: "Position Filters", whatItShows: "WR, TE or RB." },
      { name: "Table", whatItShows: "Games, targets, shares, WOPR, RACR, aDOT and receiving line." },
    ],
    followingSport: ["Shares are averaged across the games a player appeared in."],
    fantasyUse: ["WOPR is one of the most predictive public stats for future receiving fantasy points."],
    bettingUse: ["Big air share with a low RACR flags positive yardage regression."],
    glossary: [
      { term: "WOPR", meaning: "Weighted opportunity rating: 1.5 × target share + 0.7 × air-yards share." },
      { term: "RACR", meaning: "Receiver air conversion ratio: receiving yards divided by air yards." },
      { term: "aDOT", meaning: "Average depth of target in air yards." },
    ],
  },
  "nfl-pressure-blitz": {
    title: "NFL — Pressure & Blitz",
    overview: "Blitz rate, pass rushers, pressure rate and EPA allowed for every defense, plus how every QB performs blitzed vs not and pressured vs clean. Charting is FTN Data via nflverse.",
    viewsAndFilters: [
      { name: "Defenses Scatter", whatItShows: "Blitz % vs pressure %; top-left defenses get home without blitzing." },
      { name: "Quarterbacks Scatter", whatItShows: "EPA with no blitz vs EPA when blitzed; above the diagonal means better vs the blitz." },
      { name: "Tables", whatItShows: "Blitz, rushers, pressure, sack rate and EPA splits." },
    ],
    followingSport: ["Pressure is a proxy: a sack, a QB hit or the QB charted out of the pocket."],
    fantasyUse: ["QBs with poor pressured EPA lose floor against high-pressure fronts."],
    bettingUse: ["High sack-rate defenses support sack overs and passing-yards unders."],
    glossary: [
      { term: "Blitz", meaning: "A play where FTN charted one or more blitzers (extra rushers beyond the usual four)." },
      { term: "Dropback", meaning: "A pass attempt, sack or scramble." },
    ],
  },
  "nfl-play-style": {
    title: "NFL — Play-Style Tendencies",
    overview: "How often each offense uses play-action, pre-snap motion, RPOs, screens, shotgun and no-huddle, plus box counts and receiver drops. Charting is FTN Data via nflverse.",
    viewsAndFilters: [
      { name: "Motion vs Play-Action Scatter", whatItShows: "Top-right = scheme-heavy offenses; green dots gain EPA from play-action." },
      { name: "Offenses Table", whatItShows: "All tendency rates, average box and EPA with and without play-action." },
      { name: "Receivers Table", whatItShows: "Catchable %, drops, drop rate, contested rate and created receptions." },
    ],
    followingSport: ["Rates use FTN-charted plays only."],
    fantasyUse: ["No-huddle and motion-heavy offenses tend to create more volume and easier targets."],
    bettingUse: ["No-huddle rate is a quick pace signal for totals."],
    glossary: [
      { term: "RPO", meaning: "Run-pass option: the QB decides after the snap whether to hand off or throw." },
      { term: "Box count", meaning: "Defenders lined up near the line of scrimmage at the snap." },
    ],
  },
  "nfl-epa-wp": {
    title: "NFL — EPA & Win Probability",
    overview: "Offense and defense EPA per play for every team, weekly trends and a play-by-play win-probability chart for every game.",
    viewsAndFilters: [
      { name: "EPA Map", whatItShows: "Offense EPA vs defense EPA allowed (up = better defense). Click a team for its weekly trend." },
      { name: "Win Probability", whatItShows: "Pick a week and game; numbered dots mark the six biggest win-probability swings." },
      { name: "Table", whatItShows: "Teams ranked by net EPA with success rates." },
    ],
    followingSport: ["Win probability comes from the nflverse model and is shown for the home team."],
    fantasyUse: ["Efficient offenses create more scoring chances for their skill players."],
    bettingUse: ["When net EPA ranks and point spreads disagree, the gap can point to value."],
    glossary: [
      { term: "Net EPA", meaning: "Offense EPA per play minus defense EPA per play allowed." },
      { term: "WPA", meaning: "Win probability added by a single play." },
    ],
  },
  "mlb-park-factors": {
    title: "MLB — Park Factors",
    overview: "Statcast park factors for every MLB ballpark: how much each park raises or lowers home runs, runs, hits, doubles, triples, wOBA, hard contact, strikeouts and walks, split by left- and right-handed hitters.",
    viewsAndFilters: [
      { name: "Factor bars", whatItShows: "All parks ranked for the chosen stat. Bars start at 100 (neutral); red helps hitters, blue helps pitchers." },
      { name: "1-year / 3-year", whatItShows: "Single-season factors react faster; 3-year rolling factors are steadier." },
      { name: "All / LHB / RHB", whatItShows: "Shows the park effect for one side of the plate." },
      { name: "Park detail", whatItShows: "Tap a park for every stat split by LHB, RHB and all hitters." },
    ],
    followingSport: ["Factors compare results in a park to what the same hitters and pitchers do elsewhere."],
    fantasyUse: ["Stream pitchers in low-run parks and start platoon hitters where their side gets a big HR boost."],
    bettingUse: ["Use side-specific HR factors with the lineup's handedness for HR props and totals."],
    glossary: [
      { term: "Park factor", meaning: "Index where 100 is average; 110 means 10% more of that stat than a neutral park." },
      { term: "xwOBAcon", meaning: "Expected wOBA on contact, based on exit velocity and launch angle." },
    ],
  },
  "mlb-umpire-zones": {
    title: "MLB — Umpire Zones",
    overview: "Home-plate umpire scorecards: accuracy, accuracy above expected, consistency, run impact, which side missed calls help, and ABS challenge results.",
    viewsAndFilters: [
      { name: "Accuracy map", whatItShows: "Accuracy above expected vs. runs gained by hitters per game. Tap an umpire for a summary." },
      { name: "Sort pills", whatItShows: "Rank by accuracy, hitter-friendly, pitcher-friendly, run impact or ABS overturn rate." },
      { name: "Min games", whatItShows: "Hide umpires with fewer than 10 games behind the plate." },
    ],
    followingSport: ["Grades come from UmpScorecards and use the official ABS strike zone."],
    fantasyUse: ["Pitcher-friendly umpires give a small edge to strikeout-heavy starters."],
    bettingUse: ["Umpire lean is a tiebreaker for totals and strikeout props; the effect is a fraction of a run per game."],
    glossary: [
      { term: "Accuracy above expected", meaning: "Actual accuracy minus what an average umpire would get on the same pitches." },
      { term: "Consistency", meaning: "How often his calls match his own zone across the game." },
      { term: "Hitter favor", meaning: "Net runs that missed calls added for batters per game (negative helps pitchers)." },
      { term: "ABS overturn", meaning: "Share of automated ball-strike challenges that reversed his call." },
    ],
  },
  "nfl-adp-history": {
    title: "NFL — ADP vs. Finish History",
    overview: "Joins 16 seasons (2010–2025) of 12-team ADP to actual nflverse fantasy points to show hit rates, bust rates, positional cliff curves, value over replacement (VOR), and Sleeper vs. ESPN pricing gaps.",
    viewsAndFilters: [
      { name: "Scoring", whatItShows: "PPR (default), Half-PPR or Standard." },
      { name: "Hit & Bust Table", whatItShows: "Top-12, Top-24 (RB/WR) and Bust rates by draft round and position." },
      { name: "VOR by Round", whatItShows: "Average points above replacement (RB25, WR30, QB13, TE13) returned by each position in rounds 1–12." },
      { name: "Positional Cliff Curves", whatItShows: "Average season points by finish rank across 2010–2025, 2023–2025 or 2010–2016." },
      { name: "Sleeper vs. ESPN Gaps", whatItShows: "Biggest ADP differences between ESPN 2026 live ADP, Sleeper 2025 real-league ADP and FFC." },
    ],
    followingSport: ["Updated each draft season with live ESPN ADP and new completed nflverse/Sleeper seasons."],
    fantasyUse: ["Spot the exact rounds where RB value cliffs and WR value holds up.", "Exploit platform ADP gaps when drafting on ESPN vs. Sleeper."],
    bettingUse: ["Historical hit rates calibrate expectations for player-season totals and award futures."],
    glossary: [
      { term: "Hit", meaning: "Top-12 finish at the position (or Top-24 for RB/WR)." },
      { term: "Bust", meaning: "Finished outside Top-36 (RB/WR) or outside Top-24 (QB/TE)." },
      { term: "VOR", meaning: "Value Over Replacement: season points minus the replacement starter baseline (RB25, WR30, QB13, TE13)." },
    ],
  },
  "nfl-draft-strategy": {
    title: "NFL — Draft Strategy Outcomes",
    overview: "How common fantasy draft builds (RB-RB, WR-WR, Zero RB, Hero RB and more) actually finished in thousands of completed Sleeper leagues: 12 teams, 1 QB, redraft, snake drafts. PPR is the default.",
    viewsAndFilters: [
      { name: "Scoring", whatItShows: "PPR (default), Half-PPR, Standard or all formats combined. Standard has few public leagues, so it's noisy." },
      { name: "Draft slot", whatItShows: "Split results by where the team picked: 1–4, 5–8 or 9–12." },
      { name: "Seasons", whatItShows: "All seasons, the 2023–2025 window used in the video, or one year." },
      { name: "Build cards", whatItShows: "Title rate vs. the 8.3% baseline, playoff rate, average regular-season finish and a points index (100 = league average)." },
      { name: "Trend line", whatItShows: "Title rate by season for RB-RB, WR-WR, Zero RB and the build you tap." },
      { name: "Draft board", whatItShows: "A real completed draft with the champion and a Zero RB team highlighted." },
    ],
    followingSport: ["Each finished season is added automatically once Sleeper marks it complete; the 2026 season joins after the fantasy playoffs."],
    fantasyUse: ["Use the slot table to see which builds work best from your draft position.", "Combine with ADP value: a build is only as good as the players in it."],
    bettingUse: ["Season-to-season swings are large, so treat one year's results with caution."],
    glossary: [
      { term: "Zero RB", meaning: "No running back in rounds 1–3." },
      { term: "Hero RB", meaning: "Exactly one RB in rounds 1–2, then no other RB until round 6." },
      { term: "Robust RB", meaning: "Three or more RBs in rounds 1–4." },
      { term: "Early QB / TE", meaning: "A quarterback or tight end taken in rounds 1–3." },
      { term: "Title rate", meaning: "Share of teams that won the league championship. In 12-team leagues, 8.3% is average." },
      { term: "Points index", meaning: "Team season points divided by the league average, times 100." },
    ],
  },
  "parlay-check": {
    title: "All Sports · Parlay Check",
    overview: "Prices any 1 to 10 leg parlay across the NFL, NBA, MLB and NHL: the chance it wins, the break-even price after Kalshi, Polymarket or sportsbook fees, and BET, CLOSE or PASS on the price you were offered. Information only; never added to Best Bets.",
    viewsAndFilters: [
      { name: "Status boxes", whatItShows: "For each sport, whether moneylines, spreads and totals are calibrated (the model matched the closing market out of sample; that is not an edge). Player props are always a market check only." },
      { name: "Check a parlay", whatItShows: "Pick tonight's games or type one by hand, add legs (moneyline, spread, total or player prop), type the ticket price in American, decimal or contract format, and pick where you bet." },
      { name: "Result", whatItShows: "Chance the ticket wins, fair price, break-even after fees, expected result per $100, and the verdict with one sentence why. Each leg shows its own chance and label." },
      { name: "History chart", whatItShows: "Running result of $100 a night on the night's biggest favorites at real closing prices over the last year." },
    ],
    followingSport: ["Finished games are added automatically from free public scoreboards. Tonight's lines refresh every 10 minutes."],
    fantasyUse: ["Not a fantasy tool."],
    bettingUse: [
      "Only bet when the price beats break-even after fees. Kalshi takers pay up to 1.75 cents per contract at 50 cents.",
      "Same-game legs are priced together from similar past games. Same-game tickets with a player prop are marked correlation not measured and never say BET.",
      "Contracts bought one at a time on Kalshi or Polymarket are separate bets, not a parlay; each is checked on its own.",
    ],
    glossary: [
      { term: "Break-even", meaning: "The chance a ticket needs to win for the price, after fees, to come out even over time." },
      { term: "Expected return", meaning: "Chance divided by break-even, minus 1. +10% means about $10 profit per $100 over time." },
      { term: "BET / CLOSE / PASS", meaning: "BET is above +5% expected return, PASS below -5%, CLOSE in between. The cushion grows after 4 legs and for thin data." },
      { term: "Market check only", meaning: "The chance comes from the market price itself, so the check can say whether the ticket price is fair but never BET." },
      { term: "Thin data", meaning: "Fewer than 200 similar past games (150 for same-game combinations), so the cushion widens by 2 points." },
    ],
  },
  "nhl-parlay-check": {
    title: "NHL — Parlay Check: Favorites +2.5",
    overview: "Shows how often NHL favorites win at +2.5 goals, what price a 2 to 4 leg parlay needs to break even, and whether tonight's sportsbook price is a BET, CLOSE or PASS. Information only; never added to Best Bets.",
    viewsAndFilters: [
      { name: "Top numbers", whatItShows: "How often one favorite +2.5 wins, and how often 3-leg and 4-leg parlays win, with their break-even prices." },
      { name: "Tonight's parlay builder", whatItShows: "Tonight's favorites with DraftKings moneylines and each one's chance to win at +2.5. Tick 2 to 4, type your sportsbook's parlay price, and get BET, CLOSE or PASS with one sentence why." },
      { name: "History chart", whatItShows: "Running result of $100 a night on the night's biggest favorites at +2.5 over 1 or 2 years, at fair, normal and expensive prices." },
      { name: "Price-band table", whatItShows: "How often favorites lost by 3 or more at -101 to -150, -151 to -250 and -251 or shorter." },
    ],
    followingSport: ["Finished games are added automatically from the NHL API and ESPN's DraftKings closing lines. Tonight's lines refresh every 10 minutes."],
    fantasyUse: ["Not a fantasy tool. Big favorites losing by 3 or more is rare, which can help when judging blowout risk."],
    bettingUse: [
      "Only bet when your price beats break-even. A bet that wins most nights still loses money if it pays too little.",
      "Three legs a night won about 70% of nights but lost money at normal sportsbook prices. Four legs lost money even at fair prices.",
      "Shop prices between sportsbooks and use profit boosts; the price is where any profit comes from.",
    ],
    glossary: [
      { term: "+2.5", meaning: "The favorite can lose by up to 2 goals and the bet still wins." },
      { term: "Break-even price", meaning: "The price where wins and losses cancel out over time for a given win chance." },
      { term: "BET / CLOSE / PASS", meaning: "BET means the price is more than 10 cents better than break-even, CLOSE means within 10 cents, PASS means more than 10 cents worse." },
      { term: "Margin", meaning: "The sportsbook's built-in cut. History prices are estimated at 0%, about 3% and about 6% per leg." },
    ],
  },
  "mlb-bullpen-fatigue": {
    title: "MLB — Bullpen Fatigue",
    overview: "Every reliever's pitch count over the last five days from MLB box scores, with availability status and a 0–100 freshness score for each bullpen.",
    viewsAndFilters: [
      { name: "Freshness list", whatItShows: "All 30 bullpens from most tired to freshest. Tap a team." },
      { name: "Workload grid", whatItShows: "Pitches thrown by each reliever on each of the last five days; darker = more pitches." },
      { name: "Status", whatItShows: "Available, Limited or Unavailable based on back-to-back days, recent pitch counts and 3-of-4-day use." },
    ],
    followingSport: ["Refreshes every 15 minutes during the season. In the offseason it shows the final 5 days of the regular season."],
    fantasyUse: ["Closers flagged Unavailable are unlikely to get a save chance tonight."],
    bettingUse: ["Tired bullpens matter most for full-game totals and late live bets, not first-5-inning lines."],
    glossary: [
      { term: "Freshness", meaning: "0–100 score; lower means the bullpen threw more pitches recently, weighted toward yesterday." },
      { term: "B2B", meaning: "Pitched on back-to-back days." },
    ],
  },
};

export function LiveDataSummaryCard({
  moduleId,
  liveContext,
  onClearSelection,
}: {
  moduleId: AllBreakdownId;
  liveContext?: any;
  onClearSelection?: () => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const live = buildLiveInsight(moduleId, liveContext);
  if (!live) return null;

  return (
    <div
      className={`bg-card border-2 rounded-xl overflow-hidden shadow-xs ${
        live.selectionLabel ? "border-amber-500/50" : "border-primary/30"
      }`}
      data-testid={`live-data-summary-${moduleId}`}
    >
      <div className={`px-3 sm:px-4 py-2 border-b border-border/60 flex items-center justify-between flex-wrap gap-2 ${
        live.selectionLabel ? "bg-amber-500/10" : "bg-primary/5"
      }`}>
        <div className="flex items-center gap-2 text-primary flex-wrap">
          <Sparkles size={15} className={live.selectionLabel ? "text-amber-400" : "text-primary"} />
          <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wide">
            Live Data Summary<span className="hidden sm:inline font-semibold normal-case tracking-normal text-muted-foreground"> · {live.selectionLabel ? "Chart Selection" : "Current View"}</span>
          </h3>
          {live.selectionLabel && (
            <span
              className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-800 border border-amber-500/40"
              data-testid={`chart-selection-chip-${moduleId}`}
            >
              {live.selectionLabel}
              {onClearSelection && (
                <button
                  type="button"
                  onClick={onClearSelection}
                  className="ml-0.5 rounded-full hover:bg-amber-500/30 p-0.5"
                  aria-label="Clear chart selection"
                  data-testid={`btn-clear-chart-selection-${moduleId}`}
                >
                  <X size={11} />
                </button>
              )}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono font-semibold px-2.5 py-0.5 rounded-full bg-background/80 text-primary border border-primary/25">
            {live.scopeBadge}
          </span>
          <button
            type="button"
            onClick={() => setExpanded(v => !v)}
            className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent"
            aria-label={expanded ? "Collapse live summary" : "Expand live summary"}
          >
            {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="p-3 sm:p-4 space-y-2.5">
          <p className="text-xs sm:text-sm font-semibold text-foreground leading-relaxed">
            {live.headline}
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {live.keyStats.map(st => (
              <div key={st.label} className="rounded-lg border border-border/70 bg-background/60 px-2.5 py-1.5">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">{st.label}</p>
                <p className="text-xs font-extrabold font-mono text-foreground mt-0.5 truncate">{st.value}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-2">
            <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-2.5 space-y-1">
              <p className="text-[11px] font-extrabold uppercase tracking-wide text-sky-700 flex items-center gap-1.5">
                <Tv size={13} /> For Fans
              </p>
              <p className="text-xs text-foreground/90 leading-relaxed">{live.fanTakeaway}</p>
            </div>
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 space-y-1">
              <p className="text-[11px] font-extrabold uppercase tracking-wide text-amber-700 flex items-center gap-1.5">
                <Trophy size={13} /> For Fantasy / DFS
              </p>
              <p className="text-xs text-foreground/90 leading-relaxed">{live.fantasyTakeaway}</p>
            </div>
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-2.5 space-y-1">
              <p className="text-[11px] font-extrabold uppercase tracking-wide text-emerald-700 flex items-center gap-1.5">
                <TrendingUp size={13} /> For Betting
              </p>
              <p className="text-xs text-foreground/90 leading-relaxed">{live.bettingTakeaway}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function BreakdownSummaryGuide({
  moduleId,
}: {
  moduleId: AllBreakdownId;
  liveContext?: any;
}) {
  const g = GUIDES[moduleId];
  if (!g) return null;

  return (
    <div className="space-y-4" data-testid={`summary-guide-${moduleId}`}>

      {/* Overview Header */}
      <div className="bg-card border border-border rounded-xl p-4 space-y-1.5">
        <div className="flex items-center gap-2 text-primary">
          <BookOpen size={16} />
          <h3 className="text-sm font-extrabold uppercase tracking-wide">How to Read: {g.title}</h3>
        </div>
        <p className="text-xs text-foreground/85 leading-relaxed">{g.overview}</p>
      </div>

      {/* Views, Filters & Data Sections Explained */}
      <div className="bg-card border border-border rounded-xl p-4 space-y-3">
        <div className="flex items-center gap-2">
          <SlidersHorizontal size={15} className="text-primary" />
          <h4 className="text-sm font-bold text-foreground">Views, Filters &amp; Sections Explained</h4>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {g.viewsAndFilters.map(item => (
            <div key={item.name} className="rounded-lg border border-border/70 bg-background/60 p-3 space-y-1">
              <p className="text-xs font-extrabold text-foreground">{item.name}</p>
              <p className="text-xs text-muted-foreground leading-relaxed">{item.whatItShows}</p>
            </div>
          ))}
        </div>
      </div>

      {/* 3 General Strategy Lenses: Sport, Fantasy, Betting */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="bg-card border border-sky-500/25 rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-sky-400">
            <Tv size={15} />
            <h4 className="text-xs font-extrabold uppercase tracking-wide">Following the Sport</h4>
          </div>
          <ul className="space-y-1.5 text-xs text-foreground/85 list-disc pl-4 leading-relaxed">
            {g.followingSport.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>

        <div className="bg-card border border-amber-500/25 rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-amber-400">
            <Trophy size={15} />
            <h4 className="text-xs font-extrabold uppercase tracking-wide">Fantasy &amp; DFS Angle</h4>
          </div>
          <ul className="space-y-1.5 text-xs text-foreground/85 list-disc pl-4 leading-relaxed">
            {g.fantasyUse.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>

        <div className="bg-card border border-emerald-500/25 rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-emerald-400">
            <TrendingUp size={15} />
            <h4 className="text-xs font-extrabold uppercase tracking-wide">Betting &amp; Market Angle</h4>
          </div>
          <ul className="space-y-1.5 text-xs text-foreground/85 list-disc pl-4 leading-relaxed">
            {g.bettingUse.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      </div>

      {/* Key Terms Glossary */}
      <div className="bg-card border border-border rounded-xl p-4 space-y-2.5">
        <div className="flex items-center gap-2">
          <HelpCircle size={15} className="text-muted-foreground" />
          <h4 className="text-sm font-bold text-foreground">Key Metrics Glossary</h4>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {g.glossary.map(item => (
            <div key={item.term} className="text-xs bg-background/50 border border-border/60 rounded-lg px-3 py-2">
              <span className="font-extrabold text-foreground">{item.term}: </span>
              <span className="text-muted-foreground">{item.meaning}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
