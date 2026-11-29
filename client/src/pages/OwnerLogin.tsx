import { useState } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/context/AuthContext";
import { Lock, Mail, KeyRound, AlertCircle, CheckCircle, LogOut } from "lucide-react";

type Mode = "pin" | "code" | "setup";

const NAVY = "#13233A";
const CREAM = "#F6F1E7";
const INK = "#131A24";
const OWNER_EMAIL = "adam.budnick8@gmail.com";

const inputStyle = { background: CREAM, borderColor: "rgba(19,35,58,0.2)", color: INK } as const;

export default function OwnerLogin() {
  const { login, logout, isOwner, user } = useAuth();
  const [, navigate] = useLocation();
  const [mode, setMode] = useState<Mode>("pin");
  const [email, setEmail] = useState(OWNER_EMAIL);
  const [pin, setPin] = useState("");
  const [code, setCode] = useState("");
  const [newPin, setNewPin] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  function switchMode(m: Mode) { setMode(m); setError(""); setSuccess(""); setPin(""); setNewPin(""); }

  async function post(url: string, body: any) {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, data };
  }

  function finish(token: string, u: any) {
    login(token, u);
    navigate("/insights");
  }

  async function handlePin(e: React.FormEvent) {
    e.preventDefault(); setError(""); setLoading(true);
    try {
      const { ok, data } = await post("/api/auth/login", { email: email.trim(), pin: pin.trim() });
      if (!ok) { setError(data.error ?? "Sign-in failed."); return; }
      if (!data.isOwner) { setError("That account isn't the owner account."); return; }
      const me = await fetch("/api/me", { headers: { Authorization: `Bearer ${data.token}` } }).then(r => r.json());
      finish(data.token, me);
    } catch { setError("Network error — please try again."); }
    finally { setLoading(false); }
  }

  async function handleCode(e: React.FormEvent) {
    e.preventDefault(); setError(""); setLoading(true);
    try {
      const { ok, data } = await post("/api/auth/dev-login", { code: code.trim() });
      if (!ok) { setError(data.error ?? "Invalid access code."); return; }
      finish(data.token, data.user);
    } catch { setError("Network error — please try again."); }
    finally { setLoading(false); }
  }

  async function handleSetup(e: React.FormEvent) {
    e.preventDefault(); setError(""); setLoading(true);
    try {
      const { ok, data } = await post("/api/auth/owner-setup", { code: code.trim(), pin: newPin.trim() });
      if (!ok) { setError(data.error ?? "Setup failed."); return; }
      finish(data.token, data.user);
    } catch { setError("Network error — please try again."); }
    finally { setLoading(false); }
  }

  async function handleForgot() {
    setError(""); setSuccess("");
    if (!email.trim()) { setError("Enter your owner email first."); return; }
    const { ok, data } = await post("/api/auth/forgot-pin", { email: email.trim() });
    if (!ok) { setError(data.error ?? "Couldn't send the reset email."); return; }
    setSuccess("If that email is on file, a PIN reset link is on its way.");
  }

  // Already signed in as owner on this device
  if (isOwner) {
    return (
      <div className="flex justify-center py-10 px-4">
        <div className="w-full max-w-sm rounded-2xl p-6 shadow-lg text-center" style={{ background: "#fff", border: "1px solid rgba(19,35,58,0.08)" }}>
          <div style={{ fontSize: 36, marginBottom: 8 }}>👑</div>
          <p className="text-lg font-black" style={{ color: INK }}>Signed in as owner</p>
          <p className="text-xs text-muted-foreground mt-1 mb-5">{user?.email} · stays signed in on this device for 30 days</p>
          <div className="grid grid-cols-2 gap-2 mb-3">
            <Link href="/insights" className="py-2.5 rounded-xl text-sm font-bold" style={{ background: NAVY, color: CREAM }}>Insights</Link>
            <Link href="/book" className="py-2.5 rounded-xl text-sm font-bold" style={{ background: NAVY, color: CREAM }}>Book</Link>
          </div>
          <button onClick={() => { logout(); }} className="w-full py-2.5 rounded-xl text-sm font-bold flex items-center justify-center gap-2"
            style={{ background: "rgba(19,35,58,0.06)", color: "#A23B32" }} data-testid="button-owner-logout">
            <LogOut size={14} /> Sign out on this device
          </button>
        </div>
      </div>
    );
  }

  const tabs: { id: Mode; label: string }[] = [
    { id: "pin", label: "Email & PIN" },
    { id: "code", label: "Access code" },
  ];

  return (
    <div className="flex justify-center py-8 px-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-5">
          <div style={{ fontSize: 34 }}>👑</div>
          <h1 className="text-xl font-black" style={{ color: INK }}>Owner Login</h1>
          <p className="text-xs text-muted-foreground mt-1">Unlock Insights, Book and owner tools on this device.</p>
        </div>

        <div className="rounded-2xl p-6 shadow-lg" style={{ background: "#fff", border: "1px solid rgba(19,35,58,0.08)" }}>
          {mode !== "setup" && (
            <div className="flex rounded-xl p-1 mb-5" style={{ background: "rgba(19,35,58,0.05)" }}>
              {tabs.map(t => (
                <button key={t.id} onClick={() => switchMode(t.id)} type="button"
                  className="flex-1 py-2 rounded-lg text-xs font-bold transition-all"
                  style={{ background: mode === t.id ? NAVY : "transparent", color: mode === t.id ? CREAM : "#3D4B58" }}
                  data-testid={`tab-owner-${t.id}`}>
                  {t.label}
                </button>
              ))}
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2 rounded-xl px-3 py-2.5 mb-4 text-sm" style={{ background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.25)", color: "#dc2626" }}>
              <AlertCircle size={14} className="flex-shrink-0" /> {error}
            </div>
          )}
          {success && (
            <div className="flex items-center gap-2 rounded-xl px-3 py-2.5 mb-4 text-sm" style={{ background: "rgba(34,197,94,0.08)", border: "1px solid rgba(34,197,94,0.25)", color: "#16a34a" }}>
              <CheckCircle size={14} className="flex-shrink-0" /> {success}
            </div>
          )}

          {mode === "pin" && (
            <form onSubmit={handlePin} className="space-y-4">
              <div>
                <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1.5 block">Owner email</label>
                <div className="relative">
                  <Mail size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <input type="email" value={email} onChange={e => setEmail(e.target.value)} required autoComplete="username"
                    className="w-full pl-8 pr-3 py-2.5 rounded-xl border text-sm outline-none" style={inputStyle} data-testid="input-owner-email" />
                </div>
              </div>
              <div>
                <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1.5 block">PIN</label>
                <input type="password" value={pin} onChange={e => setPin(e.target.value.slice(0, 4))} required autoComplete="current-password"
                  inputMode="text" maxLength={4} placeholder="••••"
                  className="w-full px-4 py-3 rounded-xl border-2 text-center text-xl font-black tracking-[0.4em] outline-none" style={inputStyle} data-testid="input-owner-pin" />
              </div>
              <button type="submit" disabled={loading || !email.trim() || pin.trim().length !== 4}
                className="w-full py-3 rounded-xl font-black text-sm flex items-center justify-center gap-2 disabled:opacity-40"
                style={{ background: NAVY, color: CREAM }} data-testid="button-owner-signin">
                <Lock size={14} /> {loading ? "Signing in…" : "Sign in"}
              </button>
              <div className="flex justify-between text-xs">
                <button type="button" onClick={handleForgot} className="font-semibold hover:underline" style={{ color: "#3D4B58" }}>Forgot PIN?</button>
                <button type="button" onClick={() => switchMode("setup")} className="font-semibold hover:underline" style={{ color: "#3D4B58" }} data-testid="link-owner-setup">Set up / reset PIN</button>
              </div>
            </form>
          )}

          {mode === "code" && (
            <form onSubmit={handleCode} className="space-y-4">
              <p className="text-xs text-muted-foreground text-center">Enter your owner access code.</p>
              <input type="password" value={code} onChange={e => setCode(e.target.value)} placeholder="Access code" autoComplete="off" required
                className="w-full px-4 py-3 rounded-xl border-2 text-center text-xl font-black tracking-[0.3em] uppercase outline-none" style={inputStyle} data-testid="input-owner-code" />
              <button type="submit" disabled={loading || !code.trim()}
                className="w-full py-3 rounded-xl font-black text-sm flex items-center justify-center gap-2 disabled:opacity-40"
                style={{ background: NAVY, color: CREAM }} data-testid="button-owner-code">
                <KeyRound size={14} /> {loading ? "Checking…" : "Unlock"}
              </button>
            </form>
          )}

          {mode === "setup" && (
            <form onSubmit={handleSetup} className="space-y-4">
              <div className="text-center">
                <p className="text-sm font-bold" style={{ color: INK }}>Set up or reset owner PIN</p>
                <p className="text-xs text-muted-foreground mt-1">Confirm with your owner access code, then choose a new 4-character PIN for {OWNER_EMAIL}.</p>
              </div>
              <input type="password" value={code} onChange={e => setCode(e.target.value)} placeholder="Access code" autoComplete="off" required
                className="w-full px-4 py-3 rounded-xl border-2 text-center text-lg font-black tracking-[0.3em] uppercase outline-none" style={inputStyle} data-testid="input-setup-code" />
              <input type="password" value={newPin} onChange={e => setNewPin(e.target.value.slice(0, 4))} placeholder="New PIN" maxLength={4} autoComplete="new-password" required
                className="w-full px-4 py-3 rounded-xl border-2 text-center text-lg font-black tracking-[0.4em] outline-none" style={inputStyle} data-testid="input-setup-pin" />
              <button type="submit" disabled={loading || !code.trim() || newPin.trim().length !== 4}
                className="w-full py-3 rounded-xl font-black text-sm disabled:opacity-40" style={{ background: NAVY, color: CREAM }} data-testid="button-setup-save">
                {loading ? "Saving…" : "Save PIN & sign in"}
              </button>
              <button type="button" onClick={() => switchMode("pin")} className="w-full text-xs font-semibold hover:underline" style={{ color: "#3D4B58" }}>Back to sign in</button>
            </form>
          )}
        </div>
        <p className="text-center text-[11px] text-muted-foreground mt-4">You stay signed in on this device for 30 days.</p>
      </div>
    </div>
  );
}
