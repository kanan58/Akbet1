"use client";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { api } from "../lib/firebase";
import { emailProblem, friendly, passwordProblem } from "../lib/authErrors";
import { normalizePhone } from "../lib/phone";
import { logout, useLang } from "../ui";

// Account drawer opened from the avatar in the header of every dashboard (customer, agent, sub-admin, super admin).
// Mobile first: a right-hand drawer (full width on a 320 px phone) with stacked rows and "→" chevrons. Customers also get links to the
// existing wallet and history pages; staff only see their own account rows, plus setup hints (migration 023 / FIREBASE_WEB_API_KEY).
// Built for 2G / EDGE: one component, plain CSS (inline below), no images, no icon fonts, no extra libraries. The avatar is
// drawn from the person's initials. The profile is fetched once per page load and cached (GET /me/profile, ~0.5 KB).
//   GET   /me/profile          read the own profile
//   PATCH /me/profile          full_name, username, email, phone, preferred_language (email / phone need the current password)
//   POST  /me/change-password  current + new password
// When the server answers reauthRequired the sign-in identity or password changed and every session was revoked:
// the person sees a notice and is signed out.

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
type Msg = { tone: "ok" | "bad"; text: string } | null;
type View = "menu" | "edit" | "password";

const patch = (path: string, body: object) => api(path, { method: "PATCH", body: JSON.stringify(body) });
const postJson = (path: string, body: object) => api(path, { method: "POST", body: JSON.stringify(body) });

let cache: Profile | null = null; // survives opening / closing the menu and tab switches inside the dashboard

const ROLE: Record<Lang, Record<string, string>> = {
  en: { customer: "Customer", agent: "Agent", sub_admin: "Sub-Admin", super_admin: "Super Admin" },
  am: { customer: "ደንበኛ", agent: "ወኪል", sub_admin: "ንዑስ አስተዳዳሪ", super_admin: "ዋና አስተዳዳሪ" },
};

