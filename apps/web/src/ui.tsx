"use client";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import { api, auth, wakingStore } from "./lib/firebase";
import { useSupportBadge } from "./lib/useSupportBadge";
import { codeOf, tr } from "./lib/supportI18n";
import "./components/support/support.css";
import { friendly } from "./lib/authErrors";
import {
  type AccentTone,
  AmountPresets,
  EmptyState,
  FormField,
  LoadingState,
  NavIcon,
  StatusBadge,
  StatusNotice,
  ThemeSwitch,
  toneForStatus,
} from "./components/kit";

export {
  type AccentTone,
  AmountPresets,
  EmptyState,
  FormField,
  LoadingState,
  NavIcon,
  StatusBadge,
  StatusNotice,
  ThemeSwitch,
  toneForStatus,
};

export const post = (p: string, b: object = {}) => api(p, { method: "POST", body: JSON.stringify(b) });
export const put = (p: string, b: object = {}) => api(p, { method: "PUT", body: JSON.stringify(b) });
export const fmt = (n: any) => Number(n ?? 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
export const newKey = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;

export const homeFor = (role: string) =>
  role === "customer" ? "/home" : role === "agent" ? "/agent" : role === "sub_admin" ? "/sub-admin" : "/admin";

export const logout = async () => { await auth.signOut(); location.href = "/"; };

// ---------- language (English / Amharic) ----------
const DICT: Record<"en" | "am", Record<string, string>> = {
  en: {
    home: "Home", sports: "Sports", games: "Games", wallet: "Wallet", history: "History", chat: "Chat", balance: "Balance",
    deposit: "Deposit", withdraw: "Withdraw", play: "Play", logout: "Log out", refresh: "Refresh",
    popular: "Popular games", bet: "Bet", won: "Won", lost: "Lost", push: "Push (1.00x)", void: "Void (Refunded)",
    transactions: "Transactions", login: "Log in", sendcode: "Send code", agent: "Agent",
    recentRounds: "Recent rounds", verifyRound: "Verify fairness", responsible: "Responsible play", terms: "Terms",
    matches: "Matches", myBets: "My bets", placeBet: "Place bet", all: "All",
    customerDash: "Player Home", agentDash: "Agent Desk", subAdminDash: "Sub-Admin Operations", superAdminDash: "Super Admin Control",
    queue: "Queue", players: "Players", paymentMethods: "Payment methods", overview: "Overview",
    agents: "Agents", users: "Users", alerts: "Alerts", coins: "Coins", risk: "Risk",
    reconciliation: "Reconciliation", auditLogs: "Audit logs", search: "Search", cancel: "Cancel",
    save: "Save", approve: "Approve", reject: "Reject", confirm: "Confirm", loading: "Loading...",
    offlineErr: "Connection issue. Tap Refresh to try again.",
    dice: "Dice", coinflip: "Coinflip", wheel: "Wheel", plinko: "Plinko", crash: "Crash", mines: "Mines", limbo: "Limbo", hilo: "Hi-Lo", rps: "Rock Paper Scissors", keno: "Keno", scratch: "Scratch", tank: "Tank", roadcross: "Road Cross", towers: "Towers",
    "multi-hot-5": "Multi Hot 5", "foxy-hot-20": "Foxy Hot 20", customer: "Customer", requestCoins: "Request Coins from Agent",
  },
  am: {
    home: "ቤት", sports: "ስፖርት", games: "ጨዋታዎች", wallet: "ቦርሳ", history: "ታሪክ", chat: "ውይይት", balance: "ቀሪ ሂሳብ",
    deposit: "ገንዘብ አስገባ", withdraw: "ገንዘብ አውጣ", play: "ተጫወት", logout: "ውጣ", refresh: "አድስ",
    popular: "ተወዳጅ ጨዋታዎች", bet: "ውርርድ", won: "አሸንፈዋል", lost: "ተሸንፈዋል", push: "እኩል (1.00x)", void: "ተሰርዟል (ተመልሷል)",
    transactions: "የገንዘብ እንቅስቃሴ", login: "ይግቡ", sendcode: "ኮድ ላክ", agent: "ወኪል",
    recentRounds: "የቅርብ ጊዜ ጨዋታዎች", verifyRound: "ፍትሃዊነት አረጋግጥ", responsible: "በኃላፊነት መጫወት", terms: "ውሎች",
    matches: "ግጥሚያዎች", myBets: "የእኔ ውርርዶች", placeBet: "ውርርድ አስገባ", all: "ሁሉም",
    customerDash: "የተጫዋች መነሻ", agentDash: "የወኪል ዳሽቦርድ", subAdminDash: "የንዑስ አስተዳዳሪ ዳሽቦርድ", superAdminDash: "የዋና አስተዳዳሪ መቆጣጠሪያ",
    queue: "ወረፋ", players: "ተጫዋቾች", paymentMethods: "የክፍያ መንገዶች", overview: "አጠቃላይ እይታ",
    agents: "ወኪሎች", users: "ተጠቃሚዎች", alerts: "ማንቂያዎች", coins: "ሳንቲሞች", risk: "ስጋት ገደብ",
    reconciliation: "ሂሳብ ማመሳከሪያ", auditLogs: "የኦዲት መዝገብ", search: "ፈልግ", cancel: "ሰርዝ",
    save: "አስቀምጥ", approve: "አጽድቅ", reject: "ውድቅ አድርግ", confirm: "አረጋግጥ", loading: "በመጫን ላይ...",
    offlineErr: "የግንኙነት ችግር ተፈጥሯል። አድስ የሚለውን ይጫኑ።",
    dice: "ዳይስ", coinflip: "ሳንቲም", wheel: "መንኮራኩር", plinko: "ፕሊንኮ", crash: "ክራሽ", mines: "ፈንጂ", limbo: "ሊምቦ", hilo: "ሃይ-ሎ", rps: "ድንጋይ ወረቀት መቀስ", keno: "ኬኖ", scratch: "ጭረት", tank: "ታንክ", roadcross: "መንገድ ማቋረጥ", towers: "ማማ",
    "multi-hot-5": "መልቲ ሆት 5", "foxy-hot-20": "ፎክሲ ሆት 20", customer: "ደንበኛ", requestCoins: "ከወኪል ሳንቲም ጠይቅ",
  },
};

let lang: "en" | "am" = "en";
const subs = new Set<() => void>();
const setLangGlobal = (l: "en" | "am") => { lang = l; try { localStorage.setItem("lang", l); } catch {} subs.forEach((f) => f()); };

export function useLang() {
  const l = useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => lang, () => "en" as const);
  useEffect(() => { try { if (localStorage.getItem("lang") === "am" && lang !== "am") setLangGlobal("am"); } catch {} }, []);
  const t = (k: string) => DICT[l][k] ?? DICT.en[k] ?? k.charAt(0).toUpperCase() + k.slice(1);
  return { lang: l, t, toggle: () => setLangGlobal(l === "en" ? "am" : "en") };
}

