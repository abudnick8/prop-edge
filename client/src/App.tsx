import { Switch, Route, Router as WouterRouter, Link, Redirect } from "wouter";
import { useHashLocation } from "wouter/use-hash-location";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { Toaster } from "@/components/ui/toaster";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import Login from "@/pages/Login";
import ResetPIN from "@/pages/ResetPIN";
import OwnerLogin from "@/pages/OwnerLogin";
import Dashboard from "@/pages/Dashboard";
import ClubhouseBrain from "@/pages/ClubhouseBrain";
import BrainWorkspace from "@/components/BrainWorkspace";
import { normalizeFlags, type Flag, type WorkspaceSlug } from "@/lib/brainDirectory";
import AllBets from "@/pages/AllBets";
import BetDetail from "@/pages/BetDetail";
import Settings from "@/pages/Settings";
import Ask from "@/pages/Ask";
import Bracket from "@/pages/Bracket";
import Lotto from "@/pages/Lotto";
import LineMovement from "@/pages/LineMovement";
import PickDetail from "@/pages/PickDetail";
import PredictionMarkets from "@/pages/PredictionMarkets";
import TopTraders from "@/pages/TopTraders";
import Fantasy from "@/pages/Fantasy";
import HighConviction from "@/pages/HighConviction";
import LinemateProps from "@/pages/LinemateProps";
import LiveScores from "@/pages/LiveScores";
import MLInsights from "@/pages/MLInsights";
import NotFound from "@/pages/not-found";
import BTS from "@/pages/BTS";
import DataBreakdown from "@/pages/DataBreakdown";
import BestBets from "@/pages/BestBets";
import { BetsTabs } from "@/components/BetsTabs";
import EndZone from "@/pages/EndZone";
import Book from "@/pages/Book";
import AppInsights from "@/pages/AppInsights";
import PlayerIntel from "@/pages/PlayerIntel";
import { DesktopSidebar, MobileTabBar, CiqLogo } from "@/components/Sidebar";
import NotificationCenter from "@/components/NotificationCenter";
import AskDrawer from "@/components/AskDrawer";
import { AskConversation } from "@/context/AskConversation";
import { useWebSocket } from "@/hooks/useWebSocket";
import { useVersionCheck } from "@/hooks/useVersionCheck";
import {MotionControl,MotionProvider} from "@/components/SignalMotion";
import {motionPath} from "@/lib/signalMotion";
import React, { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { X, AlertTriangle, Info, CheckCircle } from "lucide-react";

// ── Error Boundary — catches runtime crashes instead of blank screen ─────────
class ErrorBoundary extends React.Component<
  { children: React.ReactNode; fallback?: string },
  { error: Error | null }
> {
  constructor(props: any) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("[CIQ ErrorBoundary]", error, info.componentStack);
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{
          minHeight: "100vh", background: "#F6F1E7", display: "flex",
          flexDirection: "column", alignItems: "center", justifyContent: "center",
          padding: "24px", fontFamily: "system-ui, sans-serif",
        }}>
          <div style={{ background: "#fff", borderRadius: 18, padding: "28px 24px", maxWidth: 400, width: "100%", border: "1px solid rgba(19,35,58,0.10)", textAlign: "center" }}>
            <div style={{ fontSize: 36, marginBottom: 12 }}>⚠️</div>
            <p style={{ fontSize: 16, fontWeight: 800, color: "#131A24", margin: "0 0 8px" }}>Something went wrong</p>
            <p style={{ fontSize: 12, color: "#64748b", margin: "0 0 16px", lineHeight: 1.5 }}>
              {this.state.error.message || "An unexpected error occurred."}
            </p>
            <button
              onClick={() => { this.setState({ error: null }); window.location.hash = "/"; }}
              style={{ background: "#13233A", color: "#F6F1E7", border: "none", borderRadius: 12, padding: "10px 24px", fontWeight: 700, fontSize: 13, cursor: "pointer" }}
            >
              Go to Dashboard
            </button>
            <button
              onClick={() => window.location.reload()}
              style={{ background: "transparent", color: "#64748b", border: "1px solid rgba(19,35,58,0.15)", borderRadius: 12, padding: "10px 24px", fontWeight: 700, fontSize: 13, cursor: "pointer", marginLeft: 8 }}
            >
              Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// ── Feature flags context — fetched ONCE at app level ────────────────────────
const FeatureFlagContext = createContext<Flag[] | null>(null);

function FeatureFlagProvider({ children }: { children: ReactNode }) {
  const { data: flags = null } = useQuery<Flag[] | null>({
    queryKey: ["feature-flags-global"],
    queryFn: async () => {
      const response = await fetch("/api/feature-flags");
      return response.ok ? normalizeFlags(await response.json()) : null;
    },
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  return (
    <FeatureFlagContext.Provider value={flags}>
      {children}
    </FeatureFlagContext.Provider>
  );
}

function useFeatureFlags() {
  return useContext(FeatureFlagContext);
}

// ── Announcement context ──────────────────────────────────────────────────────
const AnnouncementContext = createContext<{ message: string; type: string } | null>(null);

function AnnouncementProvider({ children }: { children: ReactNode }) {
  const { data = null } = useQuery<{ message: string; type: string } | null>({
    queryKey: ["announcement-global"],
    queryFn: async () => {
      const r = await fetch("/api/announcement");
      if (!r.ok) return null;
      const j = await r.json();
      return j?.message ? j : null;
    },
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  return (
    <AnnouncementContext.Provider value={data}>
      {children}
    </AnnouncementContext.Provider>
  );
}

// ── Global announcement banner ────────────────────────────────────────────────
function AnnouncementBanner() {
  const data = useContext(AnnouncementContext);
  const [dismissed, setDismissed] = useState<string | null>(null);

  const msgKey = data?.message ?? null;

  useEffect(() => {
    if (msgKey) {
      const stored = sessionStorage.getItem("ciq_ann_dismissed");
      if (stored === msgKey) setDismissed(msgKey);
      else setDismissed(null);
    }
  }, [msgKey]);

  if (!data?.message || dismissed === msgKey) return null;

  const handleDismiss = () => {
    sessionStorage.setItem("ciq_ann_dismissed", msgKey!);
    setDismissed(msgKey);
  };

  const type = data.type ?? "info";
  const styles: Record<string, { bg: string; border: string; text: string; icon: ReactNode }> = {
    info:    { bg: "#1a3350", border: "rgba(99,163,235,0.4)",  text: "#bfd9f5", icon: <Info size={14} /> },
    success: { bg: "#1a3328", border: "rgba(74,180,120,0.4)",  text: "#a3e6c2", icon: <CheckCircle size={14} /> },
    warning: { bg: "#3a2a0a", border: "rgba(230,170,60,0.4)",  text: "#f5d78e", icon: <AlertTriangle size={14} /> },
    error:   { bg: "#3a1010", border: "rgba(220,80,80,0.4)",   text: "#f5a8a8", icon: <AlertTriangle size={14} /> },
  };
  const s = styles[type] ?? styles.info;

  return (
    <div style={{
      background: s.bg,
      borderBottom: `1px solid ${s.border}`,
      color: s.text,
      padding: "9px 16px",
      display: "flex",
      alignItems: "center",
      gap: 10,
      fontSize: 13,
      fontWeight: 500,
    }}>
      <span style={{ flexShrink: 0, opacity: 0.85 }}>{s.icon}</span>
      <span style={{ flex: 1, lineHeight: 1.4 }}>{data.message}</span>
      <button
        onClick={handleDismiss}
        style={{ flexShrink: 0, background: "none", border: "none", cursor: "pointer", color: s.text, opacity: 0.7, padding: "2px 4px", borderRadius: 4, display: "flex", alignItems: "center" }}
        aria-label="Dismiss announcement"
      >
        <X size={14} />
      </button>
    </div>
  );
}

function ScrollToTop() {
  const [location] = useHashLocation();
  useEffect(() => {
    const main = document.querySelector("main");
    if (main) main.scrollTop = 0;
  }, [location]);
  return null;
}

// ── FeatureGuard — feature flag / kill switch only (no tier gating) ──────────
// All features accessible to any logged-in user.
function FeatureGuard({
  children,
  flagKey,
}: {
  children: React.ReactNode;
  require?: string; // kept for call-site compat, ignored
  flagKey?: string;
}) {
  const flags = useFeatureFlags();

  // Feature flag / kill switch check (only once flags have loaded)
  if (flagKey && flags && flags.length > 0) {
    const flag = flags.find(f => f.key === flagKey);
    if (flag) {
      if (flag.kill_switch) {
        return (
          <div className="flex flex-col items-center justify-center py-20 px-6 text-center">
            <div style={{ background: "#13233A", borderRadius: 16, padding: "32px 28px", maxWidth: 360, color: "#F6F1E7" }}>
              <div style={{ fontSize: 36, marginBottom: 12 }}>🚧</div>
              <div style={{ fontWeight: 700, fontSize: 17, marginBottom: 8 }}>Feature Unavailable</div>
              <div style={{ fontSize: 13, opacity: 0.65, lineHeight: 1.5 }}>This feature is temporarily disabled. Check back soon.</div>
            </div>
          </div>
        );
      }
      if (!flag.enabled) {
        return (
          <div className="flex flex-col items-center justify-center py-20 px-6 text-center">
            <div style={{ background: "#13233A", borderRadius: 16, padding: "32px 28px", maxWidth: 360, color: "#F6F1E7" }}>
              <div style={{ fontSize: 36, marginBottom: 12 }}>🔒</div>
              <div style={{ fontWeight: 700, fontSize: 17, marginBottom: 8 }}>Currently Disabled</div>
              <div style={{ fontSize: 13, opacity: 0.65, lineHeight: 1.5 }}>This feature is not available right now.</div>
            </div>
          </div>
        );
      }
    }
  }

  return <>{children}</>;
}

// ── Owner-only guard — shows an inline access-code prompt instead of a redirect ──
function OwnerCodeGate() {
  const { login } = useAuth();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/dev-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: code.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Invalid access code.");
        return;
      }
      login(data.token, data.user);
    } catch {
      setError("Network error — please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col items-center justify-center py-20 px-6 text-center">
      <div style={{ background: "#13233A", borderRadius: 16, padding: "32px 28px", maxWidth: 360, width: "100%", color: "#F6F1E7" }}>
        <div style={{ fontSize: 36, marginBottom: 12 }}>🔒</div>
        <div style={{ fontWeight: 700, fontSize: 17, marginBottom: 8 }}>Access Code Required</div>
        <div style={{ fontSize: 13, opacity: 0.65, lineHeight: 1.5, marginBottom: 20 }}>
          Enter the access code to view this section.
        </div>
        <form onSubmit={handleSubmit} className="space-y-3">
          <input
            type="text"
            value={code}
            onChange={e => setCode(e.target.value)}
            placeholder="Enter code"
            autoComplete="off"
            autoFocus
            className="w-full px-4 py-3 rounded-xl border-2 text-center text-lg font-black tracking-[0.3em] uppercase outline-none transition-all"
            style={{ background: "#F6F1E7", borderColor: code ? "#F6F1E7" : "rgba(246,241,231,0.3)", color: "#131A24" }}
          />
          {error && (
            <div style={{ fontSize: 12, color: "#f5a8a8" }}>{error}</div>
          )}
          <button
            type="submit"
            disabled={loading || !code.trim()}
            className="w-full py-3 rounded-xl font-black text-sm transition-all disabled:opacity-40"
            style={{ background: "#F6F1E7", color: "#13233A" }}
          >
            {loading ? "Checking…" : "Unlock"}
          </button>
        </form>
        <Link href="/owner" className="block mt-4 text-xs font-semibold hover:underline" style={{ color: "rgba(246,241,231,0.75)" }}>
          Sign in with owner email &amp; PIN instead
        </Link>
      </div>
    </div>
  );
}

// ── Owner sign-in entry — always visible in the top bar (mobile + desktop) ──
function OwnerHeaderButton() {
  const { isOwner } = useAuth();
  return (
    <Link href="/owner" aria-label={isOwner ? "Owner account" : "Owner login"} title={isOwner ? "Owner account" : "Owner login"}
      data-testid="button-owner-login"
      className="ciq-owner ciq-press flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold transition-colors"
      style={isOwner
        ? { background: "rgba(162,59,50,0.18)", color: "#F0EAD9", border: "1px solid rgba(162,59,50,0.45)" }
        : { background: "rgba(255,255,255,0.06)", color: "rgba(240,234,217,0.85)", border: "1px solid rgba(255,255,255,0.14)" }}>
      <span aria-hidden="true">{isOwner ? "👑" : "🔑"}</span>
      <span>{isOwner ? "Owner" : "Owner login"}</span>
    </Link>
  );
}

function OwnerGuard({ children }: { children: React.ReactNode }) {
  const { isOwner, isLoading } = useAuth();
  if (isLoading) return null;
  if (!isOwner) return <OwnerCodeGate />;
  return <>{children}</>;
}

// ── Route components — defined as named components, NOT inline arrows ─────────
// This ensures hooks inside FeatureGuard are always called at component level
function RouteScores()      { return <FeatureGuard flagKey="live_scores"><LiveScores /></FeatureGuard>; }
function RouteFantasy()     { return <FeatureGuard flagKey="fantasy"><Fantasy /></FeatureGuard>; }
function RouteDashboard()   { return <FeatureGuard flagKey="dashboard"><Dashboard /></FeatureGuard>; }
function RouteBrain() {
  const flags=useFeatureFlags();
  if (!flags) return <p role="status">Waiting for feature access settings.</p>;
  return <FeatureGuard flagKey="line_movement"><ClubhouseBrain flags={flags}/></FeatureGuard>;
}
function RouteLinemate()    { return <><BetsTabs /><FeatureGuard flagKey="props_hub"><LinemateProps /></FeatureGuard></>; }
function RouteLotto()       { return <><BetsTabs /><FeatureGuard flagKey="lotto"><Lotto /></FeatureGuard></>; }
function RouteAllBets()     { return <><BetsTabs /><FeatureGuard flagKey="all_picks"><AllBets /></FeatureGuard></>; }
function RouteBracket()     { return <FeatureGuard flagKey="bracket"><Bracket /></FeatureGuard>; }
function RouteLineMove()    { return <FeatureGuard flagKey="line_movement"><LineMovement /></FeatureGuard>; }
function RouteMarkets()     { return <FeatureGuard flagKey="markets"><PredictionMarkets /></FeatureGuard>; }
function RouteTraders()     { return <FeatureGuard flagKey="markets"><TopTraders /></FeatureGuard>; }
function RouteConviction()  { return <FeatureGuard flagKey="top_plays"><HighConviction /></FeatureGuard>; }
function RouteMLInsights()  { return <FeatureGuard flagKey="ml_intel"><MLInsights /></FeatureGuard>; }
function RouteBTS()         { return <FeatureGuard flagKey="bts"><BTS /></FeatureGuard>; }
function RouteEndZone()     { return <EndZone />; }
function RouteIntel()       { return <PlayerIntel />; }
function RouteBook()        { return <OwnerGuard><Book /></OwnerGuard>; }
function RouteInsights()    { return <OwnerGuard><AppInsights /></OwnerGuard>; }
function RoutePickDetail(p: any)    { return <FeatureGuard flagKey="dashboard"><PickDetail {...p} /></FeatureGuard>; }
function RouteLottoDetail(p: any)   { return <FeatureGuard flagKey="lotto"><PickDetail {...p} /></FeatureGuard>; }
function RouteBestBets()     { return <><BetsTabs /><BestBets /></>; }
function RouteBetDetail(p: any)     { return <FeatureGuard flagKey="all_picks"><BetDetail {...p} /></FeatureGuard>; }

// Use the direct route components, including their original access checks.
// The four picks pages use their native content without the outbound BetsTabs.
const workspaces: Record<WorkspaceSlug, React.ComponentType> = {
  bts: RouteBTS, endzone: RouteEndZone, "pick-of-week": RouteEndZone, draftlab: RouteEndZone,
  fantasy: RouteFantasy, markets: RouteMarkets, "top-traders": RouteTraders,
  "ml-insights": RouteMLInsights, scores: RouteScores, dashboard: RouteDashboard,
  "line-movement": RouteLineMove, "data-breakdown": DataBreakdown, intel: RouteIntel,
  "best-bets": BestBets, results: BestBets, parlay: BestBets, "smart-money": BestBets,
  bets: AllBets, linemate: LinemateProps, lotto: Lotto, conviction: RouteConviction,
  bracket: RouteBracket, ask: Ask, book: RouteBook, insights: RouteInsights,
};

function RouteWorkspace({params}: {params: {slug: string}}) {
  const flags = useFeatureFlags();
  return <FeatureGuard flagKey="line_movement">
    <BrainWorkspace slug={params.slug} flags={flags} pages={workspaces} />
  </FeatureGuard>;
}

function AppInner() {
  const { isConnected } = useWebSocket();
  const [routeLocation] = useHashLocation();
  const { user } = useAuth();
  useVersionCheck();
  // Page-level sticky headers sit under the app top bar, not over it.
  const topBarRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = topBarRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const set = () => document.documentElement.style.setProperty("--ciq-topbar", `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <WouterRouter hook={useHashLocation}>
      <ScrollToTop />
      <div
        className="ciq-shell flex overflow-hidden"
        style={{ height: "100dvh", minHeight: "-webkit-fill-available", paddingTop: "env(safe-area-inset-top, 0px)", background: "#F6F1E7" }}
      >
        <DesktopSidebar />

        <AskConversation key={user?.id ?? "guest"}>
        <main className="flex-1 overflow-y-auto" style={{ background: "#F6F1E7" }}>
          {/* Top bar */}
          <div ref={topBarRef} className="sticky top-0 z-30" style={{ background: "#13233A", borderBottom: "1px solid rgba(255,255,255,0.07)" }}>
            <div className="ciq-topline flex items-center justify-between px-2 min-[360px]:px-4 md:px-6 py-3">
              <div className="flex md:hidden items-center">
                <CiqLogo size="sm" />
              </div>
              <div className="hidden md:block" />
              <div className="ciq-top-actions flex items-center gap-1 md:gap-3">
                <div className="flex items-center gap-1.5">
                  <span className="relative flex h-2 w-2" title={isConnected ? "Live feed connected" : "Live feed reconnecting..."}>
                    {isConnected && <span className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-60" style={{ background: "#3F6B4B" }} />}
                    <span className="relative inline-flex rounded-full h-2 w-2" style={{ background: isConnected ? "#3F6B4B" : "#4A5568" }} />
                  </span>
                  <span className="hidden md:inline text-[10px] font-semibold tracking-widest uppercase" style={{ color: isConnected ? "#afd7cb" : "#c3cbd4" }}>
                    {isConnected ? "Live" : "···"}
                  </span>
                </div>
                <OwnerHeaderButton />
                <MotionControl compact/>
                <AskDrawer />
                <NotificationCenter />
              </div>
            </div>
            <AnnouncementBanner />
            <span key={motionPath(routeLocation)} aria-hidden="true" className="ciq-entry-line"/>
          </div>

          <div className="ciq-route p-4 md:p-6 pb-28 md:pb-6">
            <ErrorBoundary key={routeLocation}>
            <Switch>
              <Route path="/scores"        component={RouteScores} />
              <Route path="/fantasy"       component={RouteFantasy} />
              <Route path="/settings"      component={Settings} />
              <Route path="/ask"           component={Ask} />
              <Route path="/"             component={RouteDashboard} />
              <Route path="/brain" component={RouteBrain} />
              <Route path="/brain/tools" component={RouteBrain} />
              <Route path="/brain/tool/:slug" component={RouteWorkspace} />
              <Route path={/^\/best-bets(?:\?.*)?$/} component={RouteBestBets} />
              <Route path="/linemate"      component={RouteLinemate} />
              <Route path="/lotto"         component={RouteLotto} />
              <Route path="/picks/:slug"   component={RoutePickDetail} />
              <Route path="/lotto/:slug"   component={RouteLottoDetail} />
              <Route path="/bets"          component={RouteAllBets} />
              <Route path="/bets/:id"      component={RouteBetDetail} />
              <Route path="/bracket"       component={RouteBracket} />
              <Route path="/clv"><Redirect to="/line-movement" replace /></Route>
              <Route path="/line-movement" component={RouteLineMove} />
              <Route path="/markets"       component={RouteMarkets} />
              <Route path="/markets/top-traders" component={RouteTraders} />
              <Route path="/conviction"    component={RouteConviction} />
              <Route path="/ml-insights"   component={RouteMLInsights} />
              <Route path="/bts"           component={RouteBTS} />
              <Route path={/^\/data-breakdown(?:\?.*)?$/} component={DataBreakdown} />
              <Route path="/endzone/draftlab" component={RouteEndZone} />
              <Route path="/endzone"       component={RouteEndZone} />
              <Route path="/intel"         component={RouteIntel} />
              <Route path="/book"          component={RouteBook} />
              <Route path="/insights"      component={RouteInsights} />
              <Route path="/owner"         component={OwnerLogin} />
              <Route path="/login"         component={OwnerLogin} />
              <Route component={NotFound} />
            </Switch>
            </ErrorBoundary>
          </div>
        </main>
        </AskConversation>
      </div>

      <MobileTabBar />
      <Toaster />
    </WouterRouter>
  );
}

// ── Auth guard ────────────────────────────────────────────────────────────────
// The app itself is open to everyone — no email/password/PIN required.
// Owner-only sections (Insights, Book) are protected separately by OwnerGuard,
// which prompts for the access code inline rather than blocking the whole app.
function AuthGuard() {
  const { isLoading } = useAuth();
  const [location] = useHashLocation();

  if (location.startsWith("/reset-pin")) return <ResetPIN />;

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: "#F6F1E7" }}>
        <div className="w-8 h-8 rounded-full border-2 animate-spin" style={{ borderColor: "#13233A", borderTopColor: "transparent" }} />
      </div>
    );
  }

  return <AppInner />;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <MotionProvider>
      <AuthProvider>
        <WouterRouter hook={useHashLocation}>
          <AnnouncementProvider>
            <FeatureFlagProvider>
              <AuthGuard />
            </FeatureFlagProvider>
          </AnnouncementProvider>
        </WouterRouter>
      </AuthProvider>
      </MotionProvider>
    </QueryClientProvider>
  );
}

export default App;
