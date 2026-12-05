/**
 * NflAdvancedTab — Player Intel view for NFL players.
 *
 * QB:     passing zone grid (his throws vs next opponent's defense), pressure & blitz
 *         splits, weekly EPA / CPOE trend, team play-style tendencies.
 * RB:     rushing lane chart (his runs vs what the next opponent allows), usage, weekly trend.
 * WR/TE:  usage (target share, air-yards share, WOPR, RACR, aDOT), weekly trend,
 *         ball skills (catchable / drops / contested), target zones vs next opponent.
 *
 * Data: /api/intel/nfl-advanced/:espnId (server/nfl-advanced.ts) — nflverse play-by-play,
 * FTN Data via nflverse and weekly player stats. The server refreshes hourly so new games
 * flow in automatically.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import {
  INK, MUTED, NAVY, GOLD, GREEN, RED, LINE, isNum, sgn, pctS,
  ZoneGrid, ZONE_METRICS, LaneChart, LANE_METRICS, LineChart, MetricPills, CompareBar,
  type Zone, type ZoneMetric, type LaneMetric,
} from "@/components/nfl/NflVisuals";

const CARD: React.CSSProperties = { background: "#fff", border: `1px solid ${LINE}`, borderRadius: "1rem", boxShadow: "0 2px 12px rgba(19,35,58,0.06)", padding: "1.25rem" };

function Section({ title, subtitle, right, children, testId }: { title: string; subtitle?: string; right?: React.ReactNode; children: React.ReactNode; testId?: string }) {
  return (
    <section data-testid={testId} style={{ ...CARD, minWidth: 0 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
        <div style={{ minWidth: 0 }}>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: INK }}>{title}</h3>
          {subtitle && <p style={{ margin: "3px 0 0", fontSize: 12, color: MUTED, lineHeight: 1.45 }}>{subtitle}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}
function Chip({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "good" | "bad" | "neutral" }) {
  const color = tone === "good" ? GREEN : tone === "bad" ? RED : INK;
  return (
    <div style={{ background: "#F8F6F1", border: `1px solid ${LINE}`, borderRadius: 12, padding: "10px 12px", minWidth: 0 }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: MUTED, textTransform: "uppercase", letterSpacing: 0.4 }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 800, color, marginTop: 2, fontVariantNumeric: "tabular-nums" }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: MUTED, marginTop: 1 }}>{sub}</div>}
    </div>
  );
}
const ChipGrid = ({ children, min = 130 }: { children: React.ReactNode; min?: number }) => (
  <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))`, gap: 8 }}>{children}</div>
);
const Empty = ({ text }: { text: string }) => <p style={{ margin: 0, fontSize: 13, color: MUTED }}>{text}</p>;
const tone = (v: number | null | undefined, lg: number | null | undefined, higherIsGood = true, eps = 0.01): "good" | "bad" | "neutral" =>
  !isNum(v) || !isNum(lg) || Math.abs(v - lg) < eps ? "neutral" : (v > lg) === higherIsGood ? "good" : "bad";

/** Build zone cells client-side from a receiver's target list ([ay, w, result, week, opp, yds, passer]). */
function zonesFromThrows(throws: any[]): Zone[] {
  const D = ["Behind LOS", "0–9 yds", "10–19 yds", "20+ yds"], Wd = ["Left", "Middle", "Right"];
  const z = Array.from({ length: 12 }, (_, i) => ({ depth: D[Math.floor(i / 3)], width: Wd[i % 3], att: 0, cmp: 0, yds: 0, td: 0, int: 0 }));
  for (const t of throws) {
    const ay = t[0], w = t[1], r = t[2], yds = t[5];
    const d = ay < 0 ? 0 : ay < 10 ? 1 : ay < 20 ? 2 : 3;
    const c = z[d * 3 + w]; if (!c) continue;
    c.att++; if (r === "C" || r === "TD") { c.cmp++; c.yds += yds; } if (r === "TD") c.td++; if (r === "INT") c.int++;
  }
  return z.map(c => ({ depth: c.depth, width: c.width, att: c.att, cmp: c.cmp, td: c.td, int: c.int,
    cmpPct: c.att ? Math.round((c.cmp / c.att) * 1000) / 10 : null, ypa: c.att ? Math.round((c.yds / c.att) * 10) / 10 : null, epa: null }));
}

