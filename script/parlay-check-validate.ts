/**
 * Parlay Check validation. Trains each sport's leg models on older seasons and tests them on the newest full
 * season (out of sample). Writes:
 *   server/data/parlay-check-status.json   per sport and leg type: validated | market | off
 *   docs/parlay-check-validation.md        calibration tables and gate results
 *
 * Run: npx tsx script/parlay-check-validate.ts
 *
 * Gates (from the plan):
 *   1. Calibration: every bucket with at least 200 test legs is within 3 points of the real hit rate.
 *   2. Main-line Brier score no worse than the no-vig market price + 0.002 (where both prices exist).
 *   3. At least 200 test games.
 * Pass both: "validated". Fail: "market" (the card shows the market check only, never BET). Under 200 test
 * games: "off".
 * Moneylines use the no-vig closing price itself, so they are validated when that price is calibrated.
 * Player props are always "market" (no prop history to validate against).
 */
import fs from "node:fs";
import path from "node:path";
import {
  SPORTS, SPORT_LABEL, SportModel, gameFromRow, gradeLeg, noVig, spreadLabel,
  type Game, type HistRow, type LegStatus, type Sport, type StatusMap,
} from "../shared/parlay-check";

export const TEST_SEASON: Record<Sport, number> = { nfl: 2025, nba: 2025, mlb: 2026, nhl: 2025 };
const MIN_BUCKET = 200;
const MAX_GAP = 0.03;
const BRIER_SLACK = 0.002;
const MIN_TEST_GAMES = 200;

type Pt = { p: number; y: number };
interface Bucket { lo: number; hi: number; n: number; pred: number; real: number; gap: number; gated: boolean }

function buckets(pts: Pt[], width: number): Bucket[] {
  const out: Bucket[] = [];
  for (let lo = 0; lo < 1 - 1e-9; lo += width) {
    const hi = lo + width;
    const xs = pts.filter(q => q.p >= lo && (q.p < hi || (hi >= 1 - 1e-9 && q.p <= 1)));
    if (!xs.length) continue;
    const pred = xs.reduce((a, q) => a + q.p, 0) / xs.length;
    const real = xs.reduce((a, q) => a + q.y, 0) / xs.length;
    out.push({ lo, hi, n: xs.length, pred, real, gap: real - pred, gated: xs.length >= MIN_BUCKET });
  }
  return out;
}
const brier = (pts: Pt[]) => (pts.length ? pts.reduce((a, q) => a + (q.p - q.y) ** 2, 0) / pts.length : NaN);

/** Deterministic random numbers so the report is the same on every run. */
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }

export interface KindReport {
  kind: "ml" | "spread" | "total"; testGames: number; legs: number; buckets: Bucket[]; brierModel: number; brierMarket: number | null;
  marketN: number; calibrationPass: boolean; brierPass: boolean; status: LegStatus; worstGap: number; note: string;
}
export interface SportReport {
  sport: Sport; trainGames: number; testGames: number; testSeason: number; trainSeasons: number[];
  kinds: Record<"ml" | "spread" | "total", KindReport>; parlay: { buckets: Bucket[]; n: number; brier: number; legsUsed: string };
}

function spreadOffsets(s: Sport): number[] { return s === "nfl" ? [-7, -3.5, -3, 0, 3, 3.5, 7] : s === "nba" ? [-8, -4, 0, 4, 8] : []; }
function totalOffsets(s: Sport): number[] { return s === "nfl" ? [-7, -3, 0, 3, 7] : s === "nba" ? [-10, -5, 0, 5, 10] : [-1, 0, 1]; }

