import { Link } from "wouter";
import { ChevronRight } from "lucide-react";
import { useBestBets } from "@/lib/bestBets";
import { boardPreview } from "@/lib/boardPreview";
import { BoardStatusLine, EdgeCard } from "@/components/EdgeCard";

export function BetsToTakeToday() {
  const { bets, counts, isLoading, captureError } = useBestBets();
  const { active, changes } = boardPreview(bets, Date.now());

  return (
    <section data-testid="bets-to-take-today" className="min-w-0 space-y-3">
      <Link href="/best-bets" data-testid="bets-to-take-link" className="flex items-center justify-between gap-2">
        <h2 className="font-bold text-lg">Strong picks</h2>
        <span className="flex items-center text-xs font-semibold text-blue-800">All Best Bets <ChevronRight size={15} /></span>
      </Link>
      {isLoading ? <p role="status">Loading today’s board…</p> : captureError ? (
        <p role="status" className="text-sm text-red-800">Board update delayed. Check Best Bets before placing a bet.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
            <span className="font-bold text-blue-800">{active.length} active Strong</span>
            <span>{counts.Lean} Lean</span>
            {counts.Verified > 0 && <span>{counts.Verified} strategy cards</span>}
            {changes.length > 0 && <span className="font-bold text-red-800">{changes.length} changed</span>}
          </div>
          {active.length === 0 && (
            <p className="rounded-xl border bg-white p-4 text-sm">Pass for now. No active Strong picks before game time.</p>
          )}
          {active.slice(0, 3).map(b => <EdgeCard expandable key={b.id} bet={b} compact />)}
        </>
      )}
      {changes.length > 0 && (
        <section aria-label="Pick changes" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2">
          <h3 className="font-bold text-sm text-red-900">Pick changes</h3>
          {changes.map(b => (
            <details key={b.id} className="border-t border-red-100 mt-1">
              <summary className="py-2 cursor-pointer text-[13px] font-semibold text-red-900">
                {b.status?.state === "switched" ? "Switch" : "Pass"} · {b.pick} {b.odds}
                {b.matchup && <span className="block font-normal">{b.matchup}</span>}
                {b.status?.switchTo && <span className="block">Switch to {b.status.switchTo}</span>}
              </summary>
              <BoardStatusLine bet={b} compact />
            </details>
          ))}
        </section>
      )}
    </section>
  );
}
