"use client";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
// @ts-ignore  this project has no @types/react-dom; createPortal is used only to mount the drawer on <body>
import { createPortal } from "react-dom";
import Link from "next/link";
import { api } from "../lib/firebase";
import { emailProblem, friendly, passwordProblem } from "../lib/authErrors";
import { normalizePhone } from "../lib/phone";
import { logout, useLang } from "../ui";
import { VipCard, type VipData } from "./VipCard";

// "My Account" drawer. Opened from the avatar in the upper-right header of every dashboard (customer, agent, sub-admin,
// super admin) and from the "Account" item of the customer bottom navigation (variant="nav").
// Built for 2G / EDGE and 320 px phones: one component, inline CSS, inline SVG, no images, no extra libraries.
//   GET   /me/profile          read the own profile (once per page load, cached)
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
  emailVerified?: boolean;
  phone: string | null;
  phoneVerified?: boolean;
  preferredLanguage: string;
  loginMethod: "email" | "phone";
  emailEditable: boolean;
  promptCode?: string | null; // AK + 7 digits, every role (read-only; assigned by the server)
  vip?: VipData | null; // customers only; GET only (a PATCH response has no vip, so the spread merges keep the old one)
};
type Msg = { tone: "ok" | "bad"; text: string } | null;
type View = "home" | "info" | "edit" | "password";
type Hint = "migration" | "api" | "pwkey" | null;

const patch = (path: string, body: object) => api(path, { method: "PATCH", body: JSON.stringify(body) });
const postJson = (path: string, body: object) => api(path, { method: "POST", body: JSON.stringify(body) });

let cache: Profile | null = null; // survives opening / closing the drawer and tab switches inside the dashboard

const ROLE: Record<Lang, Record<string, string>> = {
  en: { customer: "Customer", agent: "Agent", sub_admin: "Sub-Admin", super_admin: "Super Admin" },
  am: { customer: "ደንበኛ", agent: "ወኪል", sub_admin: "ንዑስ አስተዳዳሪ", super_admin: "ዋና አስተዳዳሪ" },
};