// ─── Sections ───────────────────────────────────────────────────────────────
function PassingZones({ data, mode }: { data: any; mode: "qb" | "rec" }) {
  const opp = data.opponent;
  const [view, setView] = useState<"self" | "opp">("self");
  const [metric, setMetric] = useState<ZoneMetric>(mode === "qb" ? "epa" : "share");
  const self: Zone[] | null = mode === "qb" ? data.qb?.zones ?? null : data.receiving ? zonesFromThrows(data.receiving.throws) : null;
  const zones = view === "opp" && opp ? opp.zones : self;
  const metrics = view === "self" && mode === "rec" ? ZONE_METRICS.filter(m => m.key !== "epa") : ZONE_METRICS;
  const m = metrics.some(x => x.key === metric) ? metric : metrics[0].key;
  if (!zones) return null;
  return (
    <Section testId="nfl-zone-grid"
      title={mode === "qb" ? "Passing Zones" : "Target Zones"}
      subtitle={view === "opp"
        ? `What ${opp.team}'s defense has allowed by depth and direction (all opponents). Green cells are soft spots for an offense.`
        : mode === "qb" ? "Every pass attempt split by air yards and field side, compared with the league in the same zone." : "Where his targets come from by depth and field side, compared with the league."}
      right={opp ? <MetricPills ariaLabel="Zone view" value={view} onChange={setView} options={[{ key: "self", label: mode === "qb" ? "His throws" : "His targets" }, { key: "opp", label: `${opp.team} defense` }]} /> : undefined}>
      <div style={{ marginBottom: 10 }}><MetricPills ariaLabel="Zone metric" value={m} onChange={setMetric} options={metrics} /></div>
      <ZoneGrid zones={zones} league={data.league.zones} metric={m} minAtt={view === "opp" ? 8 : mode === "qb" ? 5 : 3} />
    </Section>
  );
}

function PressureCard({ data }: { data: any }) {
  const qb = data.qb, L = data.league.pressure, opp = data.opponent?.pressure;
  if (!qb || !data.charted) return null;
  return (
    <Section testId="nfl-pressure" title="Pressure & Blitz"
      subtitle="EPA per dropback when the defense sends extra rushers or gets pressure. Pressure is a proxy: sack, QB hit or QB forced out of the pocket (FTN charting).">
      <ChipGrid min={140}>
        <Chip label="vs Blitz" value={sgn(qb.blitz.epa)} sub={`${qb.blitz.dropbacks} db · lg ${sgn(L.blitz.epa)}`} tone={tone(qb.blitz.epa, L.blitz.epa, true, 0.03)} />
        <Chip label="No Blitz" value={sgn(qb.noBlitz.epa)} sub={`${qb.noBlitz.dropbacks} db · lg ${sgn(L.noBlitz.epa)}`} tone={tone(qb.noBlitz.epa, L.noBlitz.epa, true, 0.03)} />
        <Chip label="Pressured" value={sgn(qb.pressured.epa)} sub={`${qb.pressured.dropbacks} db · lg ${sgn(L.pressured.epa)}`} tone={tone(qb.pressured.epa, L.pressured.epa, true, 0.03)} />
        <Chip label="Clean Pocket" value={sgn(qb.clean.epa)} sub={`${qb.clean.dropbacks} db · lg ${sgn(L.clean.epa)}`} tone={tone(qb.clean.epa, L.clean.epa, true, 0.03)} />
        <Chip label="Sack % Pressured" value={pctS(qb.pressured.sackPct)} sub={`lg ${pctS(L.pressured.sackPct)}`} tone={tone(qb.pressured.sackPct, L.pressured.sackPct, false, 1)} />
      </ChipGrid>
      {opp && (
        <div style={{ marginTop: 14, display: "grid", gap: 10 }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: INK }}>Next opponent: {opp.team} pass rush</div>
          <CompareBar label="Blitz rate" value={opp.blitzPct} league={L.blitzPct} max={60} fmt={v => `${v.toFixed(1)}%`} higherIsGood={null} />
          <CompareBar label="Pressure rate (proxy)" value={opp.pressurePct} league={L.pressurePct} max={60} fmt={v => `${v.toFixed(1)}%`} higherIsGood={false} />
          <CompareBar label="Avg pass rushers" value={opp.avgRushers} league={L.avgRushers} max={6} fmt={v => v.toFixed(2)} higherIsGood={null} />
          <CompareBar label="EPA / dropback allowed" value={opp.epaAllowed} league={0} min={-0.3} max={0.3} fmt={v => sgn(v)} higherIsGood={true} refLabel="avg" />
          <p style={{ margin: 0, fontSize: 11.5, color: MUTED }}>
            {isNum(opp.blitzPct) && isNum(L.blitzPct) && isNum(qb.blitz.epa) && isNum(qb.noBlitz.epa)
              ? `${opp.team} blitzes ${opp.blitzPct > L.blitzPct ? "more" : "less"} than average (${pctS(opp.blitzPct)}). ${data.player.name} is ${qb.blitz.epa > qb.noBlitz.epa ? "better" : "worse"} against the blitz (${sgn(qb.blitz.epa)} vs ${sgn(qb.noBlitz.epa)} EPA/db).`
              : ""}
          </p>
        </div>
      )}
    </Section>
  );
}