export function validateSport(sport: Sport, rows: HistRow[]): SportReport {
  const ts = TEST_SEASON[sport];
  const games = rows.map(gameFromRow);
  const train = games.filter(g => g.season < ts), test = games.filter(g => g.season === ts);
  const m = new SportModel(sport, train);
  const st = sport === "mlb" || sport === "nhl";

  // Moneyline: no-vig closing chance, both sides would mirror, so use the favorite side.
  const ml: Pt[] = [];
  for (const g of test) {
    if (g.pHome == null || g.hs === g.as) continue;
    const homeFav = g.pHome >= 0.5;
    ml.push({ p: homeFav ? g.pHome : 1 - g.pHome, y: (homeFav ? g.hs > g.as : g.as > g.hs) ? 1 : 0 });
  }
  const mlB = buckets(ml, 0.05);

  // Spread: main line (market comparison) + alt grid
  const spMain: Pt[] = [], spMarket: Pt[] = [], spAll: Pt[] = [];
  const addSpread = (g: Game, side: "home" | "away", line: number, main: boolean) => {
    const e = m.spread(side, line, g);
    if (!e) return;
    const o = gradeLeg("spread", side, line, g.hs, g.as);
    if (o === "push") return;
    const pt = { p: e.chance, y: o === "win" ? 1 : 0 };
    spAll.push(pt);
    if (main) {
      const q = side === "home" ? noVig(g.spreadHomeOdds, g.spreadAwayOdds) : noVig(g.spreadAwayOdds, g.spreadHomeOdds);
      if (q != null) { spMain.push(pt); spMarket.push({ p: q, y: pt.y }); }
    }
  };
  for (const g of test) {
    if (st) {
      for (const line of [-1.5, 1.5]) {
        const main = g.spreadHome === line;
        addSpread(g, "home", line, main);
      }
    } else if (g.spreadHome != null) {
      addSpread(g, "home", g.spreadHome, true);
      for (const off of spreadOffsets(sport)) if (off !== 0) addSpread(g, "home", g.spreadHome + off, false);
    }
  }
  const spB = buckets(spAll, 0.1);

  // Total: main line + alt grid, over side (under mirrors)
  const toMain: Pt[] = [], toMarket: Pt[] = [], toAll: Pt[] = [];
  for (const g of test) {
    if (g.total == null) continue;
    for (const off of totalOffsets(sport)) {
      const line = g.total + off;
      const e = m.total("over", line, g);
      if (!e) continue;
      const o = gradeLeg("total", "over", line, g.hs, g.as);
      if (o === "push") continue;
      const pt = { p: e.chance, y: o === "win" ? 1 : 0 };
      toAll.push(pt);
      if (off === 0) {
        const q = noVig(g.overOdds, g.underOdds);
        if (q != null) { toMain.push(pt); toMarket.push({ p: q, y: pt.y }); }
      }
    }
  }
  const toB = buckets(toAll, 0.1);

  const mk = (kind: "ml" | "spread" | "total", b: Bucket[], all: Pt[], main: Pt[], market: Pt[] | null, testGames: number, note: string): KindReport => {
    const gated = b.filter(x => x.gated);
    const worstGap = gated.reduce((a, x) => Math.max(a, Math.abs(x.gap)), 0);
    const calibrationPass = gated.length > 0 && worstGap <= MAX_GAP;
    const bm = brier(main.length ? main : all), bk = market && market.length ? brier(market) : null;
    const brierPass = kind === "ml" ? true : bk == null ? false : bm <= bk + BRIER_SLACK;
    const status: LegStatus = testGames < MIN_TEST_GAMES ? "off" : calibrationPass && brierPass ? "validated" : "market";
    return { kind, testGames, legs: all.length, buckets: b, brierModel: bm, brierMarket: bk, marketN: market?.length ?? 0, calibrationPass, brierPass, status, worstGap, note };
  };

  // Parlay level: random 2 to 4 leg cross-game parlays on the same night, mixed leg types.
  const byDay = new Map<string, Game[]>();
  for (const g of test) byDay.set(g.date, [...(byDay.get(g.date) ?? []), g]);
  const r = rng(20261220 + sport.length);
  const parl: Pt[] = [];
  const days = Array.from(byDay.keys()).sort();
  for (let it = 0; it < 6000 && days.length; it++) {
    const gs = byDay.get(days[Math.floor(r() * days.length)])!;
    const k = 2 + Math.floor(r() * 3);
    if (gs.length < k) continue;
    const pick = gs.slice().sort(() => r() - 0.5).slice(0, k);
    let p = 1, y = 1, ok = true;
    for (const g of pick) {
      const t = Math.floor(r() * 3);
      const side = r() < 0.5 ? "home" : "away";
      let e = null, o: string = "push";
      if (t === 0) { e = m.ml(side, g); o = gradeLeg("ml", side, null, g.hs, g.as); }
      else if (t === 1) {
        const line = st ? (r() < 0.5 ? -1.5 : 1.5) : g.spreadHome == null ? null : side === "home" ? g.spreadHome : -g.spreadHome;
        if (line != null) { e = m.spread(side, line, g); o = gradeLeg("spread", side, line, g.hs, g.as); }
      } else if (g.total != null) {
        const ov = r() < 0.5 ? "over" : "under";
        e = m.total(ov, g.total, g); o = gradeLeg("total", ov, g.total, g.hs, g.as);
      }
      if (!e || o === "push") { ok = false; break; }
      p *= e.chance; if (o === "loss") y = 0;
    }
    if (ok) parl.push({ p, y });
  }
  const trainSeasons = Array.from(new Set(train.map(g => g.season))).sort();
  return {
    sport, trainGames: train.length, testGames: test.length, testSeason: ts, trainSeasons,
    kinds: {
      ml: mk("ml", mlB, ml, ml, null, test.length, "No-vig closing moneyline, favorite side"),
      spread: mk("spread", spB, spAll, spMain, spMarket, test.length, st ? "Home -1.5 and +1.5 every game; main line is the one the book posted" : "Main closing line plus alternate lines"),
      total: mk("total", toB, toAll, toMain, toMarket, test.length, `Over at the closing total and ${totalOffsets(sport).filter(x => x).map(x => (x > 0 ? "+" : "") + x).join(", ")}`),
    },
    parlay: { buckets: buckets(parl, 0.1), n: parl.length, brier: brier(parl), legsUsed: "2 to 4 legs, one per game, same night, random leg types" },
  };
}

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
const signed = (x: number) => `${x >= 0 ? "+" : ""}${(100 * x).toFixed(1)}`;
const seasonName = (s: Sport, y: number) => (s === "mlb" || s === "nfl" ? String(y) : `${y}-${String(y + 1).slice(2)}`);