const T: Record<Lang, Record<string, string>> = {
  en: {
    myAccount: "My Account", account: "Account", close: "Close", back: "Back", loading: "Loading...", retry: "Try again",
    loadFail: "Could not load your profile.", language: "Language", notSet: "Not set",
    profileInfo: "Profile info", changePw: "Change password", logout: "Log out", edit: "Edit", cancel: "Cancel",
    walletGroup: "Wallet & history", accountGroup: "Account", statusGroup: "Account status",
    akTitle: "My AK invite code", akHint: "Share this code with people you invite. New members need an existing code to sign up.",
    akGenerate: "Generate Code", akGenerating: "Generating…", akCopy: "Copy", akCopied: "Copied", akFail: "Could not get your code. Try again.",
    deposit: "Deposit", withdrawal: "Withdrawal", pendingWd: "Pending withdrawals", allHistory: "History", payHistory: "Payments history", betHistory: "Betting history",
    pendingN: "pending", role: "Role", status: "Status", active: "Active", signIn: "Sign-in", byEmail: "Email", byPhone: "Phone number",
    emailLbl: "Email", phoneLbl: "Phone", verified: "Verified", unverified: "Not verified", fixed: "Fixed by the server",
    fullName: "Full name", username: "Username", contactEmail: "Contact email",
    save: "Save changes", saving: "Saving...", saved: "Saved.", nothing: "Nothing to save.",
    currentPw: "Current password", newPw: "New password", confirmPw: "Repeat new password", updatePw: "Update password",
    needPw: "Enter your current password to change your email or phone.", mismatch: "The new passwords do not match.",
    nameBad: "Name: 2-80 letters (spaces, . ' - allowed).", userBad: "Username: 3-24 characters, a-z, 0-9, _ or .",
    phoneBad: "Enter a valid Ethiopian mobile number.", noClear: "This field cannot be emptied.",
    fixedEmail: "This email is fixed.", phoneLogin: "You sign in with your phone number. Changing it changes your sign-in.",
    reauth: "Your sign-in details changed. You will be signed out now. Sign in again to continue.",
    pwDone: "Password changed. You will be signed out now. Sign in again with the new password.", signInAgain: "Sign in again",
    hintMigration: "The profile service is not ready. Ask the administrator to apply database migration 023 and redeploy the API.",
    hintApi: "The profile endpoints are not on the API yet. Deploy the latest API version.",
    hintPw: "Password checks are not set up on the server (FIREBASE_WEB_API_KEY is missing). Email, phone and password changes are unavailable until it is set.",
    hintFriendly: "This feature is not available right now. Please try again later.",
  },
  am: {
    myAccount: "የእኔ መለያ", account: "መለያ", close: "ዝጋ", back: "ተመለስ", loading: "በመጫን ላይ...", retry: "እንደገና ሞክር",
    loadFail: "መገለጫዎን መጫን አልተቻለም።", language: "ቋንቋ", notSet: "አልተሞላም",
    profileInfo: "የመገለጫ መረጃ", changePw: "የይለፍ ቃል ቀይር", logout: "ውጣ", edit: "አርትዕ", cancel: "ተው",
    walletGroup: "ቦርሳ እና ታሪክ", accountGroup: "መለያ", statusGroup: "የመለያ ሁኔታ",
    akTitle: "የእኔ AK መጋበዣ ኮድ", akHint: "ይህን ኮድ ለሚጋብዙዋቸው ሰዎች ያጋሩ። አዲስ አባላት ለመመዝገብ ነባር ኮድ ያስፈልጋቸዋል።",
    akGenerate: "ኮድ ፍጠር", akGenerating: "እየፈጠረ ነው…", akCopy: "ቅዳ", akCopied: "ተቀድቷል", akFail: "ኮዱን ማግኘት አልተቻለም። እንደገና ይሞክሩ።",
    deposit: "ገንዘብ አስገባ", withdrawal: "ገንዘብ አውጣ", pendingWd: "በመጠባበቅ ላይ ያሉ ማውጣቶች", allHistory: "ታሪክ", payHistory: "የክፍያ ታሪክ", betHistory: "የውርርድ ታሪክ",
    pendingN: "በመጠባበቅ ላይ", role: "ሚና", status: "ሁኔታ", active: "ንቁ", signIn: "መግቢያ", byEmail: "ኢሜይል", byPhone: "ስልክ ቁጥር",
    emailLbl: "ኢሜይል", phoneLbl: "ስልክ", verified: "የተረጋገጠ", unverified: "አልተረጋገጠም", fixed: "በአገልጋዩ የተወሰነ",
    fullName: "ሙሉ ስም", username: "የተጠቃሚ ስም", contactEmail: "የመገናኛ ኢሜይል",
    save: "ለውጦችን አስቀምጥ", saving: "በማስቀመጥ ላይ...", saved: "ተቀምጧል።", nothing: "የሚቀመጥ ለውጥ የለም።",
    currentPw: "የአሁኑ የይለፍ ቃል", newPw: "አዲስ የይለፍ ቃል", confirmPw: "አዲሱን የይለፍ ቃል ድገም", updatePw: "የይለፍ ቃል አዘምን",
    needPw: "ኢሜይል ወይም ስልክ ለመቀየር የአሁኑን የይለፍ ቃል ያስገቡ።", mismatch: "አዲሶቹ የይለፍ ቃሎች አይመሳሰሉም።",
    nameBad: "ስም፡ ከ2 እስከ 80 ፊደላት (ክፍት ቦታ፣ . ' - ይፈቀዳል)።", userBad: "የተጠቃሚ ስም፡ 3-24 ቁምፊ፣ a-z፣ 0-9፣ _ ወይም .",
    phoneBad: "ትክክለኛ የኢትዮጵያ ሞባይል ቁጥር ያስገቡ።", noClear: "ይህ መስክ ባዶ ሊሆን አይችልም።",
    fixedEmail: "ይህ ኢሜይል ቋሚ ነው።", phoneLogin: "በስልክ ቁጥርዎ ነው የሚገቡት። መቀየር የመግቢያዎን ይቀይራል።",
    reauth: "የመግቢያ መረጃዎ ተቀይሯል። አሁን ይወጣሉ። ለመቀጠል እንደገና ይግቡ።",
    pwDone: "የይለፍ ቃል ተቀይሯል። አሁን ይወጣሉ። በአዲሱ የይለፍ ቃል እንደገና ይግቡ።", signInAgain: "እንደገና ግባ",
    hintMigration: "የመገለጫ አገልግሎቱ ዝግጁ አይደለም። አስተዳዳሪው የዳታቤዝ ማሻሻያ 023 እንዲተገብር እና API እንደገና እንዲያሰማራ ይጠይቁ።",
    hintApi: "የመገለጫ አገልግሎቶች በAPI ላይ ገና የሉም። የቅርብ ጊዜውን የAPI ስሪት ያሰማሩ።",
    hintPw: "የይለፍ ቃል ማረጋገጫ በአገልጋዩ ላይ አልተዘጋጀም (FIREBASE_WEB_API_KEY የለም)። እስኪዘጋጅ ድረስ ኢሜይል፣ ስልክ እና የይለፍ ቃል መቀየር አይቻልም።",
    hintFriendly: "ይህ አገልግሎት አሁን አይገኝም። እባክዎ ቆይተው እንደገና ይሞክሩ።",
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

// ---- masking: the drawer header shows only part of the email / phone; the full value is inside Profile info ----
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

const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M}\p{N} .'\-]{1,79}$/u;
const USER_RE = /^[a-z0-9][a-z0-9_.]{2,23}$/;

// ---- tiny inline icons (24x24 stroke paths) ----
const ICON: Record<string, string> = {
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  key: "M15 8a4 4 0 1 1-1.5 3.1L4 20.5V17h3v-3h3l1.6-1.6A4 4 0 0 1 15 8z",
  out: "M9 4H5v16h4M16 8l4 4-4 4M20 12H9",
  down: "M12 4v12M6 12l6 6 6-6M5 21h14",
  up: "M12 20V8M6 12l6-6 6 6M5 3h14",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  receipt: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  dice: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 8h.01M16 8h.01M12 12h.01M8 16h.01M16 16h.01",
};
function Ico({ n }: { n: string }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICON[n]} /></svg>;
}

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