const T: Record<Lang, Record<string, string>> = {
  en: {
    account: "My account", loading: "Loading...", retry: "Try again", loadFail: "Could not load your profile.",
    fullName: "Full name", username: "Username", email: "Email", contactEmail: "Contact email", phone: "Phone", language: "Language",
    editProfile: "Edit profile", changePw: "Change password", logout: "Log out", back: "Back", close: "Close",
    save: "Save changes", saving: "Saving...", saved: "Saved.", nothing: "Nothing to save.",
    currentPw: "Current password", newPw: "New password", confirmPw: "Repeat new password", updatePw: "Update password",
    needPw: "Enter your current password to change your email or phone.", mismatch: "The new passwords do not match.",
    nameBad: "Name: 2-80 letters (spaces, . ' - allowed).", userBad: "Username: 3-24 characters, a-z, 0-9, _ or .",
    phoneBad: "Enter a valid Ethiopian mobile number.", noClear: "This field cannot be emptied.",
    fixedEmail: "This email is fixed.", phoneLogin: "You sign in with your phone number. It will change your sign-in.",
    notSet: "Not set", reauth: "Your sign-in details changed. You will be signed out now. Sign in again to continue.",
    pwDone: "Password changed. You will be signed out now. Sign in again with the new password.", signInAgain: "Sign in again",
    secAccount: "Account", secWallet: "Wallet & history", secStaff: "Your workspace",
    profileInfo: "Profile information", profileInfoHint: "Name, username, email, phone", pwHint: "Update your sign-in password",
    deposit: "Deposit", depositHint: "Add coins through an agent", withdrawal: "Withdrawal", withdrawalHint: "Request a payout",
    pending: "Pending withdrawals", pendingHint: "Requests waiting for approval (open the Withdrawal tab)",
    payments: "Payments history", paymentsHint: "Deposits, withdrawals and transfers", bets: "Betting history", betsHint: "Casino rounds and fairness proofs",
    dashboard: "My dashboard", logoutHint: "Sign out on this device",
    setupMigration: "Setup check: the profile could not be loaded (server error). If migration 023_user_profile_fields.sql has not been applied to the database yet, apply it and reload.",
    setupKey: "Setup check: the password check could not run. On the API, make sure FIREBASE_WEB_API_KEY is set (and FIREBASE_AUTH_REFERER if that key is restricted to your site).",
  },
  am: {
    account: "የእኔ መለያ", loading: "በመጫን ላይ...", retry: "እንደገና ሞክር", loadFail: "መገለጫዎን መጫን አልተቻለም።",
    fullName: "ሙሉ ስም", username: "የተጠቃሚ ስም", email: "ኢሜይል", contactEmail: "የመገናኛ ኢሜይል", phone: "ስልክ", language: "ቋንቋ",
    editProfile: "መገለጫ አርትዕ", changePw: "የይለፍ ቃል ቀይር", logout: "ውጣ", back: "ተመለስ", close: "ዝጋ",
    save: "ለውጦችን አስቀምጥ", saving: "በማስቀመጥ ላይ...", saved: "ተቀምጧል።", nothing: "የሚቀመጥ ለውጥ የለም።",
    currentPw: "የአሁኑ የይለፍ ቃል", newPw: "አዲስ የይለፍ ቃል", confirmPw: "አዲሱን የይለፍ ቃል ድገም", updatePw: "የይለፍ ቃል አዘምን",
    needPw: "ኢሜይል ወይም ስልክ ለመቀየር የአሁኑን የይለፍ ቃል ያስገቡ።", mismatch: "አዲሶቹ የይለፍ ቃሎች አይመሳሰሉም።",
    nameBad: "ስም፡ ከ2 እስከ 80 ፊደላት (ክፍት ቦታ፣ . ' - ይፈቀዳል)።", userBad: "የተጠቃሚ ስም፡ 3-24 ቁምፊ፣ a-z፣ 0-9፣ _ ወይም .",
    phoneBad: "ትክክለኛ የኢትዮጵያ ሞባይል ቁጥር ያስገቡ።", noClear: "ይህ መስክ ባዶ ሊሆን አይችልም።",
    fixedEmail: "ይህ ኢሜይል ቋሚ ነው።", phoneLogin: "በስልክ ቁጥርዎ ነው የሚገቡት። መቀየር የመግቢያዎን ይቀይራል።",
    notSet: "አልተሞላም", reauth: "የመግቢያ መረጃዎ ተቀይሯል። አሁን ይወጣሉ። ለመቀጠል እንደገና ይግቡ።",
    pwDone: "የይለፍ ቃል ተቀይሯል። አሁን ይወጣሉ። በአዲሱ የይለፍ ቃል እንደገና ይግቡ።", signInAgain: "እንደገና ግባ",
    secAccount: "መለያ", secWallet: "ቦርሳ እና ታሪክ", secStaff: "የእርስዎ የሥራ ቦታ",
    profileInfo: "የመገለጫ መረጃ", profileInfoHint: "ስም፣ የተጠቃሚ ስም፣ ኢሜይል፣ ስልክ", pwHint: "የመግቢያ የይለፍ ቃልዎን ያዘምኑ",
    deposit: "ገንዘብ አስገባ", depositHint: "በወኪል በኩል ሳንቲም ያስገቡ", withdrawal: "ገንዘብ አውጣ", withdrawalHint: "የማውጣት ጥያቄ ያቅርቡ",
    pending: "በመጠባበቅ ላይ ያሉ ማውጣቶች", pendingHint: "ፈቃድ የሚጠብቁ ጥያቄዎች (የማውጣት ትርን ይክፈቱ)",
    payments: "የክፍያ ታሪክ", paymentsHint: "ማስገባት፣ ማውጣት እና ዝውውሮች", bets: "የውርርድ ታሪክ", betsHint: "የካሲኖ ዙሮች እና የፍትሃዊነት ማረጋገጫ",
    dashboard: "የእኔ ዳሽቦርድ", logoutHint: "በዚህ መሣሪያ ላይ ይውጡ",
    setupMigration: "የዝግጅት ምርመራ፦ መገለጫው መጫን አልተቻለም (የአገልጋይ ስህተት)። ማይግሬሽን 023_user_profile_fields.sql በዳታቤዙ ላይ ገና ካልተተገበረ ይተግብሩት እና እንደገና ይጫኑ።",
    setupKey: "የዝግጅት ምርመራ፦ የይለፍ ቃል ማረጋገጫው መሥራት አልቻለም። በAPI ላይ FIREBASE_WEB_API_KEY መዘጋጀቱን ያረጋግጡ (ቁልፉ ለድረ ገጽዎ የተገደበ ከሆነ FIREBASE_AUTH_REFERER ጭምር)።",
  },
};

