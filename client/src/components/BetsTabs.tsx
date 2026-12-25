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
    <div data-testid="bets-tabs" style={{ position: "sticky", top: "var(--ciq-topbar, 0px)", zIndex: 20, background: "#F6F1E7", borderBottom: "1px solid rgba(19,35,58,0.08)" }}>
      <div style={{ maxWidth: 1100, margin: "0 auto", display: "flex", flexWrap: "wrap", gap: 4, padding: "8px 12px" }}>
        {TABS.map(t => {
          const active = loc === t.href || loc.startsWith(t.href + "/");
          return (
            <Link key={t.href} href={t.href} className="ciq-bet-tab ciq-press" aria-current={active?"page":undefined}>
              <span data-testid={`bets-tab-${t.href.slice(1)}`} style={{
                display: "inline-block", padding: "6px 12px", borderRadius: 18, fontSize: 12.5, fontWeight: 800, cursor: "pointer", whiteSpace: "nowrap",
                background: active ? "#131A24" : "#fff", color: active ? "#fff" : "#334155", border: `1px solid ${active ? "#131A24" : "rgba(19,35,58,0.12)"}`,
              }}>{t.label}</span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