function Row({ icon, label, badge, danger, onClick, href }: {
  icon: string; label: string; badge?: string; danger?: boolean; onClick?: () => void; href?: string;
}) {
  const body = (
    <>
      <span className="apm-ri"><Ico n={icon} /></span>
      <span className="apm-rt">{label}</span>
      {badge ? <span className="apm-cnt">{badge}</span> : null}
      <span className="apm-ch" aria-hidden="true">→</span>
    </>
  );
  const cls = "apm-row" + (danger ? " danger" : "");
  return href
    ? <Link className={cls} href={href} onClick={onClick}>{body}</Link>
    : <button type="button" className={cls} onClick={onClick}>{body}</button>;
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "ok" | "warn" }) {
  return <div className="apm-stat"><span>{label}</span><b className={tone ?? ""}>{value}</b></div>;
}

export default function AccountProfileMenu({ variant = "avatar" }: { variant?: "avatar" | "nav" }) {
  const { lang, toggle } = useLang();
  const s = T[lang];
  const drawer = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("home");
  const [profile, setProfile] = useState<Profile | null>(cache);
  const [loadErr, setLoadErr] = useState("");
  const [hint, setHint] = useState<Hint>(null);
  const [pendingWd, setPendingWd] = useState<number | null>(null);
  const [f, setF] = useState({ fullName: "", username: "", email: "", phone: "", cur: "" });
  const [pw, setPw] = useState({ cur: "", next: "", again: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [reauth, setReauth] = useState<string | null>(null);
  const [codeBusy, setCodeBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [codeErr, setCodeErr] = useState(false);

  const load = () => {
    setLoadErr("");
    api("/me/profile")
      .then((p: Profile) => { cache = p; setProfile(p); setHint(null); })
      .catch((e: any) => {
        setLoadErr(messageOf(e, lang));
        if (e?.status === 404) setHint("api");
        else if (typeof e?.status === "number" && e.status >= 500 && e.status !== 503 && !e?.code) setHint("migration");
      });
  };
  useEffect(() => { if (!cache) load(); }, []);

  // First visit on this device (no saved language): follow the language saved on the account.
  useEffect(() => {
    if (!profile) return;
    let saved: string | null = null;
    try { saved = localStorage.getItem("lang"); } catch {}
    if (saved === null && profile.preferredLanguage === "am" && lang === "en") toggle();
  }, [profile?.preferredLanguage]);

  // Customers: how many withdrawals are still pending (one small request, only when the drawer is opened).
  useEffect(() => {
    if (!open || profile?.role !== "customer" || pendingWd !== null) return;
    api("/pay/withdrawals")
      .then((rows: any) => setPendingWd(Array.isArray(rows) ? rows.filter((r) => r?.status === "pending").length : 0))
      .catch(() => {});
  }, [open, profile?.role]);

  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", esc);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    drawer.current?.focus();
    return () => { document.removeEventListener("keydown", esc); document.body.style.overflow = prev; };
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
  const isCustomer = role === "customer";

  const openDrawer = () => { setOpen(true); setView("home"); setMsg(null); setErr({}); };
  const closeDrawer = () => setOpen(false);
  const goHome = () => { setView("home"); setMsg(null); setErr({}); };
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

  const onApiError = (x: any) => {
    if (x?.code === "PASSWORD_CHECK_UNAVAILABLE") setHint("pwkey");
    const field = FIELD_OF[x?.code];
    if (field) setErr({ [field]: messageOf(x, lang) }); else setMsg({ tone: "bad", text: messageOf(x, lang) });
  };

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
      setView("info"); setMsg({ tone: "ok", text: s.saved });
    } catch (x: any) {
      onApiError(x);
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
      onApiError(x);
    } finally {
      setBusy(false);
    }
  };

  // AK invite code: the server assigns it (idempotent); the button only asks for it, the Copy button only copies it.
  const generateCode = async () => {
    setCodeBusy(true); setCodeErr(false);
    try {
      const r: any = await postJson("/me/prompt-code", {});
      if (!r?.promptCode) throw new Error("no code");
      setProfile((p) => { const n = p ? { ...p, promptCode: r.promptCode as string } : p; cache = n; return n; });
    } catch { setCodeErr(true); }
    setCodeBusy(false);
  };
  const copyCode = async (code: string) => {
    let ok = false;
    try { await navigator.clipboard.writeText(code); ok = true; } catch {}
    if (!ok) {                                   // older / non-secure browsers: select + execCommand
      try {
        const ta = document.createElement("textarea");
        ta.value = code; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
        document.body.appendChild(ta); ta.select(); ok = document.execCommand("copy"); document.body.removeChild(ta);
      } catch {}
    }
    if (ok) { setCopied(true); setTimeout(() => setCopied(false), 2000); }
  };

  const title = view === "info" || view === "edit" ? s.profileInfo : view === "password" ? s.changePw : s.myAccount;
  // Technical setup hints (migration / env var names) are for staff. Customers only see a plain, friendly message.
  const staffView = (!!role && role !== "customer") || (typeof location !== "undefined" && /^\/(agent|sub-admin|super-admin|admin)(\/|$)/.test(location.pathname));
  const hintText = !hint ? "" : !staffView ? s.hintFriendly : hint === "migration" ? s.hintMigration : hint === "api" ? s.hintApi : s.hintPw;
  const who = profile ? (profile.fullName || (profile.username ? `@${profile.username}` : profile.email ? maskEmail(profile.email) : maskPhone(profile.phone)) || s.account) : s.account;

  const panel = open ? (
    <div className="apm-ov" onMouseDown={(e) => { if (e.target === e.currentTarget) closeDrawer(); }}>
      <aside className="apm-dr" role="dialog" aria-modal="true" aria-label={s.myAccount} tabIndex={-1} ref={drawer}>
        <header className="apm-bar">
          {view !== "home" && !reauth ? (
            <button type="button" className="apm-ib" onClick={view === "edit" ? () => { setView("info"); setMsg(null); setErr({}); } : goHome} aria-label={s.back}>←</button>
          ) : <span className="apm-ib ph" />}
          <h2>{title}</h2>
          <button type="button" className="apm-ib" onClick={closeDrawer} aria-label={s.close}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>

        <div className="apm-body">
          {reauth ? (
            <div>
              <p className="apm-note ok">{reauth}</p>
              <button type="button" className="btn small block" onClick={() => logout()}>{s.signInAgain}</button>
            </div>
          ) : !profile ? (
            <div>
              {hintText && <p className="apm-hintcard">{hintText}</p>}
              <p className="muted" style={{ margin: "0 0 8px" }}>{loadErr ? `${s.loadFail} ${loadErr}` : s.loading}</p>
              {loadErr && <button type="button" className="btn small ghost block" onClick={load}>{s.retry}</button>}
              <div className="apm-rows"><Row icon="out" label={s.logout} danger onClick={() => logout()} /></div>
            </div>
          ) : view === "home" ? (
            <>
              <section className="apm-sum">
                <span className={"apm-av big r-" + role}>{initialsOf(profile)}</span>
                <div className="apm-who">
                  <b>{who}</b>
                  <span className={"apm-badge r-" + role}>{ROLE[lang][role] ?? role}</span>
                </div>
                <div className="apm-contact">
                  <span>✉ {profile.email ? maskEmail(profile.email) : s.notSet}</span>
                  <span>☎ {profile.phone ? maskPhone(profile.phone) : s.notSet}</span>
                </div>
                <div className="apm-code" aria-label={s.akTitle}>
                  <span className="apm-codel">{s.akTitle}</span>
                  {profile.promptCode ? (
                    <div className="apm-coder">
                      <code className="apm-codev" aria-live="polite">{profile.promptCode}</code>
                      <button type="button" className="apm-codeb" onClick={() => copyCode(profile.promptCode as string)}>
                        {copied ? "✓ " + s.akCopied : s.akCopy}
                      </button>
                    </div>
                  ) : (
                    <button type="button" className="apm-codeb gen" disabled={codeBusy} onClick={generateCode}>
                      {codeBusy ? s.akGenerating : s.akGenerate}
                    </button>
                  )}
                  <span className="apm-codeh">{codeErr ? s.akFail : s.akHint}</span>
                </div>
                <div className="apm-lang" role="group" aria-label={s.language}>
                  <span className="muted">{s.language}</span>
                  <span className="apm-seg">
                    <button type="button" className={lang === "en" ? "on" : ""} aria-pressed={lang === "en"} onClick={() => pickLang("en")}>EN</button>
                    <button type="button" className={lang === "am" ? "on" : ""} aria-pressed={lang === "am"} onClick={() => pickLang("am")}>AM</button>
                  </span>
                </div>
              </section>

              {isCustomer && profile.vip ? <VipCard vip={profile.vip} /> : null}

              {hintText && <p className="apm-hintcard" role="status">{hintText}</p>}

              <h3 className="apm-g">{s.accountGroup}</h3>
              <div className="apm-rows">
                <Row icon="user" label={s.profileInfo} onClick={() => { setMsg(null); setView("info"); }} />
                <Row icon="key" label={s.changePw} onClick={goPassword} />
              </div>

              {isCustomer ? (
                <>
                  <h3 className="apm-g">{s.walletGroup}</h3>
                  <div className="apm-rows">
                    <Row icon="down" label={s.deposit} href="/wallet?tab=deposit" onClick={closeDrawer} />
                    <Row icon="up" label={s.withdrawal} href="/wallet?tab=withdraw" onClick={closeDrawer} />
                    <Row icon="clock" label={s.pendingWd} href="/wallet?tab=withdraw" onClick={closeDrawer}
                      badge={pendingWd ? `${pendingWd} ${s.pendingN}` : undefined} />
                    <Row icon="clock" label={s.allHistory} href="/history" onClick={closeDrawer} />
                    <Row icon="receipt" label={s.payHistory} href="/history#payments" onClick={closeDrawer} />
                    <Row icon="dice" label={s.betHistory} href="/history#bets" onClick={closeDrawer} />
                  </div>
                </>
              ) : (
                <>
                  <h3 className="apm-g">{s.statusGroup}</h3>
                  <div className="apm-stats">
                    <Stat label={s.role} value={ROLE[lang][role] ?? role} />
                    <Stat label={s.status} value={s.active} tone="ok" />
                    <Stat label={s.signIn} value={phoneOnly ? s.byPhone : s.byEmail} />
                    {!phoneOnly && (
                      <Stat label={s.emailLbl} value={emailLocked ? s.fixed : profile.emailVerified ? s.verified : s.unverified}
                        tone={emailLocked || profile.emailVerified ? "ok" : "warn"} />
                    )}
                    {profile.phone && <Stat label={s.phoneLbl} value={profile.phoneVerified ? s.verified : s.unverified} tone={profile.phoneVerified ? "ok" : "warn"} />}
                  </div>
                </>
              )}

              <div className="apm-rows" style={{ marginTop: 12 }}>
                <Row icon="out" label={s.logout} danger onClick={() => logout()} />
              </div>
            </>
          ) : view === "info" ? (
            <>
              {hintText && <p className="apm-hintcard" role="status">{hintText}</p>}
              <div className="apm-stats">
                <Stat label={s.fullName} value={profile.fullName || s.notSet} />
                <Stat label={s.username} value={profile.username ? `@${profile.username}` : s.notSet} />
                <Stat label={phoneOnly ? s.contactEmail : s.emailLbl} value={profile.email || s.notSet} />
                <Stat label={s.phoneLbl} value={profile.phone || s.notSet} />
                <Stat label={s.role} value={ROLE[lang][role] ?? role} />
              </div>
              {msg && <p className={"apm-note " + msg.tone} role="status">{msg.text}</p>}
              <button type="button" className="btn small block" onClick={goEdit}>{s.edit}</button>
            </>
          ) : view === "edit" ? (
            <form onSubmit={saveProfile} noValidate>
              {hintText && <p className="apm-hintcard" role="status">{hintText}</p>}
              <Field id="apm-name" label={s.fullName} error={err.fullName}>
                <input id="apm-name" className="input" value={f.fullName} onChange={setField("fullName")} maxLength={80} autoComplete="name" />
              </Field>
              <Field id="apm-user" label={s.username} error={err.username}>
                <input id="apm-user" className="input" value={f.username} onChange={setField("username")} maxLength={24} autoCapitalize="none" autoComplete="username" />
              </Field>
              <Field id="apm-mail" label={phoneOnly ? s.contactEmail : s.emailLbl} error={err.email}>
                <input id="apm-mail" className="input" type="email" value={f.email} onChange={setField("email")} readOnly={emailLocked} autoCapitalize="none" autoComplete="email" />
                {emailLocked && <span className="muted apm-sub">{s.fixedEmail}</span>}
              </Field>
              <Field id="apm-phone" label={s.phoneLbl} error={err.phone}>
                <input id="apm-phone" className="input" inputMode="tel" value={f.phone} onChange={setField("phone")} autoComplete="tel" />
                {phoneOnly && <span className="muted apm-sub">{s.phoneLogin}</span>}
              </Field>
              <Field id="apm-cur" label={s.currentPw} error={err.cur}>
                <input id="apm-cur" className="input" type="password" value={f.cur} onChange={setField("cur")} autoComplete="current-password" />
                <span className="muted apm-sub">{s.needPw}</span>
              </Field>
              {msg && <p className={"apm-note " + msg.tone} role="status">{msg.text}</p>}
              <button type="submit" className="btn small block" disabled={busy}>{busy ? s.saving : s.save}</button>
              <button type="button" className="btn small ghost block" disabled={busy} onClick={() => { setView("info"); setMsg(null); setErr({}); }}>{s.cancel}</button>
            </form>
          ) : (
            <form onSubmit={savePassword} noValidate>
              {hintText && <p className="apm-hintcard" role="status">{hintText}</p>}
              <Field id="apm-pcur" label={s.currentPw} error={err.cur}>
                <input id="apm-pcur" className="input" type="password" value={pw.cur} onChange={(e) => { setPw((o) => ({ ...o, cur: e.target.value })); setErr((o) => ({ ...o, cur: "" })); }} autoComplete="current-password" />
              </Field>
              <Field id="apm-pnew" label={s.newPw} error={err.next}>
                <input id="apm-pnew" className="input" type="password" value={pw.next} onChange={(e) => { setPw((o) => ({ ...o, next: e.target.value })); setErr((o) => ({ ...o, next: "" })); }} autoComplete="new-password" />
              </Field>
              <Field id="apm-pagain" label={s.confirmPw} error={err.again}>
                <input id="apm-pagain" className="input" type="password" value={pw.again} onChange={(e) => { setPw((o) => ({ ...o, again: e.target.value })); setErr((o) => ({ ...o, again: "" })); }} autoComplete="new-password" />
              </Field>
              {msg && <p className={"apm-note " + msg.tone} role="status">{msg.text}</p>}
              <button type="submit" className="btn small block" disabled={busy}>{busy ? s.saving : s.updatePw}</button>
              <button type="button" className="btn small ghost block" disabled={busy} onClick={goHome}>{s.cancel}</button>
            </form>
          )}
        </div>
      </aside>
    </div>
  ) : null;

  return (
    <>
      <style>{CSS}</style>
      {variant === "nav" ? (
        <div className="apm-navwrap">
          <button type="button" className="apm-navbtn" aria-haspopup="dialog" aria-expanded={open} onClick={openDrawer}>
            <span className={"apm-av mini r-" + role}>{initialsOf(profile)}</span>
            <span>{s.account}</span>
          </button>
        </div>
      ) : (
        <div className="apm">
          <button type="button" className="apm-btn" aria-haspopup="dialog" aria-expanded={open} aria-label={s.myAccount} onClick={openDrawer}>
            <span className={"apm-av r-" + role}>{initialsOf(profile)}</span>
          </button>
        </div>
      )}
      {/* Portal: the bottom navigation has a blurred backdrop, which would trap a fixed drawer inside it. */}
      {panel && typeof document !== "undefined" ? createPortal(panel, document.body) : null}
    </>
  );
}

// Plain CSS only: no images, no fonts, no animation (cheap to parse and paint on slow phones). Uses the site's colour variables.
const CSS = `
.apm{display:inline-block}
.apm-btn{background:none;border:0;padding:0;cursor:pointer;border-radius:50%;line-height:0;min-width:40px;min-height:40px;display:inline-flex;align-items:center;justify-content:center}
.apm-btn:focus-visible,.apm-navbtn:focus-visible,.apm-row:focus-visible,.apm-ib:focus-visible{outline:2px solid var(--accent-cyan,#38bdf8);outline-offset:2px}
.apm-navwrap{flex:1;display:flex;min-width:0}
.apm-navbtn{flex:1;min-height:56px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;padding:6px 4px;background:none;border:0;color:var(--text-muted,#94a3b8);font:600 11px system-ui,sans-serif;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.apm-av{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:50%;font:700 13px/1 system-ui,sans-serif;letter-spacing:.5px;color:var(--accent-cyan-ink,#041e2e);background:var(--accent-cyan,#38bdf8);flex:none}
.apm-av.big{width:56px;height:56px;font-size:19px}
.apm-av.mini{width:22px;height:22px;font-size:10px}
.apm-av.r-customer{background:var(--accent-emerald,#2ee59d);color:var(--accent-emerald-ink,#042417)}
.apm-av.r-sub_admin{background:var(--accent-gold,#f5b718);color:var(--accent-gold-ink,#171002)}
.apm-av.r-super_admin{background:var(--accent-violet,#a78bfa);color:var(--accent-violet-ink,#170b2e)}
.apm-ov{position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.55);display:flex;justify-content:flex-end}
.apm-dr{width:min(100vw,380px);height:100%;max-height:100dvh;box-sizing:border-box;display:flex;flex-direction:column;background:var(--bg-canvas,#090e1c);color:var(--text,#f1f5f9);border-left:1px solid var(--line,#243356);outline:0}
.apm-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;padding-top:max(10px,env(safe-area-inset-top));border-bottom:1px solid var(--line,#243356);flex:none}
.apm-bar h2{margin:0;font-size:17px;color:var(--text,#f1f5f9);flex:1;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.apm-ib{min-width:40px;min-height:40px;border:0;border-radius:10px;background:var(--bg-elevated,#182340);color:var(--text,#f1f5f9);font-size:18px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;flex:none}
.apm-ib.ph{background:none;cursor:default}
.apm-body{flex:1;overflow-y:auto;padding:12px;padding-bottom:max(16px,env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:8px;-webkit-overflow-scrolling:touch}
.apm-sum{display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;background:var(--card,#11192e);border:1px solid var(--line,#243356);border-radius:14px;padding:14px 12px}
.apm-who{display:flex;flex-direction:column;align-items:center;gap:4px;min-width:0;max-width:100%}
.apm-who b{font-size:17px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.apm-badge{font-size:11px;font-weight:700;padding:3px 10px;border-radius:999px;color:var(--accent-cyan-ink,#041e2e);background:var(--accent-cyan,#38bdf8)}
.apm-badge.r-customer{background:var(--accent-emerald,#2ee59d);color:var(--accent-emerald-ink,#042417)}
.apm-badge.r-sub_admin{background:var(--accent-gold,#f5b718);color:var(--accent-gold-ink,#171002)}
.apm-badge.r-super_admin{background:var(--accent-violet,#a78bfa);color:var(--accent-violet-ink,#170b2e)}
.apm-contact{display:flex;flex-direction:column;gap:2px;font-size:13px;color:var(--muted,#94a3b8);overflow-wrap:anywhere}
.apm-lang{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;margin-top:2px}
.apm-seg{display:inline-flex;border:1px solid var(--line,#243356);border-radius:10px;overflow:hidden}
.apm-seg button{min-width:52px;min-height:38px;border:0;background:transparent;color:var(--text,#f1f5f9);font:700 13px system-ui,sans-serif;cursor:pointer}
.apm-seg button.on{background:var(--accent-cyan,#38bdf8);color:var(--accent-cyan-ink,#041e2e)}
.apm-g{margin:10px 2px 0;font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:var(--muted,#94a3b8)}
.apm-rows{display:flex;flex-direction:column;gap:6px}
.apm-row{display:flex;align-items:center;gap:12px;width:100%;box-sizing:border-box;min-height:52px;padding:8px 12px;border-radius:12px;border:1px solid var(--line,#243356);background:var(--card,#11192e);color:var(--text,#f1f5f9);font:600 15px system-ui,sans-serif;text-align:left;text-decoration:none;cursor:pointer}
.apm-row:active{background:var(--bg-elevated,#182340)}
.apm-row.danger{color:var(--accent-coral,#ff6b7a)}
.apm-ri{display:inline-flex;color:var(--accent-cyan,#38bdf8);flex:none}
.apm-row.danger .apm-ri{color:var(--accent-coral,#ff6b7a)}
.apm-rt{flex:1;min-width:0;overflow-wrap:anywhere}
.apm-cnt{font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:var(--accent-gold-soft,rgba(245,183,24,.15));color:var(--accent-gold,#f5b718);white-space:nowrap}
.apm-ch{color:var(--muted,#94a3b8);font-size:18px;flex:none}
.apm-stats{display:flex;flex-direction:column;border:1px solid var(--line,#243356);border-radius:12px;background:var(--card,#11192e);overflow:hidden}
.apm-stat{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 12px;border-bottom:1px solid var(--line,#243356);font-size:14px}
.apm-stat:last-child{border-bottom:0}
.apm-stat span{color:var(--muted,#94a3b8);flex:none}
.apm-stat b{text-align:right;overflow-wrap:anywhere;min-width:0}
.apm-stat b.ok{color:var(--accent-emerald,#2ee59d)}
.apm-stat b.warn{color:var(--accent-gold,#f5b718)}
.apm-f{display:flex;flex-direction:column;gap:2px;margin-bottom:6px}
.apm-f .input{margin-bottom:0}
.apm-l{font-size:12px;font-weight:600;color:var(--muted,#94a3b8)}
.apm-sub{font-size:11px}
.apm-fe{font-size:12px;font-weight:600;color:var(--accent-coral,#ff6b7a)}
.apm-note{margin:0;font-size:13px;font-weight:600}
.apm-note.ok{color:var(--accent-emerald,#2ee59d)}
.apm-note.bad{color:var(--accent-coral,#ff6b7a)}
.apm-code{display:flex;flex-direction:column;gap:6px;margin-top:8px;padding:10px 12px;border-radius:12px;border:1px dashed var(--accent-gold,#f5b718);text-align:left}
.apm-codel{font-size:12px;font-weight:600;color:var(--muted,#94a3b8)}
.apm-coder{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.apm-codev{font:700 20px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:1.5px;overflow-wrap:anywhere;user-select:all}
.apm-codeb{min-height:36px;padding:6px 14px;border-radius:10px;border:1px solid var(--accent-gold,#f5b718);background:transparent;color:inherit;font-weight:600;cursor:pointer}
.apm-codeb.gen{background:var(--accent-gold,#f5b718);color:#111}
.apm-codeb:disabled{opacity:.6;cursor:default}
.apm-codeh{font-size:12px;color:var(--muted,#94a3b8)}
.apm-hintcard{margin:0;padding:10px 12px;border-radius:12px;border:1px solid var(--accent-gold,#f5b718);background:var(--accent-gold-soft,rgba(245,183,24,.15));font-size:13px;line-height:1.4}
.apm-body form{display:flex;flex-direction:column;gap:8px}
`;