function QbWeekly({ data }: { data: any }) {
  const [m, setM] = useState<"epa" | "cpoe">("epa");
  const wk: any[] = data.qb?.weekly ?? [];
  if (wk.length < 2) return null;
  return (
    <Section testId="nfl-qb-weekly" title="Weekly Efficiency" subtitle="EPA per dropback and completion % over expected (CPOE) game by game."
      right={<MetricPills ariaLabel="Weekly metric" value={m} onChange={setM} options={[{ key: "epa", label: "EPA / db" }, { key: "cpoe", label: "CPOE" }]} />}>
      <LineChart refY={0} refLabel={m === "epa" ? "Zero EPA (average play)" : "Expected completion rate"}
        yFmt={v => m === "epa" ? v.toFixed(2) : `${v.toFixed(0)}`}
        series={[{ label: m === "epa" ? "EPA / dropback" : "CPOE", color: NAVY, points: wk.map(w => ({ x: w.week, y: m === "epa" ? w.epa : w.cpoe, tip: `W${w.week} vs ${w.opp}: ${m === "epa" ? `${sgn(w.epa)} EPA/db` : `${sgn(w.cpoe, 1)} CPOE`} · ${w.cmp}/${w.att}, ${w.yds} yds, ${w.td} TD, ${w.int} INT` })) }]} />
    </Section>
  );
}

