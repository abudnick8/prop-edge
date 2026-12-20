import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { ParlayCheckBody } from "@/components/ParlayCheck";
import { NhlParlayCheckBody } from "@/components/NhlParlayCheck";

type Card = "all" | "nhl";

/** Parlay Check view on Best Bets: the all-sports check and the NHL favorites +2.5 check. */
export function ParlayCheckPanel({ initialCard = "all" }: { initialCard?: Card }) {
  const [card, setCard] = useState<Card>(initialCard);
  const all = useQuery<any>({
    queryKey: ["/api/data-breakdown/parlay-check"],
    queryFn: () => apiRequest("GET", "/api/data-breakdown/parlay-check").then(r => r.json()),
    staleTime: 5 * 60 * 1000,
    enabled: card === "all",
  });
  const nhl = useQuery<any>({
    queryKey: ["/api/data-breakdown/nhl-parlay-check"],
    queryFn: () => apiRequest("GET", "/api/data-breakdown/nhl-parlay-check").then(r => r.json()),
    staleTime: 5 * 60 * 1000,
    refetchInterval: 10 * 60 * 1000,
    enabled: card === "nhl",
  });
  const q = card === "all" ? all : nhl;
  const btn = (c: Card, label: string) => (
    <button key={c} type="button" aria-pressed={card === c} onClick={() => setCard(c)} data-testid={`parlay-card-${c}`}
      className={`min-h-9 px-3 rounded-lg text-xs font-bold transition-colors ${card === c ? "bg-[#131A24] text-white" : "text-slate-600 hover:text-slate-900"}`}>
      {label}
    </button>
  );
  return (
    <section data-testid="best-bets-parlay-check" className="space-y-3">
      <div className="space-y-1">
        <div className="inline-flex rounded-xl border border-[rgba(19,35,58,0.10)] bg-white p-1" role="group" aria-label="Parlay Check card">
          {btn("all", "All sports")}
          {btn("nhl", "NHL favorites +2.5")}
        </div>
        <p className="text-[11px] text-slate-600">
          {card === "all"
            ? "Chance a 1 to 10 leg NFL, NBA, MLB or NHL parlay wins, break-even after Kalshi, Polymarket or sportsbook fees, and BET / CLOSE / PASS on your price."
            : "How often NHL favorites +2.5 win, the break-even price and a BET / CLOSE / PASS check on up to 8 of tonight's favorites."}
          {" "}Information only. Parlay checks are never added to the Best Bets board.
        </p>
      </div>
      {q.isLoading ? <p className="text-xs text-slate-500">Loading game history and tonight's lines...</p>
        : q.isError ? <p className="text-xs text-red-700">The Parlay Check could not be loaded. Try again in a minute.</p>
        : card === "all" && q.data?.enabled === false ? <p className="text-sm text-slate-600">The all-sports Parlay Check is turned off.</p>
        : card === "all" ? <ParlayCheckBody data={q.data} /> : <NhlParlayCheckBody data={q.data} />}
    </section>
  );
}
