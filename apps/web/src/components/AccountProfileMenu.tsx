"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/firebase";
import { friendly } from "../lib/authErrors";
import { logout, useLang } from "../ui";

// Account menu for the upper-right header of every dashboard (customer, agent, sub-admin, super admin).
// Built for 2G / EDGE: one small component, no images, no icon fonts, no extra libraries. The avatar is drawn with CSS
// from the person's initials. The profile is fetched once per page load (GET /me/profile) and cached.
//   GET   /me/profile          read the own profile
//   PATCH /me/profile          change name / username / email / phone / language (email and phone need the current password)
//   POST  /me/change-password  change the password
// When the server answers reauthRequired the sign-in identity changed, every session was revoked, and the user is signed out.

type Lang = "en" | "am";
type Profile = {
  role: string;
  fullName: string | null;
  username: string | null;
  email: string | null;
  phone: string | null;
  preferredLanguage: string;
  loginMethod: "email" | "phone";
  emailEditable: boolean;
};

const patch = (path: string, body: object) => api(path, { method: "PATCH", body: JSON.stringify(body) });
const postJson = (path: string, body: object) => api(path, { method: "POST", body: JSON.stringify(body) });

let cache: Profile | null = null; // survives menu open/close and tab switches inside the dashboard

const ROLE: Record<Lang, Record<string, string>> = {
  en: { customer: "Customer", agent: "Agent", sub_admin: "Sub-Admin", super_admin: "Super Admin" },
  am: { customer: "ደንበኛ", agent: "ወኪል", sub_admin: "ንዑስ አስተዳዳሪ", super_admin: "ዋና አስተዳዳሪ" },
};

const T: Record<Lang, Record<string, string>> = {
  en: {
    account: "My account", loading: "Loading...", retry: "Try again", loadFail: "Could not load your profile.",
    fullName: "Full name", username: "Username", email: "Email", phone: "Phone", language: "Preferred language",
    save: "Save changes", saving: "Saving...", saved: "Saved.", nothing: "Nothing to save.",
    currentPw: "Current password", needPw: "Enter your current password to change your email or phone.",
    changePw: "Change password", newPw: "New password", confirmPw: "Repeat new password", mismatch: "The new passwords do not match.",
    updatePw: "Update password", close: "Close", signInAgain: "Sign in again",
    reauth: "Your sign-in details changed. You will be signed out now. Sign in again to continue.",
    pwDone: "Password changed. You will be signed out now. Sign in again with the new password.",
    fixedEmail: "This email is fixed.", phoneLogin: "You sign in with your phone number.",
  },
  am: {
    account: "የእኔ መለያ", loading: "በመጫን ላይ...", retry: "እንደገና ሞክር", loadFail: "መገለጫዎን መጫን አልተቻለም።",
    fullName: "ሙሉ ስም", username: "የተጠቃሚ ስም", email: "ኢሜይል", phone: "ስልክ", language: "ተመራጭ ቋንቋ",
    save: "ለውጦችን አስቀምጥ", saving: "በማስቀመጥ ላይ...", saved: "ተቀምጧል።", nothing: "የሚቀመጥ ለውጥ የለም።",
    currentPw: "የአሁኑ የይለፍ ቃል", needPw: "ኢሜይል ወይም ስልክ ለመቀየር የአሁኑን የይለፍ ቃል ያስገቡ።",
    changePw: "የይለፍ ቃል ቀይር", newPw: "አዲስ የይለፍ ቃል", confirmPw: "አዲሱን የይለፍ ቃል ድገም", mismatch: "አዲሶቹ የይለፍ ቃሎች አይመሳሰሉም።",
    updatePw: "የይለፍ ቃል አዘምን", close: "ዝጋ", signInAgain: "እንደገና ግባ",
    reauth: "የመግቢያ መረጃዎ ተቀይሯል። አሁን ይወጣሉ። ለመቀጠል እንደገና ይግቡ።",
    pwDone: "የይለፍ ቃል ተቀይሯል። አሁን ይወጣሉ። በአዲሱ የይለፍ ቃል እንደገና ይግቡ።",
    fixedEmail: "ይህ ኢሜይል ቋሚ ነው።", phoneLogin: "በስልክ ቁጥርዎ ነው የሚገቡት።",
  },
};

const initialsOf = (p: Profile | null): string => {
  const src = (p?.fullName || p?.username || (p?.loginMethod === "email" ? p?.email?.split("@")[0] : "") || "").trim();
  const words = src.split(/[\s._-]+/).filter(Boolean);
  const s = words.length >= 2 ? words[0]![0]! + words[1]![0]! : (words[0] ?? "").slice(0, 2);
  return s ? s.toUpperCase() : "?";
};