function RushLanes({ data }: { data: any }) {
  const [metric, setMetric] = useState<LaneMetric>("ypc");
  const r = data.rushing;
  if (!r || r.att < 5) return null;
  const opp = data.opponent;
  return (
    <Section testId="nfl-rush-lanes" title="Rushing Lanes"
      subtitle={`His designed runs by gap${opp ? `, next to what ${opp.team}'s defense allows in the same gap` : ""}. The red dashed line is the league average.`}>
      <div style={{ marginBottom: 10 }}><MetricPills ariaLabel="Lane metric" value={metric} onChange={setMetric} options={LANE_METRICS} /></div>
      <LaneChart lanes={r.lanes} compare={opp?.lanes ?? null} league={data.league.lanes} metric={metric} labels={[data.player.name, opp ? `${opp.team} defense allowed` : undefined]} />
    </Section>
  );
}

function UsageCard({ data }: { data: any }) {
  const u = data.usage;
  if (!u) return null;
  const isRb = data.player.role === "RB";
  return (
    <Section testId="nfl-usage" title="Usage & Air Yards"
      subtitle="Season averages from weekly nflverse stats. WOPR = 1.5 × target share + 0.7 × air-yards share; RACR = receiving yards per air yard.">
      <ChipGrid>
        {isRb && <Chip label="Carries" value={String(u.carries)} sub={`${u.rushYds} yds · ${u.rushTd} TD`} />}
        <Chip label="Target Share" value={pctS(u.targetShare)} sub={`${u.targets} targets`} tone={isRb ? (isNum(u.targetShare) && u.targetShare >= 12 ? "good" : "neutral") : isNum(u.targetShare) ? (u.targetShare >= 22 ? "good" : u.targetShare < 10 ? "bad" : "neutral") : "neutral"} />
        <Chip label="Air-Yards Share" value={pctS(u.airShare)} />
        <Chip label="WOPR" value={isNum(u.wopr) ? u.wopr.toFixed(2) : "—"} sub={isRb ? "receiving opportunity" : "0.60+ = WR1 usage"} tone={isRb ? "neutral" : isNum(u.wopr) ? (u.wopr >= 0.6 ? "good" : u.wopr < 0.3 ? "bad" : "neutral") : "neutral"} />
        <Chip label="RACR" value={isNum(u.racr) ? u.racr.toFixed(2) : "—"} sub={isNum(u.racr) ? "1.00 = yards match air yards" : "n/a — targets mostly behind the line"} />
        <Chip label="aDOT" value={isNum(u.adot) ? u.adot.toFixed(1) : "—"} sub="avg depth of target" />
        <Chip label="Receiving" value={`${u.rec}-${u.recYds}`} sub={`${u.recTd} TD · ${u.games} games`} />
      </ChipGrid>
      {u.weekly?.length >= 2 && (
        <div style={{ marginTop: 14 }}>
          {isRb ? (
            <LineChart yFmt={v => v.toFixed(0)} series={[
              { label: "Carries", color: NAVY, points: u.weekly.map((w: any) => ({ x: w.wk, y: w.carries, tip: `W${w.wk} vs ${w.opp}: ${w.carries} car, ${w.rushYds} yds` })) },
              { label: "Targets", color: GOLD, points: u.weekly.map((w: any) => ({ x: w.wk, y: w.tgt, tip: `W${w.wk} vs ${w.opp}: ${w.tgt} tgt, ${w.rec} rec, ${w.yds} yds` })) },
            ]} />
          ) : (
            <LineChart yFmt={v => `${v.toFixed(0)}%`} series={[
              { label: "Target share", color: NAVY, points: u.weekly.map((w: any) => ({ x: w.wk, y: isNum(w.ts) ? w.ts * 100 : null, tip: `W${w.wk} vs ${w.opp}: ${isNum(w.ts) ? (w.ts * 100).toFixed(0) : "—"}% tgt share · ${w.tgt} tgt, ${w.rec}-${w.yds}` })) },
              { label: "Air-yards share", color: GOLD, points: u.weekly.map((w: any) => ({ x: w.wk, y: isNum(w.ays) ? w.ays * 100 : null, tip: `W${w.wk} vs ${w.opp}: ${isNum(w.ays) ? (w.ays * 100).toFixed(0) : "—"}% air-yards share` })) },
            ]} />
          )}
        </div>
      )}
    </Section>
  );
}

function BallSkills({ data }: { data: any }) {
  const r = data.receiving;
  if (!r || !data.charted || r.charted < 10) return null;
  return (
    <Section testId="nfl-ball-skills" title="Ball Skills (FTN charting)" subtitle="Charted targets only. Drop rate is drops per catchable ball.">
      <ChipGrid>
        <Chip label="Catchable %" value={pctS(r.catchablePct)} sub={`${r.charted} charted targets`} />
        <Chip label="Drops" value={String(r.drops)} sub={`${pctS(r.dropPct)} of catchable`} tone={isNum(r.dropPct) ? (r.dropPct >= 8 ? "bad" : r.dropPct <= 3 ? "good" : "neutral") : "neutral"} />
        <Chip label="Contested %" value={pctS(r.contestedPct)} />
        <Chip label="Created Catches" value={String(r.created)} sub="catches on off-target balls" />
      </ChipGrid>
    </Section>
  );
}

function Tendencies({ data }: { data: any }) {
  const t = data.team?.tendencies, L = data.league.tendencies;
  if (!t || !data.charted) return null;
  const row = (label: string, k: string, max: number) => <CompareBar key={k} label={label} value={t[k]} league={L[k]} max={max} fmt={v => `${v.toFixed(1)}%`} higherIsGood={null} />;
  return (
    <Section testId="nfl-tendencies" title={`${data.player.team} Play-Style Tendencies`} subtitle="How often this offense uses each look, against the league average (black tick).">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 12 }}>
        {row("Play-action (of dropbacks)", "playActionPct", 40)}
        {row("Pre-snap motion", "motionPct", 80)}
        {row("RPO", "rpoPct", 20)}
        {row("Screen (of passes)", "screenPct", 20)}
        {row("Shotgun", "shotgunPct", 100)}
        {row("No-huddle", "noHuddlePct", 40)}
        <CompareBar label="Avg defenders in box" value={t.avgBox} league={L.avgBox} max={9} fmt={v => v.toFixed(2)} higherIsGood={null} />
        <CompareBar label="EPA/db with play-action" value={t.paEpa} league={t.nonPaEpa} min={-0.4} max={0.4} fmt={v => sgn(v)} higherIsGood={true} refLabel="w/o PA" />
      </div>
      <p style={{ margin: "8px 0 0", fontSize: 11.5, color: MUTED }}>The last bar compares this offense with play-action against its own dropbacks without play-action.</p>
    </Section>
  );
}