export function LangSwitch() {
  const { lang, toggle } = useLang();
  return <button className="btn small ghost" type="button" onClick={toggle}>{lang === "en" ? "አማ" : "EN"}</button>;
}

// ---------- login guard ----------
type GuardError = { message: string; code?: string; status?: number; target?: string; path?: string; origin?: string } | null;
let guardError: GuardError = null;
const guardSubs = new Set<() => void>();
const setGuardError = (e: GuardError) => { guardError = e; guardSubs.forEach((f) => f()); };
const guardRetrySubs = new Set<() => void>();

export function useGuard(allowed: string[]) {
  const router = useRouter();
  const [me, setMe] = useState<any>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { const f = () => setAttempt((a) => a + 1); guardRetrySubs.add(f); return () => { guardRetrySubs.delete(f); }; }, []);
  useEffect(() => {
    let alive = true;
    (async () => {
      await auth.authStateReady();
      const u = auth.currentUser;
      if (!u) return router.replace("/");
      try {
        const m = await api("/me");
        if (!alive) return;
        if (!allowed.includes(m.role)) return router.replace(homeFor(m.role));
        setGuardError(null);
        setMe(m);
      } catch (e: any) {
        if (!alive) return;
        if (e?.code === "EMAIL_NOT_VERIFIED") return router.replace("/");
        if (e?.status === 401 && e?.code !== "APP_CHECK_REQUIRED" && e?.code !== "APP_CHECK_FAILED") {
          try { await auth.signOut(); } catch {}
          if (alive) router.replace("/");
          return;
        }
        setGuardError({ message: e?.message || "Request failed", code: e?.code, status: e?.status, target: e?.target, path: e?.path, origin: e?.origin });
      }
    })();
    return () => { alive = false; setGuardError(null); };
  }, [attempt]);
  return me;
}

const GUARD_TEXT = {
  en: { title: "Can't load your account", retry: "Try again", waking: "Waking up the server. This can take up to a minute…" },
  am: { title: "መለያዎን መጫን አልተቻለም", retry: "እንደገና ሞክር", waking: "አገልጋዩን እያነቃን ነው። እስከ አንድ ደቂቃ ሊወስድ ይችላል…" },
};