export default function AccountProfileMenu() {
  const { lang } = useLang();
  const s = T[lang];
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(cache);
  const [loadErr, setLoadErr] = useState("");
  const [f, setF] = useState({ fullName: "", username: "", email: "", phone: "", preferredLanguage: "en" });
  const [curPw, setCurPw] = useState("");
  const [pw, setPw] = useState({ cur: "", next: "", again: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [reauth, setReauth] = useState<string | null>(null);

  const fill = (p: Profile) => setF({
    fullName: p.fullName ?? "", username: p.username ?? "", email: p.email ?? "", phone: p.phone ?? "", preferredLanguage: p.preferredLanguage || "en",
  });

  const load = () => {
    setLoadErr("");
    api("/me/profile")
      .then((p: Profile) => { cache = p; setProfile(p); fill(p); })
      .catch((e: any) => setLoadErr(friendly(e, lang)));
  };

  useEffect(() => { if (cache) fill(cache); else load(); }, []);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent | TouchEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("touchstart", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("touchstart", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  // After a sign-in identity change the server has revoked every session: sign out (the user can also tap the button).
  useEffect(() => {
    if (!reauth) return;
    const id = setTimeout(() => { logout(); }, 3500);
    return () => clearTimeout(id);
  }, [reauth]);

  const phoneOnly = profile?.loginMethod === "phone";
  const emailLocked = profile ? !profile.emailEditable : false;
  const changedKeys = (): string[] => {
    if (!profile) return [];
    const cur: Record<string, string> = {
      fullName: profile.fullName ?? "", username: profile.username ?? "", email: phoneOnly ? "" : profile.email ?? "",
      phone: profile.phone ?? "", preferredLanguage: profile.preferredLanguage || "en",
    };
    return Object.keys(cur).filter((k) => {
      if (k === "email" && (phoneOnly || emailLocked)) return false;
      return (f as Record<string, string>)[k]!.trim() !== cur[k];
    });
  };
  const changed = changedKeys();
  const needsPw = changed.includes("email") || changed.includes("phone");

  const save = async () => {
    if (busy || !profile) return;
    if (!changed.length) { setMsg({ tone: "ok", text: s.nothing }); return; }
    const body: Record<string, string> = {};
    for (const k of changed) body[k] = (f as Record<string, string>)[k]!.trim();
    if (needsPw) {
      if (!curPw) { setMsg({ tone: "bad", text: s.needPw }); return; }
      body.currentPassword = curPw;
    }
    setBusy(true);
    setMsg(null);
    try {
      const r: any = await patch("/me/profile", body);
      if (r?.reauthRequired) { setReauth(s.reauth); return; }
      cache = { ...profile, ...r }; setProfile(cache); fill(cache!); setCurPw("");
      setMsg({ tone: "ok", text: s.saved });
    } catch (e: any) {
      setMsg({ tone: "bad", text: friendly(e, lang) });
    } finally {
      setBusy(false);
    }
  };

  const changePassword = async () => {
    if (busy) return;
    if (pw.next !== pw.again) { setMsg({ tone: "bad", text: s.mismatch }); return; }
    setBusy(true);
    setMsg(null);
    try {
      const r: any = await postJson("/me/change-password", { currentPassword: pw.cur, newPassword: pw.next });
      setPw({ cur: "", next: "", again: "" });
      if (r?.reauthRequired) setReauth(s.pwDone); else setMsg({ tone: "ok", text: s.saved });
    } catch (e: any) {
      setMsg({ tone: "bad", text: friendly(e, lang) });
    } finally {
      setBusy(false);
    }
  };

  const role = profile?.role ?? "";
  const set = (k: string) => (e: { target: { value: string } }) => setF((o) => ({ ...o, [k]: e.target.value }));

  return (
    <div className="apm" ref={box}>
      <style>{CSS}</style>
      <button type="button" className="apm-btn" aria-haspopup="dialog" aria-expanded={open} aria-label={s.account} onClick={() => setOpen((o) => !o)}>
        <span className={"apm-av r-" + role}>{initialsOf(profile)}</span>
      </button>
      {open && (
        <div className="apm-panel" role="dialog" aria-label={s.account}>
          {reauth ? (
            <div>
              <p className="apm-note ok">{reauth}</p>
              <button type="button" className="btn small block" onClick={() => logout()}>{s.signInAgain}</button>
            </div>
          ) : !profile ? (
            <div>
              <p className="muted" style={{ margin: 0 }}>{loadErr || s.loading}</p>
              {loadErr && <button type="button" className="btn small ghost" style={{ marginTop: 8 }} onClick={load}>{s.retry}</button>}
            </div>
          ) : (
            <>
              <div className="apm-head">
                <span className={"apm-av big r-" + role}>{initialsOf(profile)}</span>
                <div className="apm-who">
                  <b>{profile.fullName || profile.username || s.account}</b>
                  <span className={"apm-badge r-" + role}>{ROLE[lang][role] ?? role}</span>
                </div>
              </div>

              <label className="apm-l">{s.fullName}<input className="input" value={f.fullName} onChange={set("fullName")} maxLength={80} autoComplete="name" /></label>
              <label className="apm-l">{s.username}<input className="input" value={f.username} onChange={set("username")} maxLength={30} autoComplete="username" /></label>
              {phoneOnly ? (
                <>
                  <label className="apm-l">{s.phone}<input className="input" inputMode="tel" value={f.phone} onChange={set("phone")} autoComplete="tel" /></label>
                  <p className="muted apm-hint">{s.phoneLogin}</p>
                </>
              ) : (
                <>
                  <label className="apm-l">{s.email}<input className="input" type="email" value={f.email} onChange={set("email")} readOnly={emailLocked} autoComplete="email" /></label>
                  {emailLocked && <p className="muted apm-hint">{s.fixedEmail}</p>}
                  <label className="apm-l">{s.phone}<input className="input" inputMode="tel" value={f.phone} onChange={set("phone")} autoComplete="tel" /></label>
                </>
              )}
              <label className="apm-l">{s.language}
                <select className="input" value={f.preferredLanguage} onChange={set("preferredLanguage")}>
                  <option value="en">English</option>
                  <option value="am">አማርኛ</option>
                </select>
              </label>
              {needsPw && (
                <label className="apm-l">{s.currentPw}
                  <input className="input" type="password" value={curPw} onChange={(e) => setCurPw(e.target.value)} autoComplete="current-password" />
                  <span className="muted apm-hint">{s.needPw}</span>
                </label>
              )}
              <button type="button" className="btn small block" disabled={busy} onClick={save}>{busy ? s.saving : s.save}</button>

              <details className="apm-pw">
                <summary>{s.changePw}</summary>
                <label className="apm-l">{s.currentPw}<input className="input" type="password" value={pw.cur} onChange={(e) => setPw((o) => ({ ...o, cur: e.target.value }))} autoComplete="current-password" /></label>
                <label className="apm-l">{s.newPw}<input className="input" type="password" value={pw.next} onChange={(e) => setPw((o) => ({ ...o, next: e.target.value }))} autoComplete="new-password" /></label>
                <label className="apm-l">{s.confirmPw}<input className="input" type="password" value={pw.again} onChange={(e) => setPw((o) => ({ ...o, again: e.target.value }))} autoComplete="new-password" /></label>
                <button type="button" className="btn small block" disabled={busy || !pw.cur || !pw.next} onClick={changePassword}>{busy ? s.saving : s.updatePw}</button>
              </details>

              {msg && <p className={"apm-note " + msg.tone} role="status">{msg.text}</p>}
              <button type="button" className="btn small ghost block" style={{ marginTop: 8 }} onClick={() => setOpen(false)}>{s.close}</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// Plain CSS only: no images, no fonts, no animation (cheap to parse and paint on slow phones).
const CSS = `
.apm{position:relative;display:inline-block}
.apm-btn{background:none;border:0;padding:0;cursor:pointer;border-radius:50%;line-height:0;min-width:40px;min-height:40px;display:inline-flex;align-items:center;justify-content:center}
.apm-btn:focus-visible{outline:2px solid var(--accent-cyan,#38bdf8);outline-offset:2px}
.apm-av{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:50%;font:700 13px/1 system-ui,sans-serif;letter-spacing:.5px;color:var(--accent-cyan-ink,#041e2e);background:var(--accent-cyan,#38bdf8)}
.apm-av.big{width:48px;height:48px;font-size:17px;flex:none}
.apm-av.r-agent{background:var(--accent-emerald,#2ee59d);color:var(--accent-emerald-ink,#042417)}
.apm-av.r-sub_admin{background:var(--accent-gold,#f5b718);color:var(--accent-gold-ink,#171002)}
.apm-av.r-super_admin{background:var(--accent-violet,#a78bfa);color:var(--accent-violet-ink,#170b2e)}
.apm-panel{position:absolute;right:0;top:calc(100% + 6px);z-index:60;width:min(92vw,340px);max-height:80vh;overflow:auto;background:var(--card,#11192e);color:var(--text,#f1f5f9);border:1px solid var(--line,#243356);border-radius:12px;padding:12px;box-shadow:0 6px 18px rgba(0,0,0,.35);text-align:left}
.apm-head{display:flex;align-items:center;gap:10px;margin-bottom:10px}
.apm-who{display:flex;flex-direction:column;gap:4px;min-width:0}
.apm-who b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.apm-badge{align-self:flex-start;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;color:var(--accent-cyan-ink,#041e2e);background:var(--accent-cyan,#38bdf8)}
.apm-badge.r-agent{background:var(--accent-emerald,#2ee59d);color:var(--accent-emerald-ink,#042417)}
.apm-badge.r-sub_admin{background:var(--accent-gold,#f5b718);color:var(--accent-gold-ink,#171002)}
.apm-badge.r-super_admin{background:var(--accent-violet,#a78bfa);color:var(--accent-violet-ink,#170b2e)}
.apm-l{display:block;font-size:12px;color:var(--muted,#94a3b8);margin-bottom:8px}
.apm-l .input{display:block;width:100%;margin-top:3px;color:var(--text,#f1f5f9)}
.apm-hint{display:block;font-size:11px;margin:2px 0 8px}
.apm-pw{margin-top:10px;border-top:1px solid var(--line,#243356);padding-top:8px}
.apm-pw summary{cursor:pointer;font-size:13px;margin-bottom:8px}
.apm-note{font-size:13px;margin:8px 0 0}
.apm-note.ok{color:var(--green,#2ee59d)}
.apm-note.bad{color:var(--red,#ff6b7a)}
`;
