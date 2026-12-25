import { useState } from "react";
import { ChevronDown } from "lucide-react";
import type { Bet } from "@shared/schema";
import BetCard from "./BetCard";
import { marketRow } from "@/lib/marketRow";

function MarketItem({ bet, rank }: { bet: Bet; rank?: number }) {
  const [expanded, setExpanded] = useState(false);
  const row = marketRow(bet);
  const time = bet.gameTime ? new Date(bet.gameTime) : null;
  const dated = time && Number.isFinite(time.getTime()) ? time : null;
  const started = dated && dated.getTime() <= Date.now();
  return (
    <article data-testid={`market-row-${bet.id}`} className="min-w-0 rounded-xl border bg-white text-[#13233A]">
      <button aria-expanded={expanded} onClick={() => setExpanded(v => !v)}
        className="ciq-press ciq-disclosure w-full text-left px-3 py-2.5 rounded-xl hover:bg-slate-50 focus-visible:outline-blue-700">
        <span className="flex flex-wrap items-center gap-x-2 text-xs text-slate-600">
          {rank && <span className="font-bold text-amber-900">#{rank}</span>}
          <span className="font-semibold">{bet.sport}</span>
          <span className="capitalize">{bet.betType.replace(/_/g, " ")}</span>
          {dated && <time dateTime={dated.toISOString()} className="ml-auto">
            {dated.toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}
          </time>}
        </span>
        <span className="flex items-start gap-2 my-1 text-sm font-bold leading-snug">
          <span className="flex-1 min-w-0 break-words">
            {row.title}
            {row.selection && <span className="inline-block ml-1.5 text-blue-800">{row.selection}</span>}
          </span>
          {row.price && <span className="font-mono tabular-nums">{row.price}</span>}
        </span>
        <span className="flex flex-wrap items-center gap-x-2 text-xs text-slate-600">
          <span className="capitalize">{bet.source}</span>
          {bet.confidenceScore != null && <span>Score {bet.confidenceScore}/100</span>}
          {rank != null && !bet.isLotto && <span className="font-semibold text-slate-600">Other prop</span>}
          {(bet.isLotto || bet.riskLevel === "high") && <span className="font-semibold text-amber-900">High risk</span>}
          <span className="ml-auto inline-flex items-center gap-1 text-blue-800 font-semibold">
            {expanded ? "Less" : "Details"} <ChevronDown size={14} className="ciq-turn" />
          </span>
        </span>
        {(row.warning || started || (bet.status && bet.status !== "open")) && (
          <span className="block mt-1 text-xs font-bold text-red-800">
            {bet.status && bet.status !== "open" ? `Market: ${bet.status}` : started ? "Start time passed" : row.warning}
          </span>
        )}
      </button>
      {expanded && <div className="ciq-unfold px-2 pb-2"><BetCard bet={bet} /></div>}
    </article>
  );
}

export function MarketList({ bets, ranked = false }: { bets: Bet[]; ranked?: boolean }) {
  const batch = ranked ? 5 : 12;
  const [limit, setLimit] = useState(batch);
  const remaining = bets.length - limit;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 items-start lg:grid-cols-2 xl:grid-cols-3 gap-2.5">
        {bets.slice(0, limit).map((bet, i) => <MarketItem key={bet.id} bet={bet} rank={ranked ? i + 1 : undefined} />)}
      </div>
      {bets.length > batch && (
        <div className="flex flex-wrap justify-center gap-2">
          {remaining > 0 && (
            <button className="rounded-lg border bg-white px-4 min-h-11 text-sm font-semibold" onClick={() => setLimit(v => v + batch)}>
              Show {Math.min(batch, remaining)} more ({remaining} left)
            </button>
          )}
          {limit > batch && (
            <button className="min-h-11 px-3 text-sm text-slate-600" onClick={() => setLimit(batch)}>Show first {batch}</button>
          )}
        </div>
      )}
    </div>
  );
}
