/**
 * DraftKings Sportsbook Betting Splits fetcher (dknetwork.draftkings.com).
 *
 * Provides real sportsbook % of Handle (dollars) and % of Bets (tickets)
 * for Spread / Run Line / Puck Line, Total, and Moneyline across NFL, NBA, NHL, and MLB.
 * Used alongside Action Network v2 to build a dual-source consensus so sharp vs. public
 * money charts never break or rely on skewed moneyline parlay percentages.
 */
import axios from "axios";

export interface DkGameSplits {
  awayTeam: string;
  homeTeam: string;
  spreadHomeBets: number | null;
  spreadHomeHandle: number | null;
  overBets: number | null;
  overHandle: number | null;
  mlHomeBets: number | null;
  mlHomeHandle: number | null;
}

const DK_LEAGUE_IDS: Record<string, string> = {
  NFL: "88808",
  NBA: "42648",
  NHL: "42133",
  MLB: "84240",
};

const CACHE_TTL_MS = 15 * 60 * 1000;
const cache = new Map<string, { ts: number; games: DkGameSplits[] }>();

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function teamMatches(dkName: string, target: string): boolean {
  const a = norm(dkName);
  const b = norm(target);
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  // Compare last word (mascot), e.g., "ATL Falcons" vs "Atlanta Falcons"
  const lastA = dkName.trim().split(/\s+/).pop()?.toLowerCase() ?? "";
  const lastB = target.trim().split(/\s+/).pop()?.toLowerCase() ?? "";
  return lastA.length >= 3 && lastA === lastB;
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

function parseDkHtml(html: string): DkGameSplits[] {
  const blocks = html.split(/<div class="tb-se-title\b/);
  const out: DkGameSplits[] = [];

  for (let i = 1; i < blocks.length; i++) {
    const blk = blocks[i];
    const titleMatch = blk.match(/<a[^>]*>([\s\S]*?)<\/a>/);
    if (!titleMatch) continue;
    const titleText = stripTags(titleMatch[1]);
    const atParts = titleText.split(/\s+@\s+/);
    if (atParts.length !== 2) continue;
    const awayTeam = atParts[0].trim();
    const homeTeam = atParts[1].trim();

    const rec: DkGameSplits = {
      awayTeam,
      homeTeam,
      spreadHomeBets: null,
      spreadHomeHandle: null,
      overBets: null,
      overHandle: null,
      mlHomeBets: null,
      mlHomeHandle: null,
    };

    // Split into market sections by the orange market heading
    const mktParts = blk.split(/<div class="mb-1 text-\[11px\] font-bold uppercase tracking-wide text-brand-orange">/);
    for (let m = 1; m < mktParts.length; m++) {
      const seg = mktParts[m];
      const hdrEnd = seg.indexOf("</div>");
      if (hdrEnd < 0) continue;
      const mktName = seg.slice(0, hdrEnd).trim().toLowerCase();

      const rowParts = seg.split(/<div class="tb-sodd\b/).slice(1, 3);
      const rows: Array<{ label: string; handle: number; bets: number }> = [];
      for (const rp of rowParts) {
        const lblMatch = rp.match(/<div class="tb-slipline[^"]*">([\s\S]*?)<\/div>/);
        const pctMatches = Array.from(rp.matchAll(/style="width:\s*(\d{1,3})%"/g)).map(x => Number(x[1]));
        if (lblMatch && pctMatches.length >= 2) {
          rows.push({
            label: stripTags(lblMatch[1]),
            handle: pctMatches[0],
            bets: pctMatches[1],
          });
        }
      }
      if (rows.length !== 2) continue;
      // Reject 0/0 empty splits
      if (rows[0].bets === 0 && rows[1].bets === 0) continue;

      if (mktName.includes("total")) {
        const overRow = rows.find(r => r.label.toLowerCase().startsWith("over"));
        if (overRow) {
          rec.overHandle = overRow.handle;
          rec.overBets = overRow.bets;
        }
      } else if (mktName.includes("spread") || mktName.includes("run line") || mktName.includes("puck line")) {
        const homeRow = rows.find(r => teamMatches(r.label.replace(/[+-]\d+(\.\d+)?/g, "").trim(), homeTeam));
        if (homeRow) {
          rec.spreadHomeHandle = homeRow.handle;
          rec.spreadHomeBets = homeRow.bets;
        }
      } else if (mktName.includes("moneyline")) {
        const homeRow = rows.find(r => teamMatches(r.label, homeTeam));
        if (homeRow) {
          rec.mlHomeHandle = homeRow.handle;
          rec.mlHomeBets = homeRow.bets;
        }
      }
    }

    if (rec.spreadHomeBets !== null || rec.overBets !== null || rec.mlHomeBets !== null) {
      out.push(rec);
    }
  }
  return out;
}

export async function fetchDkSplits(sport: string): Promise<DkGameSplits[]> {
  const sp = sport.toUpperCase();
  const eg = DK_LEAGUE_IDS[sp];
  if (!eg) return [];

  const cached = cache.get(sp);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.games;
  }

  try {
    const url = `https://dknetwork.draftkings.com/draftkings-sportsbook-betting-splits/?tb_eg=${eg}&tb_edate=n7days&tb_emt=0`;
    const { data } = await axios.get<string>(url, {
      timeout: 10000,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; ClubhouseIQ/1.0)" },
      responseType: "text",
    });
    const games = parseDkHtml(data || "");
    cache.set(sp, { ts: Date.now(), games });
    return games;
  } catch (e: any) {
    console.warn(`[dk-splits] ${sp} fetch error:`, e.message);
    return cached?.games ?? [];
  }
}

export async function findDkGameSplits(sport: string, homeTeam: string, awayTeam: string): Promise<DkGameSplits | null> {
  const games = await fetchDkSplits(sport);
  return (
    games.find(g => teamMatches(g.homeTeam, homeTeam) && teamMatches(g.awayTeam, awayTeam)) ??
    games.find(g => teamMatches(g.homeTeam, homeTeam) || teamMatches(g.awayTeam, awayTeam)) ??
    null
  );
}