// Messages for the codes the profile API sends (the API itself speaks English only).
const CODE: Record<Lang, Record<string, string>> = {
  en: {
    CURRENT_PASSWORD_WRONG: "Your current password is wrong.",
    CURRENT_PASSWORD_REQUIRED: "Enter your current password to change your email or phone.",
    TOO_MANY_ATTEMPTS: "Too many wrong passwords. Try again in a few minutes.",
    PASSWORD_CHECK_UNAVAILABLE: "The password check is temporarily unavailable. Try again later.",
    USERNAME_TAKEN: "That username is already taken.", EMAIL_TAKEN: "That email is already in use.",
    PHONE_TAKEN: "That phone number is already in use.", EMAIL_LOCKED: "The Super Admin email cannot be changed here.",
    EMAIL_RESERVED: "That email address is reserved.", INVALID_EMAIL: "Enter a valid email address.",
    WEAK_PASSWORD: "Password must be at least 8 characters and include a letter and a number.",
    SAME_PASSWORD: "Choose a new password that is different from the current one.",
    FIELD_NOT_ALLOWED: "That change is not allowed.", NO_CHANGES: "Nothing to save.",
    EMAIL_NOT_VERIFIED: "Verify your email address first, then try again.",
  },
  am: {
    CURRENT_PASSWORD_WRONG: "የአሁኑ የይለፍ ቃልዎ ትክክል አይደለም።",
    CURRENT_PASSWORD_REQUIRED: "ኢሜይል ወይም ስልክ ለመቀየር የአሁኑን የይለፍ ቃል ያስገቡ።",
    TOO_MANY_ATTEMPTS: "ብዙ የተሳሳተ የይለፍ ቃል ገብቷል። ከጥቂት ደቂቃ በኋላ ይሞክሩ።",
    PASSWORD_CHECK_UNAVAILABLE: "የይለፍ ቃል ማረጋገጫው ለጊዜው አይሰራም። በኋላ ይሞክሩ።",
    USERNAME_TAKEN: "ይህ የተጠቃሚ ስም ተይዟል።", EMAIL_TAKEN: "ይህ ኢሜይል ጥቅም ላይ ነው።",
    PHONE_TAKEN: "ይህ ስልክ ቁጥር ጥቅም ላይ ነው።", EMAIL_LOCKED: "የዋና አስተዳዳሪ ኢሜይል እዚህ መቀየር አይቻልም።",
    EMAIL_RESERVED: "ይህ ኢሜይል የተጠበቀ ነው።", INVALID_EMAIL: "ትክክለኛ ኢሜይል ያስገቡ።",
    WEAK_PASSWORD: "የይለፍ ቃል ቢያንስ 8 ቁምፊ ሆኖ ፊደልና ቁጥር መያዝ አለበት።",
    SAME_PASSWORD: "ከአሁኑ የተለየ አዲስ የይለፍ ቃል ይምረጡ።",
    FIELD_NOT_ALLOWED: "ይህ ለውጥ አይፈቀድም።", NO_CHANGES: "የሚቀመጥ ለውጥ የለም።",
    EMAIL_NOT_VERIFIED: "መጀመሪያ ኢሜይልዎን ያረጋግጡ፣ ከዚያ እንደገና ይሞክሩ።",
  },
};
const FIELD_OF: Record<string, string> = {
  USERNAME_TAKEN: "username", EMAIL_TAKEN: "email", EMAIL_LOCKED: "email", EMAIL_RESERVED: "email", INVALID_EMAIL: "email",
  PHONE_TAKEN: "phone", CURRENT_PASSWORD_WRONG: "cur", CURRENT_PASSWORD_REQUIRED: "cur", TOO_MANY_ATTEMPTS: "cur",
};
const messageOf = (e: any, lang: Lang): string => (e?.code && CODE[lang][e.code]) || friendly(e, lang);

// ---- masking: the menu shows only part of the email / phone; the full value appears only inside the edit form ----
const maskEmail = (e: string | null): string => {
  if (!e) return "";
  const [u = "", d = ""] = e.split("@");
  return `${u.slice(0, 2)}${"•".repeat(Math.max(2, Math.min(5, u.length - 2)))}@${d}`;
};
const maskPhone = (p: string | null): string => {
  if (!p) return "";
  const m = /^\+251(\d{9})$/.exec(p);
  return m ? `+251 ••• ••• ${m[1]!.slice(-3)}` : `${p.slice(0, 4)}••••${p.slice(-2)}`;
};