export function GuardBanner() {
  const e = useSyncExternalStore((cb) => { guardSubs.add(cb); return () => guardSubs.delete(cb); }, () => guardError, () => null);
  const waking = useSyncExternalStore(wakingStore.subscribe, wakingStore.get, () => false);
  const { lang, t } = useLang();
  const g = GUARD_TEXT[lang];
  if (!e) {
    return waking ? (
      <div
        role="status"
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          right: 0,
          zIndex: 999,
          padding: "8px 12px",
          textAlign: "center",
          fontSize: 13,
          fontWeight: 700,
          background: "var(--accent-gold)",
          color: "var(--accent-gold-ink)",
        }}
      >
        {g.waking}
      </div>
    ) : null;
  }
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 1000, background: "var(--bg-canvas)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div className="card" style={{ width: "100%", maxWidth: 420 }}>
        <h2>{g.title}</h2>
        <p className="err" style={{ wordBreak: "break-word" }}>{friendly(e, lang)}</p>
        <button type="button" className="btn block" onClick={() => { setGuardError(null); guardRetrySubs.forEach((f) => f()); }}>{g.retry}</button>
        <button type="button" className="btn block ghost" style={{ marginTop: 8 }} onClick={logout}>{t("logout")}</button>
      </div>
    </div>
  );
}

// ---------- customer layout with bottom navigation ----------
// "Account" item of the bottom navigation: opens the My Account drawer on every customer page. Loaded on demand.
const AccountNavItem = dynamic(() => import("./components/AccountProfileMenu"), { ssr: false, loading: () => <span style={{ flex: 1 }} /> });

const NAV_ITEMS = [
  { href: "/home", icon: "home", key: "home" },
  { href: "/sports", icon: "sports", key: "sports" },
  { href: "/games", icon: "games", key: "games" },
  { href: "/wallet", icon: "wallet", key: "wallet" },
  { href: "/support", icon: "chat", key: "chat" },
] as const;

export function CustomerShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { t, lang } = useLang();
  const unread = useSupportBadge(path === "/support"); // unread support replies: one tiny GET a minute, paused while hidden or offline
  return (
    <>
      <div className="wrap">{children}</div>
      <nav className="nav" aria-label="Primary navigation">
        {NAV_ITEMS.map(({ href, icon, key }) => {
          const active = path === href || (href === "/games" && path?.startsWith("/games"));
          return (
            <Link key={href} href={href} className={active ? "on" : ""} aria-current={active ? "page" : undefined}>
              <span className="ic">
                <NavIcon name={icon} size={18} />
                {key === "chat" && unread > 0 && <i className="nav-dot" aria-label={`${unread} ${tr(codeOf(lang), "unread")}`}>{unread > 9 ? "9+" : unread}</i>}
              </span>
              <span>{key === "chat" ? tr(codeOf(lang), "chat") : t(key)}</span>
            </Link>
          );
        })}
        <AccountNavItem variant="nav" />
      </nav>
    </>
  );
}

export function Badge({ s }: { s: string }) {
  return <StatusBadge status={s} />;
}

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: AccentTone }) {
  return (
    <div className={tone ? `stat tone-${tone}` : "stat"}>
      <span className="muted">{label}</span>
      <b>{value}</b>
    </div>
  );
}

export function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="tablewrap">
      <table>
        <thead><tr>{head.map((h, idx) => <th key={`${h}-${idx}`}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

// Lightweight zero-dependency SVG bar chart for dashboard KPIs
export function MiniBarChart({ bars, height = 96 }: { bars: Array<{ label: string; value: number; color?: string }>; height?: number }) {
  if (!bars.length) return null;
  const max = Math.max(1, ...bars.map((b) => Math.abs(b.value)));
  const w = Math.max(220, bars.length * 52);
  return (
    <svg viewBox={`0 0 ${w} ${height + 24}`} style={{ width: "100%", height: "auto", display: "block" }} role="img" aria-label="Stats chart">
      {bars.map((b, i) => {
        const bw = Math.min(34, (w / bars.length) * 0.62);
        const cx = i * (w / bars.length) + (w / bars.length) / 2;
        const bh = Math.max(4, (Math.abs(b.value) / max) * (height - 14));
        const y = height - bh;
        const fill = b.color ?? (b.value < 0 ? "var(--accent-coral)" : "var(--accent-gold)");
        return (
          <g key={b.label}>
            <rect x={cx - bw / 2} y={y} width={bw} height={bh} rx={5} fill={fill} opacity={0.92} />
            <text x={cx} y={height + 16} textAnchor="middle" fill="var(--text-muted)" fontSize="11">{b.label.slice(0, 8)}</text>
          </g>
        );
      })}
    </svg>
  );
}
