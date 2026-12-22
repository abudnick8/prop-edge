/**
 * Local, PARTIAL check of the v2 prop model (Phase 2). The full graded log lives only in production;
 * the server runs the full replay (GET /api/nfl/props/model-replay). This script uses:
 *  1. the 60 most recent graded props from the public /api/nfl/props/graded feed, and
 *  2. a synthetic check on nflverse 2026 weekly stats with a naive line (season-to-date mean, 50/50 book).
 * Usage: node --import tsx script/prop-model-replay-local.ts [graded.json]
 */
import { readFileSync } from "node:fs";
import { indexReplayData, loadSchedule, loadWeekly, runReplay } from "../server/nfl-prop-replay";
import { projectV2, replaySummary, beforeKickoff, type ReplayItem } from "../shared/nfl-prop-model-v2";
import { firstLineRows } from "../shared/nfl-prop-rules";

const fetchFn = (u: string, i?: any) => fetch(u, i) as any;
const file = process.argv[2];
const graded = file ? JSON.parse(readFileSync(file, "utf8"))
  : await (await fetch("https://clubhouse-iq.up.railway.app/api/nfl/props/graded", { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" } })).json();
const sched = await loadSchedule(fetchFn, [2025, 2026]);
const weekly = [...await loadWeekly(fetchFn, 2025), ...await loadWeekly(fetchFn, 2026)];
const data = indexReplayData(sched, weekly);
const recent = await runReplay(firstLineRows(graded.recent ?? []), data);
const fmt = (r: any) => r ? `${r.w}-${r.l}${r.p ? `-${r.p}` : ""} (${r.pct ?? "-"}%, ${r.units >= 0 ? "+" : ""}${r.units}u)` : "-";
console.log(`\n== 1. Recent public rows: ${recent.counts.graded} graded, ${recent.counts.rebuilt} rebuilt, skipped ${JSON.stringify(recent.skipped)}`);
console.log(`v1 ${fmt(recent.v1)} | v2 all ${fmt(recent.v2All)} | v2 plays (edge 5+) ${fmt(recent.v2Plays)}`);
for (const m of recent.byMarketSide) console.log(`  ${m.label.padEnd(18)} v1 ${fmt(m.v1).padEnd(24)} v2 ${fmt(m.v2).padEnd(24)} v2 plays ${fmt(m.v2Plays)}`);
console.log("  edge buckets:", recent.byEdge.map(b => `${b.bucket}: v1 ${fmt(b.v1)} v2 ${fmt(b.v2)}`).join(" | "));
console.log("  gates:", JSON.stringify(recent.gates));

// 2. Synthetic check: every 2026 skill-player game in weeks 6-15 with a naive line.
const PROP_SD = { pass: { cv: 0.25, min: 45 }, rush: { cv: 0.42, min: 18 }, rec: { cv: 0.5, min: 15 } };
const normCdf = (x: number, m: number, s: number) => { const z = (x - m) / s, t = 1 / (1 + 0.2316419 * Math.abs(z)); const p = 1 - Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI) * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return z >= 0 ? p : 1 - p; };
const pois = (l: number, k: number) => { if (k <= 1) return 1 - Math.exp(-l); let c = 0, t = Math.exp(-l); for (let i = 0; i < k; i++) { c += t; t *= l / (i + 1); } return 1 - c; };
function v1Over(market: string, l5: number[], line: number) { // copy of the v1 math in server/routes.ts
  const mean = l5.reduce((a, b) => a + b, 0) / l5.length;
  if (market === "Receptions O/U") return pois(mean, Math.ceil(line)) * 100;
  const sd0 = Math.sqrt(l5.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, l5.length - 1));
  const cfg = market === "Pass Yds O/U" ? PROP_SD.pass : market === "Rush Yds O/U" ? PROP_SD.rush : PROP_SD.rec;
  const sd = Math.max(sd0, Math.abs(mean) * cfg.cv, cfg.min);
  return (1 - normCdf(line, mean, sd)) * 100;
}
function v1Side(raw: number, book: number) { let o = Math.max(15, Math.min(85, book + 0.5 * (Math.max(1, Math.min(99, raw)) - book))); o = Math.max(book - 15, Math.min(book + 15, o)); const side = o >= book ? "Over" : "Under"; return { side, edge: Math.round(Math.abs(o - book) * 10) / 10 }; }
const MK: Array<[string, string[], string]> = [["Pass Yds O/U", ["QB"], "passingYards"], ["Rush Yds O/U", ["RB"], "rushingYards"], ["Rec Yds O/U", ["WR", "TE"], "receivingYards"], ["Receptions O/U", ["WR", "TE"], "receptions"]];
const synth: ReplayItem[] = [];
let medHits = 0, meanHits = 0, nCal = 0;
for (const rows of Array.from(data.byPlayer.values())) {
  for (const g of rows) {
    if (g.season !== 2026) continue;
    const wk = data.sched.get(g.gameId)?.week ?? 0;
    if (wk < 6) continue;
    for (const [market, pos, stat] of MK) {
      if (!pos.includes(g.pos)) continue;
      const prior = beforeKickoff(rows.filter(r => r.id === g.id).map(r => ({ date: r.date, stats: r.stats })), g.date);
      const season = prior.filter(r => new Date(r.date).getUTCFullYear() >= 2026 && new Date(r.date).getUTCMonth() >= 7 || new Date(r.date).getUTCFullYear() === 2027);
      if (season.length < 4) continue;
      const vals = season.map(r => r.stats[stat]);
      // Starter-level volume only (book-style lines exist for these players).
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      if ((market === "Pass Yds O/U" && mean < 150) || (market === "Rush Yds O/U" && mean < 35) || (market === "Rec Yds O/U" && mean < 30) || (market === "Receptions O/U" && mean < 2.5)) continue;
      const line = market === "Receptions O/U" ? Math.floor(mean) + 0.5 : Math.round(mean) + 0.5;
      const actual = g.stats[stat];
      const l5 = prior.slice(0, 5).map(r => r.stats[stat]);
      const s1 = v1Side(v1Over(market, l5, line), 50);
      const v2 = projectV2({ market, line, overBookPct: 50, kickoff: g.date, log: prior });
      if (!v2) continue;
      const l5mean = l5.reduce((a, b) => a + b, 0) / l5.length;
      nCal++; if (actual > v2.median) medHits++; if (actual > l5mean) meanHits++;
      synth.push({ market, line, actual, v1Side: s1.side as any, v1Edge: s1.edge, v1Result: actual === line ? "push" : (s1.side === "Over" ? actual > line : actual < line) ? "win" : "loss", v1Price: null, v2Side: v2.pickSide, v2Edge: v2.edge });
    }
  }
}
const syn = replaySummary(synth);
console.log(`\n== 2. Synthetic nflverse check (2026 weeks 6-15, line = season-to-date mean + 0.5, book 50/50): ${syn.counts.graded} player-games`);
console.log(`actual above v2 median ${(medHits / nCal * 100).toFixed(1)}% | actual above v1 L5 mean ${(meanHits / nCal * 100).toFixed(1)}% (n=${nCal})`);
console.log(`v1 ${fmt(syn.v1)} | v2 all ${fmt(syn.v2All)} | v2 plays ${fmt(syn.v2Plays)}`);
for (const m of syn.byMarketSide) console.log(`  ${m.label.padEnd(18)} v1 ${fmt(m.v1).padEnd(28)} v2 ${fmt(m.v2).padEnd(28)} v2 plays ${fmt(m.v2Plays)}`);
console.log("  edge buckets:", syn.byEdge.map(b => `${b.bucket}: v1 ${fmt(b.v1)} v2 ${fmt(b.v2)}`).join(" | "));
console.log("  gates:", JSON.stringify(syn.gates));