const initialsOf = (p: Profile | null): string => {
  const src = (p?.fullName || p?.username || (p?.loginMethod === "email" ? p?.email?.split("@")[0] : "") || "").trim();
  const words = src.split(/[\s._-]+/).filter(Boolean);
  const s = words.length >= 2 ? words[0]![0]! + words[1]![0]! : (words[0] ?? "").slice(0, 2);
  return s ? s.toUpperCase() : "?";
};

// Where each staff role lives (the drawer links there only when the person is not already on that page).
const HOME: Record<string, string> = { agent: "/agent", sub_admin: "/sub-admin", super_admin: "/super-admin" };
const STAFF_PATH = /^\/(agent|sub-admin|super-admin|admin)(\/|$)/;

const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M}\p{N} .'\-]{1,79}$/u;
const USER_RE = /^[a-z0-9][a-z0-9_.]{2,23}$/;

// Module level on purpose: a component declared inside the menu would be re-created on every keystroke and the input would lose focus.
function Field({ id, label, error, children }: { id: string; label: string; error?: string; children: ReactNode }) {
  return (
    <div className="apm-f">
      <label className="apm-l" htmlFor={id}>{label}</label>
      {children}
      {error ? <span className="apm-fe" role="alert">{error}</span> : null}
    </div>
  );
}

// One stacked action row: label, optional hint line and a "→" chevron. A link (existing page) or a button.
function Row({ label, hint, href, onClick, tone }: { label: string; hint?: string; href?: string; onClick?: () => void; tone?: "danger" }) {
  const cls = "apm-row" + (tone ? " " + tone : "");
  const inner = (
    <>
      <span className="apm-rt"><b>{label}</b>{hint ? <small>{hint}</small> : null}</span>
      <span className="apm-go" aria-hidden="true">→</span>
    </>
  );
  return href ? <Link href={href} className={cls} onClick={onClick}>{inner}</Link> : <button type="button" className={cls} onClick={onClick}>{inner}</button>;
}

