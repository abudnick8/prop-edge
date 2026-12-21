/**
 * Replays saved Best Bets picks under the old and new pull rules (plan item 2).
 *
 *   node --import tsx script/best-bets-replay.ts [from=2026-12-06] [through=2026-12-20]
 *
 * Free data only: the app's public log (/api/best-bets/log?days=30), the strategy archive
 * (/api/line-movement/fade-public) and Action Network closing prices (same free scoreboard the
 * app already uses). Writes server/data/best-bets-replay.json and docs/best-bets-pull-rules-replay.md.
 *
 * Old rule: you bet a card only if it was still recommended at game time (no red, no switch, not dropped).
 * New rule: a card is pulled only for
 *   1. a confirmed injury or lineup change (prop or BTS card whose player did not play, graded void), or
 *   2. the closing price moving past break-even for the card's expected hit rate, or
 *   3. a model flip with a 2-point margin (no saved flip margin exists, so a flip alone does not count).
 * Split wobble ("the signal no longer fires at the current line") alone does not pull a card.
 * Pull reasons were not saved, so they are inferred from the fields above.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { breakEvenPct, cardCategory, recOf, unitsFor, americanOf } from "../shared/best-bets-v2";

const APP = process.env.APP_URL ?? "https://clubhouse-iq.up.railway.app";
const H = { "User-Agent": "Mozilla/5.0", Accept: "application/json" };
const from = process.argv[2] ?? "2026-12-06", through = process.argv[3] ?? "2026-12-20";

async function json(url: string, headers: Record<string, string> = H): Promise<any> {
  for (let i = 0; i < 3; i++) {
    try { const r = await fetch(url, { headers, signal: AbortSignal.timeout(60_000) }); if (r.ok) return await r.json(); } catch { /* retry */ }
  }
  return null;
}
const an = new Map<string, Promise<any[]>>();
function anGames(league: string, ymd: string) {
  const k = league + ymd;
  if (!an.has(k)) an.set(k, json(`https://api.actionnetwork.com/web/v2/scoreboard/${league}?bookIds=15,68&date=${ymd}&periods=event`,
    { ...H, Referer: "https://www.actionnetwork.com/" }).then(d => d?.games ?? []));
  return an.get(k)!;
}
/** Closing price for the card's side and market (DraftKings, else the other free book). */
async function closingPrice(row: any): Promise<number | null> {
  const m = /^vs-lm-([a-z]+)-(\d+)-/.exec(String(row.id));
  if (!m || row.grade?.kind !== "team") return null;
  const [, league, eventId] = m;
  const dates = [0, -1, 1].map(o => new Date(Date.parse(row.gameTime) + o * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/New_York" }).replaceAll("-", ""));
  for (const d of dates) {
    const g = (await anGames(league, d)).find((x: any) => String(x.id) === eventId);
    if (!g) continue;
    const type = row.grade.market === "ml" ? "moneyline" : row.grade.market === "spread" ? "spread" : "total";
    for (const book of ["15", "68"]) {
      const list: any[] = g.markets?.[book]?.event?.[type] ?? [];
      const side = row.grade.side;
      const teamId = side === "home" ? g.home_team_id : side === "away" ? g.away_team_id : null;
      const o = list.find(x => type === "total" ? x.side === side : x.team_id === teamId);
      if (o && typeof o.odds === "number") return o.odds;
    }
  }
  return null;
}

const graded = (r: any) => r.result === "won" || r.result === "lost" || r.result === "push";
const pulledOld = (r: any) => r.dropped || r.boardStatus === "not_recommended" || r.boardStatus === "switched";

async function main() {
  const log = await json(`${APP}/api/best-bets/log?days=30`);
  const fade = await json(`${APP}/api/line-movement/fade-public?sport=all`);
  const strategies = new Map<string, any>((fade?.verifiedStrategies?.strategies ?? []).map((s: any) => [s.id, s]));
  const rows: any[] = (log?.rows ?? []).filter((r: any) => r.date >= from && r.date <= through);
  rows.sort((a, b) => String(a.gameTime ?? a.date).localeCompare(String(b.gameTime ?? b.date)));
  const out: any[] = [];
  for (const r of rows) {
    const cat = cardCategory(r).key;
    // Expected hit rate, walk-forward: this source's graded record before this day (20+), else the strategy archive.
    const prior = rows.filter(x => x !== r && graded(x) && !x.dropped && x.date < r.date && cardCategory(x).key === cat);
    const pr = recOf(prior);
    const sid = /^vs-lm-[a-z]+-\d+-(.+)$/.exec(String(r.id))?.[1];
    const arch = sid ? strategies.get(sid) : null;
    const hit = pr.w + pr.l >= 20 ? pr.pct : arch && arch.w + arch.l > 0 ? Math.round((1000 * arch.w) / (arch.w + arch.l)) / 10 : null;
    const close = pulledOld(r) ? await closingPrice(r) : null;
    const be = close != null ? breakEvenPct(close) : null;
    let newPull: string | null = null;
    if (pulledOld(r)) {
      if ((r.grade?.kind === "prop" || r.grade?.kind === "bts") && r.result === "void") newPull = "injury or lineup change (player did not play)";
      else if (be != null && hit != null && be > hit) newPull = `closing price ${close! > 0 ? "+" : ""}${close} needs ${be.toFixed(1)}%, hit rate ${hit}%`;
    }
    out.push({
      date: r.date, sport: r.sport, source: r.source, category: cat, pick: r.pick, odds: r.odds, result: r.result,
      oldStatus: r.dropped ? "dropped" : r.boardStatus ?? "recommended",
      oldBet: !pulledOld(r), newBet: !newPull, newPullReason: newPull, closingPrice: close, hitRate: hit,
    });
  }
  const g = out.filter(graded);
  const sum = (list: any[]) => recOf(list.map(x => ({ odds: x.odds, result: x.result })));
  const summary = {
    old: sum(g.filter(x => x.oldBet)), next: sum(g.filter(x => x.newBet)),
    keptByNewRule: sum(g.filter(x => !x.oldBet && x.newBet)), pulledByBoth: sum(g.filter(x => !x.oldBet && !x.newBet)),
    pulledOldOnly: g.filter(x => !x.oldBet && x.newBet).length, pulledNew: g.filter(x => !x.newBet).length,
  };
  const bySport: Record<string, any> = {};
  for (const s of Array.from(new Set(g.map(x => x.sport)))) bySport[s] = { old: sum(g.filter(x => x.sport === s && x.oldBet)), next: sum(g.filter(x => x.sport === s && x.newBet)) };
  const result = { generatedAt: new Date().toISOString(), from, through, source: `${APP}/api/best-bets/log?days=30 and Action Network closing prices`, summary, bySport, rows: out };
  writeFileSync(join("server", "data", "best-bets-replay.json"), JSON.stringify(result, null, 2) + "\n");
  const f = (x: any) => `${x.w}-${x.l}${x.p ? `-${x.p}` : ""} | ${x.pct ?? "-"}% | ${x.units >= 0 ? "+" : ""}${x.units.toFixed(2)}u`;
  const md = [
    `# Best Bets pull rules replay (${from} to ${through})`,
    "",
    "Saved picks from the public Best Bets log, graded at their original saved price (1 unit each).",
    "",
    "| Rule | W-L | Win % | Units |", "|---|---|---|---|",
    `| Old: bet only cards still recommended at game time | ${f(summary.old)} |`,
    `| New: pull only for injury, price past break-even, or a flip with margin | ${f(summary.next)} |`,
    "",
    `Cards the old rule pulled that the new rule keeps: ${f(summary.keptByNewRule)}.`,
    `Cards both rules pull: ${f(summary.pulledByBoth)}.`,
    "",
    "## By sport", "", "| Sport | Old | New |", "|---|---|---|",
    ...Object.entries(bySport).map(([s, v]) => `| ${s} | ${f(v.old).replaceAll(" | ", ", ")} | ${f(v.next).replaceAll(" | ", ", ")} |`),
    "", "## Method", "",
    "- Old rule: a card counts only if it was still recommended at game time. Red (not recommended), switched and dropped cards are not bet.",
    "- New rule: those cards stay bet unless (1) the player did not play (prop or BTS graded void), (2) the closing price's break-even is above the card's expected hit rate, or (3) the model flipped sides with a 2-point margin.",
    "- Expected hit rate: the source's graded record before that day when it has 20+ picks, otherwise the strategy archive.",
    "- Closing prices come from the free Action Network scoreboard (DraftKings, else the other free book). Prop prices are not available there, so props can only be pulled for injury.",
    "- Pull reasons were not saved in the log, so they are inferred. No flip margin was saved, so a flip alone never pulls a card in this replay.",
    "",
    "## Rows the rules treat differently", "", "| Date | Sport | Pick | Odds | Old status | New rule | Result |", "|---|---|---|---|---|---|---|",
    ...out.filter(x => graded(x) && x.oldBet !== x.newBet || x.newPullReason).map(x => `| ${x.date} | ${x.sport} | ${x.pick} | ${x.odds ?? ""} | ${x.oldStatus} | ${x.newBet ? "keep" : `pull: ${x.newPullReason}`} | ${x.result} |`),
    "",
  ].join("\n");
  writeFileSync(join("docs", "best-bets-pull-rules-replay.md"), md);
  console.log(JSON.stringify(summary, null, 2));
}
main().catch(e => { console.error(e); process.exit(1); });