function table(b: Bucket[]): string {
  const rows = b.map(x => `| ${Math.round(x.lo * 100)} to ${Math.round(x.hi * 100)}% | ${x.n} | ${pct(x.pred)} | ${pct(x.real)} | ${signed(x.gap)} | ${x.gated ? (Math.abs(x.gap) <= MAX_GAP ? "pass" : "fail") : "too few"} |`);
  return ["| Chance bucket | Legs | Predicted | Real | Gap (points) | Gate |", "|---|---|---|---|---|---|", ...rows].join("\n");
}

export function renderReport(reports: SportReport[], generatedAt: string): string {
  const L: string[] = [];
  L.push("# Parlay Check validation report", "");
  L.push(`Generated ${generatedAt} by \`npx tsx script/parlay-check-validate.ts\`. Rerunning the script rebuilds this file and server/data/parlay-check-status.json from the committed history files.`, "");
  L.push("## How the check works", "");
  L.push("Each sport's leg models are trained only on older seasons and then tested on the newest full season, which the models never saw. A leg type is validated only when it passes all of these gates:", "");
  L.push(`1. Calibration: every chance bucket with at least ${MIN_BUCKET} test legs is within ${MAX_GAP * 100} points of the real hit rate.`);
  L.push(`2. Accuracy: on the main closing line, the Brier score is no worse than the no-vig market price plus ${BRIER_SLACK}.`);
  L.push(`3. Size: at least ${MIN_TEST_GAMES} test games.`, "");
  L.push("A leg type that fails a gate is a market check only: the card still shows the chance and break-even, but it can never say BET. Player props have no history here, so they are always a market check only. Moneylines use the no-vig closing price itself, so the gate checks whether that price was calibrated.", "");
  L.push("## Summary", "");
  L.push("| Sport | Test season | Train games | Test games | Moneyline | Spread | Total | Props |", "|---|---|---|---|---|---|---|---|");
  for (const r of reports) {
    const s = (k: KindReport) => (k.status === "validated" ? "validated" : k.status === "market" ? "market check only" : "off");
    L.push(`| ${SPORT_LABEL[r.sport]} | ${seasonName(r.sport, r.testSeason)} | ${r.trainGames} | ${r.testGames} | ${s(r.kinds.ml)} | ${s(r.kinds.spread)} | ${s(r.kinds.total)} | market check only |`);
  }
  L.push("");
  L.push("| Sport | Leg type | Worst gated gap | Brier (model) | Brier (no-vig market) | Main-line legs |", "|---|---|---|---|---|---|");
  for (const r of reports) for (const k of Object.values(r.kinds)) {
    L.push(`| ${SPORT_LABEL[r.sport]} | ${k.kind === "spread" ? spreadLabel(r.sport) : k.kind === "ml" ? "Moneyline" : "Total"} | ${k.buckets.some(b => b.gated) ? `${(100 * k.worstGap).toFixed(1)} pts` : `none (no bucket of ${MIN_BUCKET})`} | ${k.brierModel.toFixed(4)} | ${k.brierMarket == null ? "n/a" : k.brierMarket.toFixed(4)} | ${k.kind === "ml" ? k.legs : k.marketN} |`);
  }
  L.push("");
  for (const r of reports) {
    L.push(`## ${SPORT_LABEL[r.sport]}`, "");
    L.push(`Trained on seasons ${r.trainSeasons.map(y => seasonName(r.sport, y)).join(", ")} (${r.trainGames} games). Tested on ${seasonName(r.sport, r.testSeason)} (${r.testGames} games).`, "");
    for (const k of Object.values(r.kinds)) {
      const name = k.kind === "spread" ? spreadLabel(r.sport) : k.kind === "ml" ? "Moneyline" : "Total";
      L.push(`### ${name}: ${k.status === "validated" ? "validated" : k.status === "market" ? "market check only" : "off"}`, "");
      L.push(`${k.note}. ${k.legs} test legs. Calibration gate ${k.calibrationPass ? "passed" : "failed"} (${k.buckets.some(b => b.gated) ? `worst gated gap ${(100 * k.worstGap).toFixed(1)} points` : `no bucket reached ${MIN_BUCKET} test legs, so there is not enough data to pass`}). ${k.kind === "ml" ? "No market comparison needed." : `Brier ${k.brierModel.toFixed(4)} vs market ${k.brierMarket == null ? "n/a" : k.brierMarket.toFixed(4)} on ${k.marketN} main-line legs, gate ${k.brierPass ? "passed" : "failed"}.`}`, "");
      L.push(table(k.buckets), "");
    }
    L.push("### Whole parlays", "");
    L.push(`${r.parlay.n} random parlays (${r.parlay.legsUsed}). Brier ${r.parlay.brier.toFixed(4)}. Informational: shows that multiplying calibrated legs from different games gives calibrated parlays.`, "");
    L.push(table(r.parlay.buckets), "");
  }
  L.push("## Limits", "");
  L.push("- Same-game combinations use past games with a similar spread (or win chance) and total; when fewer than 150 such games exist the estimate is marked thin data.");
  L.push("- Same-game legs that include a player prop are never measured, so those tickets show \"correlation not measured\" and cannot say BET.");
  L.push("- The history comes from free public pages (Action Network scoreboard archive, ESPN core odds, nflverse). A few days could not be loaded and are left out.");
  L.push("- The live card fits the same models on every season, including the test season, so it uses the most data. The gates above judge only the out-of-sample run.");
  L.push("- One season of NFL games is small: about 285 games, so most 10-point buckets have fewer than 200 legs. NFL stays a market check only until more seasons are tested.");
  L.push("- College game lines are not part of this phase.");
  return L.join("\n") + "\n";
}