export default function AccountProfileMenu() {
  const { lang, toggle } = useLang();
  const s = T[lang];
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("menu");
  const [path, setPath] = useState("");
  const [setup, setSetup] = useState<"" | "migration" | "key">(""); // staff-only setup hint, set when the server shows it is not configured yet
  const [profile, setProfile] = useState<Profile | null>(cache);
  const [loadErr, setLoadErr] = useState("");
  const [f, setF] = useState({ fullName: "", username: "", email: "", phone: "", cur: "" });
  const [pw, setPw] = useState({ cur: "", next: "", again: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [reauth, setReauth] = useState<string | null>(null);

  const load = () => {
    setLoadErr("");
    api("/me/profile")
      .then((p: Profile) => { cache = p; setProfile(p); setSetup(""); })
      .catch((e: any) => {
        setLoadErr(messageOf(e, lang));
        // With migration 023 missing the profile query fails on the new columns: a bare 5xx without any error code.
        if (typeof e?.status === "number" && e.status >= 500 && e.status !== 503 && !e?.code) setSetup("migration");
      });
  };
  useEffect(() => { if (!cache) load(); }, []);
  useEffect(() => { setPath(location.pathname); }, []);

  // First visit on this device (no saved language): follow the language saved on the account.
  useEffect(() => {
    if (!profile) return;
    let saved: string | null = null;
    try { saved = localStorage.getItem("lang"); } catch {}
    if (saved === null && profile.preferredLanguage === "am" && lang === "en") toggle();
  }, [profile?.preferredLanguage]);

  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [open]);

  // After a sign-in identity or password change the server has revoked every session: sign out (the button does it at once).
  useEffect(() => {
    if (!reauth) return;
    const id = setTimeout(() => { logout(); }, 3500);
    return () => clearTimeout(id);
  }, [reauth]);

  const phoneOnly = profile?.loginMethod === "phone";
  const emailLocked = !!profile && !profile.emailEditable;
  const role = profile?.role ?? "";

  const openMenu = () => { setOpen((o) => !o); setView("menu"); setMsg(null); setErr({}); };
  const goEdit = () => {
    if (!profile) return;
    setF({ fullName: profile.fullName ?? "", username: profile.username ?? "", email: profile.email ?? "", phone: profile.phone ?? "", cur: "" });
    setErr({}); setMsg(null); setView("edit");
  };
  const goPassword = () => { setPw({ cur: "", next: "", again: "" }); setErr({}); setMsg(null); setView("password"); };

  const pickLang = (next: Lang) => {
    if (next === lang) return;
    toggle();
    if (profile) { // saved on the account too, quietly
      cache = { ...profile, preferredLanguage: next }; setProfile(cache);
      patch("/me/profile", { preferredLanguage: next }).catch(() => {});
    }
  };

  const setField = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF((o) => ({ ...o, [k]: e.target.value })); setErr((o) => ({ ...o, [k]: "" })); };

  const saveProfile = async (ev: FormEvent) => {
    ev.preventDefault();
    if (busy || !profile) return;
    const e: Record<string, string> = {};
    const body: Record<string, string> = {};
    const name = f.fullName.trim().replace(/\s+/g, " ");
    const user = f.username.trim().toLowerCase();
    const mail = f.email.trim().toLowerCase();
    const phone = f.phone.trim();

    if (name !== (profile.fullName ?? "")) {
      if (!name) e.fullName = s.noClear; else if (!NAME_RE.test(name)) e.fullName = s.nameBad; else body.fullName = name;
    }
    if (user !== (profile.username ?? "")) {
      if (!user) e.username = s.noClear; else if (!USER_RE.test(user)) e.username = s.userBad; else body.username = user;
    }
    if (!emailLocked && mail !== (profile.email ?? "")) {
      if (!mail) e.email = s.noClear; else if (emailProblem(mail)) e.email = CODE[lang].INVALID_EMAIL!; else body.email = mail;
    }
    if (phone) {
      const p = normalizePhone(phone);
      if (!p) e.phone = s.phoneBad; else if (p !== (profile.phone ?? "")) body.phone = p;
    } else if (profile.phone) e.phone = s.noClear;

    if (!Object.keys(e).length && !Object.keys(body).length) { setMsg({ tone: "ok", text: s.nothing }); return; }
    if (!Object.keys(e).length && (body.email || body.phone)) {
      if (!f.cur) e.cur = s.needPw; else body.currentPassword = f.cur;
    }
    setErr(e);
    if (Object.keys(e).length) { setMsg(null); return; }

    setBusy(true); setMsg(null);
    try {
      const r: any = await patch("/me/profile", body);
      if (r?.reauthRequired) { setReauth(s.reauth); return; }
      cache = { ...profile, ...r }; setProfile(cache);
      setF((o) => ({ ...o, cur: "" }));
      setMsg({ tone: "ok", text: s.saved });
    } catch (x: any) {
      if (x?.code === "PASSWORD_CHECK_UNAVAILABLE") setSetup("key");
      const field = FIELD_OF[x?.code];
      if (field) setErr({ [field]: messageOf(x, lang) }); else setMsg({ tone: "bad", text: messageOf(x, lang) });
    } finally {
      setBusy(false);
    }
  };

  const savePassword = async (ev: FormEvent) => {
    ev.preventDefault();
    if (busy) return;
    const e: Record<string, string> = {};
    if (!pw.cur) e.cur = s.currentPw;
    const bad = passwordProblem(pw.next);
    if (bad) e.next = CODE[lang].WEAK_PASSWORD!;
    else if (pw.next === pw.cur) e.next = CODE[lang].SAME_PASSWORD!;
    if (!e.next && pw.again !== pw.next) e.again = s.mismatch;
    setErr(e);
    if (Object.keys(e).length) { setMsg(null); return; }

    setBusy(true); setMsg(null);
    try {
      const r: any = await postJson("/me/change-password", { currentPassword: pw.cur, newPassword: pw.next });
      setPw({ cur: "", next: "", again: "" });
      if (r?.reauthRequired) setReauth(s.pwDone); else setMsg({ tone: "ok", text: s.saved });
    } catch (x: any) {
      if (x?.code === "PASSWORD_CHECK_UNAVAILABLE") setSetup("key");
      const field = FIELD_OF[x?.code];
      if (field) setErr({ [field]: messageOf(x, lang) }); else setMsg({ tone: "bad", text: messageOf(x, lang) });
    } finally {
      setBusy(false);
    }
  };

  const staffCtx = STAFF_PATH.test(path) || (!!profile && profile.role !== "customer"); // technical hints are for staff only
  const home = HOME[role];
  const close = () => setOpen(false);
  const hint = staffCtx && setup ? (setup === "migration" ? s.setupMigration : s.setupKey) : "";
  const title = view === "menu" || !profile || reauth ? s.account : view === "edit" ? s.profileInfo : s.changePw;

  return (
    <div className="apm" ref={box}>
      <style>{CSS}</style>
      <button ref={trigger} type="button" className="apm-btn" aria-haspopup="dialog" aria-expanded={open} aria-label={s.account} onClick={openMenu}>
        <span className={"apm-av r-" + role}>{initialsOf(profile)}</span>
      </button>

      {open && (
        <>
          <div className="apm-back" onClick={close} aria-hidden="true" />
          <aside className="apm-panel" role="dialog" aria-modal="true" aria-label={s.account}>
            <div className="apm-bar">
              <b>{title}</b>
              <button type="button" className="apm-x" onClick={close} aria-label={s.close}>✕</button>
            </div>
            <div className="apm-body">
              {reauth ? (
                <div>
                  <p className="apm-note ok">{reauth}</p>
                  <button type="button" className="btn small block" onClick={() => logout()}>{s.signInAgain}</button>
                </div>
              ) : !profile ? (
                <div>
                  <p className="muted" style={{ margin: 0 }}>{loadErr ? `${s.loadFail} ${loadErr}` : s.loading}</p>
                  {hint && <p className="apm-setup" role="note">{hint}</p>}
                  {loadErr && <button type="button" className="btn small ghost block" style={{ marginTop: 8 }} onClick={load}>{s.retry}</button>}
                  <div style={{ marginTop: 8 }}><Row label={s.logout} tone="danger" onClick={() => logout()} /></div>
                </div>
              ) : view === "menu" ? (
                <>
                  <div className="apm-head">
                    <span className={"apm-av big r-" + role}>{initialsOf(profile)}</span>
                    <div className="apm-who">
                      <b>{profile.fullName || profile.username || s.account}</b>
                      {profile.username && profile.fullName ? <span className="muted">@{profile.username}</span> : null}
                      <span className={"apm-badge r-" + role}>{ROLE[lang][role] ?? role}</span>
                    </div>
                  </div>
                  <div className="apm-contact">
                    <span>✉ {profile.email ? maskEmail(profile.email) : s.notSet}</span>
                    <span>☎ {profile.phone ? maskPhone(profile.phone) : s.notSet}</span>
                  </div>
                  <div className="apm-lang" role="group" aria-label={s.language}>
                    <span className="muted">{s.language}</span>
                    <span className="apm-seg">
                      <button type="button" className={lang === "en" ? "on" : ""} aria-pressed={lang === "en"} onClick={() => pickLang("en")}>EN</button>
                      <button type="button" className={lang === "am" ? "on" : ""} aria-pressed={lang === "am"} onClick={() => pickLang("am")}>AM</button>
                    </span>
                  </div>

                  {hint && <p className="apm-setup" role="note">{hint}</p>}

                  <div className="apm-sec">{s.secAccount}</div>
                  <Row label={s.profileInfo} hint={s.profileInfoHint} onClick={goEdit} />
                  <Row label={s.changePw} hint={s.pwHint} onClick={goPassword} />

                  {role === "customer" && (
                    <>
                      <div className="apm-sec">{s.secWallet}</div>
                      <Row label={s.deposit} hint={s.depositHint} href="/wallet?tab=deposit" onClick={close} />
                      <Row label={s.withdrawal} hint={s.withdrawalHint} href="/wallet?tab=withdraw" onClick={close} />
                      <Row label={s.pending} hint={s.pendingHint} href="/wallet?tab=withdraw" onClick={close} />
                      <Row label={s.payments} hint={s.paymentsHint} href="/history#payments" onClick={close} />
                      <Row label={s.bets} hint={s.betsHint} href="/history#bets" onClick={close} />
                    </>
                  )}
                  {home && path !== home && (
                    <>
                      <div className="apm-sec">{s.secStaff}</div>
                      <Row label={s.dashboard} hint={ROLE[lang][role]} href={home} onClick={close} />
                    </>
                  )}

                  <div style={{ height: 4 }} />
                  <Row label={s.logout} hint={s.logoutHint} tone="danger" onClick={() => logout()} />
                </>
              ) : view === "edit" ? (
                <form onSubmit={saveProfile} noValidate>
                  <Field id="apm-name" label={s.fullName} error={err.fullName}>
                    <input id="apm-name" className="input" value={f.fullName} onChange={setField("fullName")} maxLength={80} autoComplete="name" />
                  </Field>
                  <Field id="apm-user" label={s.username} error={err.username}>
                    <input id="apm-user" className="input" value={f.username} onChange={setField("username")} maxLength={24} autoCapitalize="none" autoComplete="username" />
                  </Field>
                  <Field id="apm-mail" label={phoneOnly ? s.contactEmail : s.email} error={err.email}>
                    <input id="apm-mail" className="input" type="email" value={f.email} onChange={setField("email")} readOnly={emailLocked} autoCapitalize="none" autoComplete="email" />
                    {emailLocked && <span className="muted apm-hint">{s.fixedEmail}</span>}
                  </Field>
                  <Field id="apm-phone" label={s.phone} error={err.phone}>
                    <input id="apm-phone" className="input" inputMode="tel" value={f.phone} onChange={setField("phone")} autoComplete="tel" />
                    {phoneOnly && <span className="muted apm-hint">{s.phoneLogin}</span>}
                  </Field>
                  <Field id="apm-cur" label={s.currentPw} error={err.cur}>
                    <input id="apm-cur" className="input" type="password" value={f.cur} onChange={setField("cur")} autoComplete="current-password" />
                    <span className="muted apm-hint">{s.needPw}</span>
                  </Field>
                  {hint && <p className="apm-setup" role="note">{hint}</p>}
                  {msg && <p className={"apm-note " + msg.tone} role="status">{msg.text}</p>}
                  <button type="submit" className="btn small block" disabled={busy}>{busy ? s.saving : s.save}</button>
                  <button type="button" className="btn small ghost block" disabled={busy} onClick={() => { setView("menu"); setMsg(null); }}>{s.back}</button>
                </form>
              ) : (
                <form onSubmit={savePassword} noValidate>
                  <Field id="apm-pcur" label={s.currentPw} error={err.cur}>
                    <input id="apm-pcur" className="input" type="password" value={pw.cur} onChange={(e) => { setPw((o) => ({ ...o, cur: e.target.value })); setErr((o) => ({ ...o, cur: "" })); }} autoComplete="current-password" />
                  </Field>
                  <Field id="apm-pnew" label={s.newPw} error={err.next}>
                    <input id="apm-pnew" className="input" type="password" value={pw.next} onChange={(e) => { setPw((o) => ({ ...o, next: e.target.value })); setErr((o) => ({ ...o, next: "" })); }} autoComplete="new-password" />
                  </Field>
                  <Field id="apm-pagain" label={s.confirmPw} error={err.again}>
                    <input id="apm-pagain" className="input" type="password" value={pw.again} onChange={(e) => { setPw((o) => ({ ...o, again: e.target.value })); setErr((o) => ({ ...o, again: "" })); }} autoComplete="new-password" />
                  </Field>
                  {hint && <p className="apm-setup" role="note">{hint}</p>}
                  {msg && <p className={"apm-note " + msg.tone} role="status">{msg.text}</p>}
                  <button type="submit" className="btn small block" disabled={busy}>{busy ? s.saving : s.updatePw}</button>
                  <button type="button" className="btn small ghost block" disabled={busy} onClick={() => { setView("menu"); setMsg(null); }}>{s.back}</button>
                </form>
              )}
            </div>
          </aside>
        </>
      )}
    </div>
  );
}

