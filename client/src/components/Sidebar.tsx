import { Link } from "wouter";
import { useState, useEffect } from "react";
import { useHashLocation } from "wouter/use-hash-location";
import chLogoSrc from "@assets/ch-logo.jpg";
import { BrainCircuit, LogOut } from "lucide-react";
import { useAuth } from "@/context/AuthContext";

// ── Emoji icon component ─────────────────────────────────────────────────────
// All nav icons are emoji for visual consistency across every tab.
function EmojiIcon({ emoji, size = 20, ..._ }: { emoji: string; size?: number; [key: string]: any }) {
  return (
    <span
      aria-hidden="true"
      style={{
        fontSize: size * 0.85,
        lineHeight: 1,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: size,
        height: size,
        flexShrink: 0,
      }}
    >
      {emoji}
    </span>
  );
}

// Factory: returns a component bound to a specific emoji
function makeEmoji(emoji: string) {
  return function NavEmoji({ size = 20, ...rest }: { size?: number; [key: string]: any }) {
    return <EmojiIcon emoji={emoji} size={size} {...rest} />;
  };
}

// Primary destinations — kept short so the bets and edges are easy to find.
const navItems = [
  { href: "/",               label: "Dashboard",       mobileLabel: "Home",      icon: makeEmoji("🏠") },
  { href: "/brain", label: "Brain", mobileLabel: "Brain", icon: BrainCircuit },
  { href: "/best-bets",      label: "Best Bets",       mobileLabel: "Bets",      icon: makeEmoji("🎯") },
  { href: "/line-movement",  label: "Line Movement",   mobileLabel: "Lines",     icon: makeEmoji("📈") },
  { href: "/endzone",        label: "End Zone",        mobileLabel: "NFL",       icon: makeEmoji("🏈") },
  { href: "/bts",            label: "Beat the Streak", mobileLabel: "BTS",       icon: makeEmoji("⚾") },
  { href: "/data-breakdown", label: "Data Breakdown",  mobileLabel: "Data",      icon: makeEmoji("🧭") },
  { href: "/markets",        label: "Pred. Markets",   mobileLabel: "Markets",   icon: makeEmoji("💹") },
];

// Always visible in the desktop side menu (on mobile they live in the More sheet
// so the bottom tab bar stays readable).
const sidebarExtraItems = [
  { href: "/scores",      label: "Live Scores",  mobileLabel: "Scores",   icon: makeEmoji("📡") },
  { href: "/intel",       label: "Player Intel", mobileLabel: "Intel",    icon: makeEmoji("🔍") },
];

// Secondary pages — grouped under "More" (desktop section / mobile sheet).
const moreNavItems = [
  { href: "/bets",        label: "All Picks",    mobileLabel: "Picks",    icon: makeEmoji("📋") },
  { href: "/linemate",    label: "Props Hub",    mobileLabel: "Props",    icon: makeEmoji("📊") },
  { href: "/lotto",       label: "Long Shots",   mobileLabel: "Long Shots", icon: makeEmoji("🎰") },
  { href: "/conviction",  label: "Top Plays",    mobileLabel: "Top",      icon: makeEmoji("⚡") },
  { href: "/fantasy",     label: "Fantasy",      mobileLabel: "Fantasy",  icon: makeEmoji("🏆") },
  { href: "/bracket",     label: "Bracket",      mobileLabel: "Bracket",  icon: makeEmoji("🗂️") },
  { href: "/ml-insights", label: "ML Intel",     mobileLabel: "ML",       icon: makeEmoji("🤖") },
  { href: "/settings",    label: "Settings",     mobileLabel: "Settings", icon: makeEmoji("⚙️") },
];

// Owner-only nav items
const ownerNavItems = [
  { href: "/book",     label: "The Book",     mobileLabel: "Book",     icon: makeEmoji("📖"), tier: undefined },
  { href: "/insights", label: "App Insights", mobileLabel: "Insights", icon: makeEmoji("🔬"), tier: undefined },
];

// Nav item badge definitions — editorial, restrained
const NAV_BADGES: Record<string, { label: string; style: string }> = {
  "/best-bets":  { label: "NEW",  style: "badge-new" },
  "/markets":    { label: "LIVE", style: "badge-live" },
  "/scores":     { label: "LIVE", style: "badge-live" },
};

