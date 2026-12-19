import { Link } from "wouter";
import { useHashLocation } from "wouter/use-hash-location";

/** Shared tab strip linking the pick lists under one "Bets" hub. */
const TABS = [
  { href: "/best-bets", label: "Best Bets" },
  { href: "/bets",      label: "All Picks" },
  { href: "/linemate",  label: "Props" },
  { href: "/lotto",     label: "Long Shots" },
];

export function BetsTabs() {
  const [loc] = useHashLocation();
  return (
    <nav aria-label="Bet lists" data-testid="bets-tabs" className="mb-3">
      <div className="mx-auto grid max-w-xl grid-cols-[1fr_1fr_.8fr_1.15fr] gap-1 rounded-xl border bg-white p-1">
        {TABS.map(t => {
          const active = loc === t.href || loc.startsWith(t.href + "/");
          return (
            <Link key={t.href} href={t.href} aria-current={active ? "page" : undefined}
              data-testid={`bets-tab-${t.href.slice(1)}`}
              className={`grid place-items-center text-center min-h-11 rounded-lg text-xs font-bold ${active ? "bg-[#13233A] text-white" : "text-slate-700 hover:bg-slate-100"}`}>
              {t.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