// Plain CSS only: no images, no fonts, no animation (cheap to parse and paint on slow phones). Uses the site's colour variables.
const CSS = `
.apm{display:inline-block}
.apm-btn{background:none;border:0;padding:0;cursor:pointer;border-radius:50%;line-height:0;min-width:40px;min-height:40px;display:inline-flex;align-items:center;justify-content:center}
.apm-btn:focus-visible{outline:2px solid var(--accent-cyan,#38bdf8);outline-offset:2px}
.apm-av{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:50%;font:700 13px/1 system-ui,sans-serif;letter-spacing:.5px;color:var(--accent-cyan-ink,#041e2e);background:var(--accent-cyan,#38bdf8)}
.apm-av.big{width:48px;height:48px;font-size:17px;flex:none}
.apm-av.r-customer{background:var(--accent-emerald,#2ee59d);color:var(--accent-emerald-ink,#042417)}
.apm-av.r-sub_admin{background:var(--accent-gold,#f5b718);color:var(--accent-gold-ink,#171002)}
.apm-av.r-super_admin{background:var(--accent-violet,#a78bfa);color:var(--accent-violet-ink,#170b2e)}
.apm-back{position:fixed;inset:0;z-index:59;background:rgba(0,0,0,.5)}
.apm-panel{position:fixed;z-index:60;top:0;right:0;bottom:0;width:min(360px,100vw);box-sizing:border-box;background:var(--card,#11192e);color:var(--text,#f1f5f9);border-left:1px solid var(--line,#243356);box-shadow:-6px 0 18px rgba(0,0,0,.35);text-align:left;display:flex;flex-direction:column;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}
.apm-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 8px 8px 14px;border-bottom:1px solid var(--line,#243356);flex:none}
.apm-bar b{font-size:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.apm-x{min-width:44px;min-height:44px;border:0;border-radius:10px;background:transparent;color:inherit;font-size:18px;cursor:pointer}
.apm-body{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:12px;display:flex;flex-direction:column;gap:8px}
.apm-sec{margin:8px 2px 0;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted,#94a3b8)}
.apm-row{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;min-height:52px;box-sizing:border-box;padding:8px 12px;border:1px solid var(--line,#243356);border-radius:12px;background:transparent;color:inherit;font:inherit;text-align:left;text-decoration:none;cursor:pointer}
.apm-row:focus-visible{outline:2px solid var(--accent-cyan,#38bdf8);outline-offset:2px}
.apm-rt{display:flex;flex-direction:column;gap:2px;min-width:0}
.apm-rt b{font-size:14px}
.apm-rt small{font-size:12px;color:var(--muted,#94a3b8);overflow-wrap:anywhere}
.apm-go{flex:none;font-size:18px;color:var(--muted,#94a3b8)}
.apm-row.danger{border-color:var(--accent-coral,#ff6b7a)}
.apm-row.danger b,.apm-row.danger .apm-go{color:var(--accent-coral,#ff6b7a)}
.apm-setup{margin:0;padding:8px 10px;border-radius:10px;font-size:12px;line-height:1.4;border:1px solid var(--accent-gold,#f5b718);background:var(--accent-gold-soft,rgba(245,183,24,.12))}
.apm-head{display:flex;align-items:center;gap:10px}
.apm-who{display:flex;flex-direction:column;gap:3px;min-width:0}
.apm-who b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.apm-badge{align-self:flex-start;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;color:var(--accent-cyan-ink,#041e2e);background:var(--accent-cyan,#38bdf8)}
.apm-badge.r-customer{background:var(--accent-emerald,#2ee59d);color:var(--accent-emerald-ink,#042417)}
.apm-badge.r-sub_admin{background:var(--accent-gold,#f5b718);color:var(--accent-gold-ink,#171002)}
.apm-badge.r-super_admin{background:var(--accent-violet,#a78bfa);color:var(--accent-violet-ink,#170b2e)}
.apm-contact{display:flex;flex-direction:column;gap:2px;font-size:13px;color:var(--muted,#94a3b8);overflow-wrap:anywhere}
.apm-lang{display:flex;align-items:center;justify-content:space-between;gap:8px}
.apm-seg{display:inline-flex;border:1px solid var(--line,#243356);border-radius:10px;overflow:hidden}
.apm-seg button{min-width:48px;min-height:36px;border:0;background:transparent;color:var(--text,#f1f5f9);font:700 13px system-ui,sans-serif;cursor:pointer}
.apm-seg button.on{background:var(--accent-cyan,#38bdf8);color:var(--accent-cyan-ink,#041e2e)}
.apm-f{display:flex;flex-direction:column;gap:2px}
.apm-f .input{margin-bottom:0}
.apm-l{font-size:12px;font-weight:600;color:var(--muted,#94a3b8)}
.apm-hint{font-size:11px}
.apm-fe{font-size:12px;font-weight:600;color:var(--accent-coral,#ff6b7a)}
.apm-note{margin:0;font-size:13px;font-weight:600}
.apm-note.ok{color:var(--accent-emerald,#2ee59d)}
.apm-note.bad{color:var(--accent-coral,#ff6b7a)}
`;