function TeamWeekly({ data }: { data: any }) {
  const wk: any[] = data.team?.weekly ?? [];
  if (wk.length < 2) return null;
  return (
    <Section testId="nfl-team-weekly" title={`${data.player.team} Offense vs Defense EPA`} subtitle="EPA per play each week. Higher offense line is better; lower defense line is better.">
      <LineChart refY={0} refLabel="Zero EPA" yFmt={v => v.toFixed(2)} series={[
        { label: "Offense EPA/play", color: NAVY, points: wk.map(w => ({ x: w.week, y: w.offEpa, tip: `W${w.week} vs ${w.opp}: offense ${sgn(w.offEpa)} · ${pctS(w.offSuccess, 0)} success` })) },
        { label: "Defense EPA/play allowed", color: GOLD, dashed: true, points: wk.map(w => ({ x: w.week, y: w.defEpa, tip: `W${w.week} vs ${w.opp}: defense ${sgn(w.defEpa)} allowed` })) },
      ]} />
    </Section>
  );
}

// ─── Main ───────────────────────────────────────────────────────────────────
export default function NflAdvancedTab({ player }: { player: { espnId: string; name: string; team?: string; teamAbbr?: string; position?: string } }) {
  const url = `/api/intel/nfl-advanced/${encodeURIComponent(player.espnId)}?name=${encodeURIComponent(player.name)}&team=${encodeURIComponent(player.teamAbbr ?? "")}&pos=${encodeURIComponent(player.position ?? "")}`;
  const { data, isFetching, error, refetch } = useQuery<any>({
    queryKey: ["nfl-advanced", player.espnId],
    queryFn: () => fetch(url, { signal: AbortSignal.timeout(120000) }).then(r => { if (!r.ok) throw new Error("nfl-advanced"); return r.json(); }),
    staleTime: 1000 * 60 * 30,
    refetchInterval: 1000 * 60 * 60,
  });
  const updated = useMemo(() => data?.updatedAt ? new Date(data.updatedAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null, [data?.updatedAt]);
  const role: string = data?.player?.role ?? "";
  const next = data?.nextOpponent;

  return (
    <div data-testid="nfl-advanced-tab" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 14, minWidth: 0 }}>
      <div style={{ ...CARD, padding: "0.9rem 1.1rem", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 900, color: INK }}>NFL Advanced · {player.name}</div>
          <div style={{ fontSize: 11.5, color: MUTED, marginTop: 2 }}>
            {data?.found ? `${data.season} season through week ${data.lastWeek}${next ? ` · next: ${next.home ? "vs" : "at"} ${next.opp} (W${next.week}, ${next.gameday})` : ""}` : "nflverse play-by-play"}
            {updated ? ` · updated ${updated}` : ""}
          </div>
        </div>
        <button type="button" onClick={() => refetch()} aria-label="Refresh NFL advanced data" style={{ border: `1px solid rgba(19,35,58,0.18)`, background: "#fff", borderRadius: 999, width: 30, height: 30, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", color: MUTED }}>
          <RefreshCw size={14} style={{ animation: isFetching ? "spin 1s linear infinite" : undefined }} />
        </button>
      </div>

      {isFetching && !data && (
        <div style={{ ...CARD, textAlign: "center" }}>
          <RefreshCw size={20} style={{ color: GOLD, animation: "spin 1s linear infinite" }} />
          <p style={{ fontSize: 12.5, color: MUTED, margin: "8px 0 0" }}>Loading NFL play-by-play (first load can take up to 20 seconds)…</p>
        </div>
      )}
      {error && !data && <div style={CARD}><Empty text="NFL advanced data could not be loaded right now. Try refreshing in a moment." /></div>}
      {data && !data.found && <div style={CARD}><Empty text={data.message ?? data.error ?? "No play-by-play record for this player this season."} /></div>}

      {data?.found && role === "QB" && <>
        <PassingZones data={data} mode="qb" />
        <PressureCard data={data} />
        <QbWeekly data={data} />
        <Tendencies data={data} />
        <TeamWeekly data={data} />
      </>}
      {data?.found && role === "RB" && <>
        <RushLanes data={data} />
        <UsageCard data={data} />
        <Tendencies data={data} />
        <TeamWeekly data={data} />
      </>}
      {data?.found && (role === "WR" || role === "TE") && <>
        <UsageCard data={data} />
        <PassingZones data={data} mode="rec" />
        <BallSkills data={data} />
        <Tendencies data={data} />
      </>}
      {data?.found && !data.qb && !data.rushing && !data.usage && <div style={CARD}><Empty text="This player has no offensive snaps recorded in nflverse play-by-play yet this season." /></div>}

      {data?.found && (
        <p style={{ margin: 0, fontSize: 11, color: MUTED }}>
          Source: {data.source}. Play-by-play, EPA and win probability from nflverse; charting (blitz, pass rushers, play-action, motion, drops) is FTN Data via nflverse (CC-BY-SA 4.0). Refreshes hourly.
        </p>
      )}
    </div>
  );
}
