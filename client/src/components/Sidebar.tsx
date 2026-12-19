import { Link } from "wouter";
import { useState, useEffect, useRef } from "react";
import { useHashLocation } from "wouter/use-hash-location";
import chLogoSrc from "@assets/ch-logo.jpg";
import { useAuth } from "@/context/AuthContext";

import {
  LogOut, House, Target, TrendingUp, Radio, Menu, X, ListChecks, ChartColumn, Ticket, Zap,
  Trophy, Crosshair, Users, Network, Search, ChartNoAxesCombined, Activity, Brain,
  Settings, BookOpen, Gauge, type LucideIcon,
} from "lucide-react";
import { activeDestination, isCurrentPath } from "@/lib/navigation";

type Item = { href: string; label: string; icon: LucideIcon };
const primary: Item[] = [
  { href: "/", label: "Home", icon: House },
  { href: "/best-bets", label: "Bets", icon: Target },
  { href: "/line-movement", label: "Lines", icon: TrendingUp },
  { href: "/scores", label: "Scores", icon: Radio },
];

function groups(owner: boolean): { name: string; links: Item[] }[] {
  return [
    { name: "Betting", links: [
      { href: "/bets", label: "All Picks", icon: ListChecks },
      { href: "/linemate", label: "Props", icon: ChartColumn },
      { href: "/lotto", label: "Long Shots", icon: Ticket },
      { href: "/conviction", label: "Top Plays", icon: Zap },
    ] },
    { name: "Sports", links: [
      { href: "/endzone", label: "End Zone", icon: Trophy },
      { href: "/bts", label: "Beat the Streak", icon: Crosshair },
      { href: "/fantasy", label: "Fantasy", icon: Users },
      { href: "/bracket", label: "Bracket", icon: Network },
    ] },
    { name: "Research", links: [
      { href: "/intel", label: "Player Intel", icon: Search },
      { href: "/data-breakdown", label: "Data Breakdown", icon: ChartNoAxesCombined },
      { href: "/markets", label: "Prediction Markets", icon: Activity },
      { href: "/ml-insights", label: "Model Performance", icon: Brain },
    ] },
    { name: "Account", links: [{ href: "/settings", label: "Settings", icon: Settings }] },
    ...(owner ? [{ name: "Owner", links: [
      { href: "/book", label: "The Book", icon: BookOpen },
      { href: "/insights", label: "App Insights", icon: Gauge },
    ] }] : []),
  ];
}

function NavGroup({ name, links, mobile = false, close }: {
  name: string; links: Item[]; mobile?: boolean; close?: () => void;
}) {
  const [location] = useHashLocation();
  return (
    <section aria-label={name}>
      <h2 className="px-2 mb-1 text-[11px] uppercase tracking-widest font-bold text-[#bcb8ac]">{name}</h2>
      <div className={mobile ? "grid grid-cols-2 gap-1.5" : "space-y-0.5"}>
        {links.map(({href, label, icon: Icon}) => {
          const current = isCurrentPath(location, href);
          return (
            <Link key={href} href={href} onClick={close} aria-current={current ? "page" : undefined}
              data-testid={`${mobile ? "mobile-more" : "nav"}-${label.toLowerCase().replace(/\s+/g, "-")}`}
              className={`flex items-center gap-2 rounded-lg px-2.5 py-2 font-medium leading-tight hover:bg-white/10 focus-visible:outline-white ${
                mobile ? "min-h-11 text-[13px]" : "text-sm"
              } ${current ? "bg-white/15 text-white" : mobile ? "bg-white/5 text-slate-100" : "text-slate-300"}`}>
              <Icon size={16} className="shrink-0" aria-hidden />{label}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
// ── Clubhouse IQ Logo — exact brand image + cursive wordmark ─────────────
export function CiqLogo({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const imgSize  = size === "sm" ? 30 : size === "lg" ? 48 : 38;
  const scriptSz = size === "sm" ? 15 : size === "lg" ? 23 : 18;
  const iqSz     = size === "sm" ? 13 : size === "lg" ? 21 : 16;
  const subSz    = size === "sm" ?  9 : size === "lg" ? 12 : 10;
  const showSub  = size !== "sm";

  return (
    <div className="flex items-center gap-2.5" style={{ userSelect: "none" }}>
      {/* Exact brand image */}
      <img
        src={chLogoSrc}
        alt="Clubhouse IQ"
        width={imgSize}
        height={imgSize}
        style={{ borderRadius: 6, flexShrink: 0, objectFit: "contain" }}
      />
      {/* Cursive wordmark */}
      <div className="leading-none">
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
export function DesktopSidebar() {
  const { user, isOwner, logout } = useAuth();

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
      <nav aria-label="Sidebar" className="flex-1 py-4 px-3 space-y-5 overflow-y-auto">
        <NavGroup name="Today" links={primary.map(item => ({
          ...item, label: item.href === "/best-bets" ? "Best Bets" : item.href === "/line-movement" ? "Line Movement" : item.label,
        }))} />
        {groups(isOwner).map(group => <NavGroup key={group.name} {...group} />)}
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
  const sheet = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => sheet.current?.close();
  useEffect(() => { close(); }, [location]);
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 768px)");
    desktop.addEventListener("change", close);
    return () => desktop.removeEventListener("change", close);
  }, []);
  const active = activeDestination(location);
  const style = (on: boolean) => `flex flex-1 min-h-14 flex-col items-center justify-center gap-1 text-xs font-semibold border-t-2 ${
    on ? "text-white border-[#e7bd77] bg-white/10" : "text-slate-300 border-transparent"
  }`;

  return (
    <>
      <dialog ref={sheet} aria-labelledby="more-title" data-testid="mobile-more-sheet"
        onClose={() => setOpen(false)} onClick={e => { if (e.target === e.currentTarget) close(); }}
        className="fixed inset-x-0 bottom-0 top-auto m-0 w-full max-w-none max-h-[90dvh] rounded-t-2xl bg-[#13233A] text-white backdrop:bg-black/50 overflow-y-auto overscroll-contain">
        <div className="px-3 space-y-4" style={{ paddingBottom: "calc(20px + env(safe-area-inset-bottom, 0px))" }}>
          <div className="sticky top-0 flex justify-between items-center bg-[#13233A] border-b border-white/15 pt-2">
            <h2 id="more-title" className="font-bold pl-2">More</h2>
            <button aria-label="Close menu" onClick={close} className="grid place-items-center h-11 w-11"><X size={20} /></button>
          </div>
          {groups(isOwner).map(group => <NavGroup key={group.name} {...group} mobile close={close} />)}
        </div>
      </dialog>
      <nav aria-label="Primary" className="md:hidden fixed bottom-0 left-0 right-0 z-50 flex bg-[#13233A]"
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}>
        {primary.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} aria-current={active === href ? "page" : undefined}
            data-testid={`mobile-nav-${label.toLowerCase()}`} className={style(active === href)}>
            <Icon size={20} aria-hidden />{label}
          </Link>
        ))}
        <button data-testid="mobile-nav-more" aria-haspopup="dialog" aria-expanded={open}
          onClick={() => { sheet.current?.showModal(); setOpen(true); }} className={style(open || active === "more")}>
          <Menu size={20} aria-hidden />More
        </button>
      </nav>
    </>
  );
}

export default DesktopSidebar;