// ── Clubhouse IQ Logo — exact brand image + cursive wordmark ─────────────
export function CiqLogo({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const imgSize  = size === "sm" ? 30 : size === "lg" ? 48 : 38;
  const scriptSz = size === "sm" ? 15 : size === "lg" ? 23 : 18;
  const iqSz     = size === "sm" ? 13 : size === "lg" ? 21 : 16;
  const subSz    = size === "sm" ?  9 : size === "lg" ? 12 : 10;
  const showSub  = size !== "sm";

  return (
    <div className="ciq-wordmark flex items-center gap-2.5" style={{ userSelect: "none" }}>
      {/* Exact brand image */}
      <img
        src={chLogoSrc}
        alt="Clubhouse IQ"
        width={imgSize}
        height={imgSize}
        style={{ borderRadius: 6, flexShrink: 0, objectFit: "contain" }}
      />
      {/* Cursive wordmark */}
      <div className="ciq-wordmark-type leading-none">
        <div className="flex items-baseline gap-1">
          <span style={{
            fontFamily: "'Playfair Display', Georgia, serif",
            fontStyle: "italic",
            fontWeight: 700,
            fontSize: scriptSz,
            color: "#F0EAD9",
            letterSpacing: "-0.01em",
            lineHeight: 1,
          }}>Clubhouse</span>
          <span style={{
            fontFamily: "'DM Sans', sans-serif",
            fontWeight: 800,
            fontSize: iqSz,
            color: "#A23B32",
            letterSpacing: "0.06em",
            lineHeight: 1,
          }}>IQ</span>
        </div>
        {showSub && (
          <p style={{
            fontFamily: "'DM Sans', sans-serif",
            fontSize: subSz,
            color: "rgba(216,204,184,0.55)",
            fontWeight: 500,
            letterSpacing: "0.13em",
            textTransform: "uppercase",
            marginTop: 3,
            lineHeight: 1,
          }}>Sports Intelligence</p>
        )}
      </div>
    </div>
  );
}

// ── Desktop sidebar ─────────────────────────────────────────────────────────
// Pages reached from the Bets tab row (Best Bets / All Picks / Props / Long Shots)
// light up the Bets tab on the mobile bar instead of More.
const BETS_GROUP = ["/bets", "/linemate", "/lotto"];
const inBetsGroup = (loc: string) => BETS_GROUP.some(h => loc === h || loc.startsWith(h + "/"));

const isMoreRoute = (loc: string, isOwner: boolean, includeExtras = false) =>
  [...(includeExtras ? sidebarExtraItems : []), ...moreNavItems, ...(isOwner ? ownerNavItems : [])].some(i => loc === i.href || loc.startsWith(i.href + "/"));

export function DesktopSidebar() {
  const [location] = useHashLocation();
  const { user, isOwner, logout } = useAuth();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreActive = isMoreRoute(location, isOwner);

  return (
    <aside
      className="hidden md:flex w-56 flex-shrink-0 flex-col"
      style={{ background: "#13233A", borderRight: "1px solid rgba(255,255,255,0.07)" }}
    >
      {/* Logo */}
      <div className="px-5 py-5" style={{ borderBottom: "1px solid rgba(255,255,255,0.07)" }}>
        <CiqLogo size="md" />
      </div>

      {/* User badge */}
      {user && (
        <div className="px-4 py-2.5" style={{ borderBottom: "1px solid rgba(255,255,255,0.07)" }}>
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-black flex-shrink-0"
              style={{ background: isOwner ? "#A23B32" : "#3D4B58", color: "#F0EAD9" }}>
              {isOwner ? "👑" : user.email[0].toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-bold truncate" style={{ color: "#F0EAD9" }}>{user.email}</p>
              <p className="text-[9px]" style={{ color: isOwner ? "#A23B32" : "rgba(216,204,184,0.5)" }}>
                {isOwner ? "Owner" : "Member"}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Nav */}
      <nav aria-label="Desktop navigation" className="ciq-rail flex-1 py-4 px-3 space-y-0.5 overflow-y-auto">
        {[...navItems, ...sidebarExtraItems, { href: "__more__", label: "More", icon: makeEmoji("☰") } as any, ...(moreOpen || moreActive ? [...moreNavItems, ...(isOwner ? ownerNavItems : [])] : [])].map(({ href, label, icon: Icon }) => {
          if (href === "__more__") {
            return (
              <button key="more" data-testid="nav-more" onClick={() => setMoreOpen(v => !v)}
                className="w-full flex items-center gap-2.5 px-3 py-2 mt-2 rounded-md text-[11px] font-bold uppercase tracking-wider"
                style={{ color: "rgba(216,204,184,0.45)", borderTop: "1px solid rgba(255,255,255,0.07)", paddingTop: 12 }}>
                <span style={{ flex: 1, textAlign: "left" }}>More</span>
                <span>{moreOpen || moreActive ? "▾" : "▸"}</span>
              </button>
            );
          }
          const isActive = location === href || (href !== "/" && location.startsWith(href));
          const badge    = NAV_BADGES[href];
          return (
            <Link
              key={href} href={href}
              aria-current={isActive?"page":undefined}
              className="flex items-center gap-2.5 px-3 py-2.5 rounded-md text-sm font-medium transition-colors"
              style={
                isActive
                  ? { background: "rgba(255,255,255,0.09)", color: "#F0EAD9", borderLeft: "2px solid #A23B32", paddingLeft: "10px" }
                  : { color: "rgba(216,204,184,0.65)", borderLeft: "2px solid transparent" }
              }
              onMouseEnter={e => { if (!isActive) { (e.currentTarget as HTMLElement).style.color = "#F0EAD9"; (e.currentTarget as HTMLElement).style.background = "rgba(255,255,255,0.05)"; } }}
              onMouseLeave={e => { if (!isActive) { (e.currentTarget as HTMLElement).style.color = "rgba(216,204,184,0.65)"; (e.currentTarget as HTMLElement).style.background = "transparent"; } }}
              data-testid={`nav-${label.toLowerCase().replace(" ", "-")}`}
            >
              <Icon size={15} strokeWidth={isActive ? 2.2 : 1.8} style={{ flexShrink: 0, color: isActive ? "#C4B99A" : undefined }} />
              <span style={{ flex: 1, fontWeight: isActive ? 600 : 400 }}>{label}</span>
              {badge && !isActive && <span className={badge.style}>{badge.label}</span>}
            </Link>
          );
        })}
      </nav>

      {/* Scanner status */}
      <div className="px-4 py-3" style={{ borderTop: "1px solid rgba(255,255,255,0.07)" }}>
        <div className="flex items-center gap-2">
          <span className="w-1.5 h-1.5 rounded-full flex-shrink-0"
            style={{ background: "#3F6B4B", animation: "cardinal-pulse 2.5s ease-in-out infinite" }} />
          <span style={{ fontSize: 11, color: "rgba(216,204,184,0.5)", fontWeight: 500 }}>Scanner Active · 30 min</span>
        </div>
      </div>

      {/* Owner login (signed out) / Logout (signed in) */}
      {!user && (
        <div className="px-3 pb-3">
          <Link href="/owner" className="w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm transition-all"
            style={{ color: "rgba(216,204,184,0.75)", border: "1px solid rgba(255,255,255,0.1)" }} data-testid="sidebar-owner-login">
            <span aria-hidden="true">🔑</span><span>Owner login</span>
          </Link>
        </div>
      )}
      {user && <div className="px-3 pb-3">
        <button
          onClick={logout}
          className="w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm transition-all"
          style={{ color: "rgba(216,204,184,0.4)" }}
          onMouseEnter={e => { (e.currentTarget as HTMLElement).style.color = "#f87171"; }}
          onMouseLeave={e => { (e.currentTarget as HTMLElement).style.color = "rgba(216,204,184,0.4)"; }}
        >
          <LogOut size={14} />
          <span>Log out</span>
        </button>
      </div>}

      {/* Attribution */}
      <div className="px-4 pb-4">
        <a href="https://www.perplexity.ai/computer" target="_blank" rel="noopener noreferrer"
          style={{ fontSize: 10, color: "rgba(216,204,184,0.3)", transition: "color 0.15s" }}
          onMouseEnter={e => { (e.currentTarget as HTMLElement).style.color = "rgba(216,204,184,0.6)"; }}
          onMouseLeave={e => { (e.currentTarget as HTMLElement).style.color = "rgba(216,204,184,0.3)"; }}
        >Created with Perplexity Computer</a>
      </div>
    </aside>
  );
}

// ── Mobile bottom tab bar ─────────────────────────────────────────────────
export function MobileTabBar() {
  const [location] = useHashLocation();
  const { isOwner } = useAuth();
  const [sheetOpen, setSheetOpen] = useState(false);
  const moreActive = isMoreRoute(location, isOwner, true) && !inBetsGroup(location);
  useEffect(() => { setSheetOpen(false); }, [location]);

  const tab = (href: string, label: string, mobileLabel: string, Icon: any, isActive: boolean) => (
    <Link
      key={href}
      href={href}
      aria-current={isActive?"page":undefined}
      className="relative flex-1 flex flex-col items-center justify-center py-2 gap-0.5 transition-colors"
      style={{ minWidth: 0, color: isActive ? "#F0EAD9" : "rgba(216,204,184,0.45)" }}
      data-testid={`mobile-nav-${label.toLowerCase().replace(/\s+/g, "-")}`}
    >
      {isActive && (
        <span className="ciq-nav-light absolute top-0 left-1/2 -translate-x-1/2" style={{ width: 20, height: 2, background: "#A23B32" }} />
      )}
      <Icon size={17} strokeWidth={isActive ? 2.2 : 1.6} />
      <span style={{ fontSize: 9, fontWeight: isActive ? 600 : 400, lineHeight: 1, whiteSpace: "nowrap" }}>{mobileLabel}</span>
    </Link>
  );

  return (
    <>
      {sheetOpen && (
        <div className="md:hidden fixed inset-0 z-50" onClick={() => setSheetOpen(false)} style={{ background: "rgba(0,0,0,0.35)" }}>
          <div
            data-testid="mobile-more-sheet"
            onClick={e => e.stopPropagation()}
            className="absolute left-0 right-0"
            style={{ bottom: "calc(52px + env(safe-area-inset-bottom, 0px))", background: "#13233A", borderTop: "1px solid rgba(255,255,255,0.1)", borderRadius: "16px 16px 0 0", padding: "14px 12px 10px" }}
          >
            <p style={{ fontSize: 11, fontWeight: 700, color: "rgba(216,204,184,0.55)", letterSpacing: 1, textTransform: "uppercase", margin: "0 4px 8px" }}>More</p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
              {[...sidebarExtraItems, ...moreNavItems, ...(isOwner ? ownerNavItems : [])].map(({ href, label, mobileLabel, icon: Icon }) => {
                const isActive = location === href || location.startsWith(href + "/");
                return (
                  <Link key={href} href={href} data-testid={`mobile-more-${label.toLowerCase().replace(/\s+/g, "-")}`}
                    className="ciq-press flex flex-col items-center justify-center gap-1 rounded-lg py-2.5"
                    style={{ background: isActive ? "rgba(255,255,255,0.10)" : "rgba(255,255,255,0.04)", color: isActive ? "#F0EAD9" : "rgba(216,204,184,0.75)" }}>
                    <Icon size={18} />
                    <span style={{ fontSize: 10, fontWeight: 600, whiteSpace: "nowrap" }}>{mobileLabel}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      )}
      <nav
        aria-label="Mobile navigation" className="ciq-dock md:hidden fixed bottom-0 left-0 right-0 z-50"
        style={{ background: "#13233A", borderTop: "1px solid rgba(255,255,255,0.08)", paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        <div className="flex items-stretch">
          {navItems.map(({ href, label, mobileLabel, icon: Icon }) => {
            const isActive = !sheetOpen && (location === href || (href !== "/" && location.startsWith(href)) || (href === "/best-bets" && inBetsGroup(location)));
            return tab(href, label, mobileLabel, Icon, isActive);
          })}
          <button
            data-testid="mobile-nav-more"
            aria-expanded={sheetOpen}
            onClick={() => setSheetOpen(v => !v)}
            className="relative flex-1 flex flex-col items-center justify-center py-2 gap-0.5"
            style={{ minWidth: 0, color: sheetOpen || moreActive ? "#F0EAD9" : "rgba(216,204,184,0.45)", background: "transparent", border: "none" }}
          >
            {(sheetOpen || moreActive) && <span className="ciq-nav-light absolute top-0 left-1/2 -translate-x-1/2" style={{ width: 20, height: 2, background: "#A23B32" }} />}
            <span style={{ fontSize: 17, lineHeight: 1 }}>☰</span>
            <span style={{ fontSize: 9, fontWeight: 600, lineHeight: 1 }}>More</span>
          </button>
        </div>
      </nav>
    </>
  );
}

export default DesktopSidebar;