export function statusFrom(reports: SportReport[]): StatusMap {
  const out = {} as StatusMap;
  for (const r of reports) out[r.sport] = { ml: r.kinds.ml.status, spread: r.kinds.spread.status, total: r.kinds.total.status };
  return out;
}

export function loadRows(s: Sport, dir = path.join(process.cwd(), "server/data")): HistRow[] {
  return JSON.parse(fs.readFileSync(path.join(dir, `parlay-history-${s}.json`), "utf8")).games;
}

function main() {
  const reports = SPORTS.map(s => validateSport(s, loadRows(s)));
  const generatedAt = new Date().toISOString().slice(0, 10);
  const status = { generatedAt, testSeasons: TEST_SEASON, status: statusFrom(reports) };
  fs.writeFileSync("server/data/parlay-check-status.json", JSON.stringify(status, null, 2) + "\n");
  fs.mkdirSync("docs", { recursive: true });
  fs.writeFileSync("docs/parlay-check-validation.md", renderReport(reports, generatedAt));
  for (const r of reports) {
    console.log(r.sport, r.trainGames, r.testGames, Object.values(r.kinds).map(k => `${k.kind}:${k.status} gap=${(100 * k.worstGap).toFixed(1)} brier=${k.brierModel.toFixed(4)}/${k.brierMarket?.toFixed(4)}`).join(" | "));
  }
}

if (process.argv[1] && /parlay-check-validate/.test(process.argv[1])) main();
