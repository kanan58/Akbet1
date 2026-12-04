"use client";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { api, auth, wakingStore } from "./lib/firebase";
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
    home: "Home", sports: "Sports", games: "Games", wallet: "Wallet", history: "History", balance: "Balance",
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
    dice: "Dice", coinflip: "Coinflip", wheel: "Wheel", plinko: "Plinko", crash: "Crash", mines: "Mines",
    "multi-hot-5": "Multi Hot 5", customer: "Customer", requestCoins: "Request Coins from Agent",
  },
  am: {
    home: "\u1264\u1275", sports: "\u1235\u1356\u122d\u1275", games: "\u1328\u12cb\u1273\u12ce\u127d", wallet: "\u1266\u122d\u1233", history: "\u1273\u122a\u12ad", balance: "\u1240\u122a \u1202\u1233\u1265",
    deposit: "\u1308\u1295\u12d8\u1265 \u12a0\u1235\u1308\u1263", withdraw: "\u1308\u1295\u12d8\u1265 \u12a0\u12cd\u1323", play: "\u1270\u132b\u12c8\u1275", logout: "\u12cd\u1323", refresh: "\u12a0\u12f5\u1235",
    popular: "\u1270\u12c8\u12f3\u1305 \u1328\u12cb\u1273\u12ce\u127d", bet: "\u12cd\u122d\u122d\u12f5", won: "\u12a0\u1238\u1295\u1348\u12cb\u120d", lost: "\u1270\u1238\u1295\u1348\u12cb\u120d", push: "\u12a5\u12a9\u120d (1.00x)", void: "\u1270\u1230\u122d\u12df\u120d (\u1270\u1218\u120d\u1237\u120d)",
    transactions: "\u12e8\u1308\u1295\u12d8\u1265 \u12a5\u1295\u1245\u1235\u1243\u1234", login: "\u12ed\u130d\u1261", sendcode: "\u12ae\u12f5 \u120b\u12ad", agent: "\u12c8\u12aa\u120d",
    recentRounds: "\u12e8\u1245\u122d\u1265 \u130a\u12dc \u1328\u12cb\u1273\u12ce\u127d", verifyRound: "\u134d\u1275\u1203\u12ca\u1290\u1275 \u12a0\u1228\u130b\u130d\u1325", responsible: "\u1260\u1283\u120b\u134a\u1290\u1275 \u1218\u132b\u12c8\u1275", terms: "\u12cd\u120e\u127d",
    matches: "\u130d\u1325\u121a\u12eb\u12ce\u127d", myBets: "\u12e8\u12a5\u1294 \u12cd\u122d\u122d\u12f6\u127d", placeBet: "\u12cd\u122d\u122d\u12f5 \u12a0\u1235\u1308\u1263", all: "\u1201\u1209\u121d",
    customerDash: "\u12e8\u1270\u132b\u12cb\u127d \u1218\u1290\u123b", agentDash: "\u12e8\u12c8\u12aa\u120d \u12f3\u123d\u1266\u122d\u12f5", subAdminDash: "\u12e8\u1295\u12d1\u1235 \u12a0\u1235\u1270\u12f3\u12f3\u122a \u12f3\u123d\u1266\u122d\u12f5", superAdminDash: "\u12e8\u12cb\u1293 \u12a0\u1235\u1270\u12f3\u12f3\u122a \u1218\u1246\u1323\u1320\u122a\u12eb",
    queue: "\u12c8\u1228\u134b", players: "\u1270\u132b\u12cb\u127e\u127d", paymentMethods: "\u12e8\u12ad\u134d\u12eb \u1218\u1295\u1308\u12f6\u127d", overview: "\u12a0\u1320\u1243\u120b\u12ed \u12a5\u12ed\u1273",
    agents: "\u12c8\u12aa\u120e\u127d", users: "\u1270\u1320\u1243\u121a\u12ce\u127d", alerts: "\u121b\u1295\u1242\u12eb\u12ce\u127d", coins: "\u1233\u1295\u1272\u121e\u127d", risk: "\u1235\u130b\u1275 \u1308\u12f0\u1265",
    reconciliation: "\u1202\u1233\u1265 \u121b\u1218\u1233\u12a8\u122a\u12eb", auditLogs: "\u12e8\u12a6\u12f2\u1275 \u1218\u12dd\u1308\u1265", search: "\u1348\u120d\u130d", cancel: "\u1230\u122d\u12dd",
    save: "\u12a0\u1235\u1240\u121d\u1325", approve: "\u12a0\u133d\u12f5\u1245", reject: "\u12cd\u12f5\u1245 \u12a0\u12f5\u122d\u130d", confirm: "\u12a0\u1228\u130b\u130d\u1325", loading: "\u1260\u1218\u132b\u1295 \u120b\u12ed...",
    offlineErr: "\u12e8\u130d\u1295\u1299\u1290\u1275 \u127d\u130d\u122d \u1270\u1348\u1325\u122f\u120d\u1362 \u12a0\u12f5\u1235 \u12e8\u121a\u1208\u12cd\u1295 \u12ed\u132b\u1291\u1362",
    dice: "\u12f3\u12ed\u1235", coinflip: "\u1233\u1295\u1272\u121d", wheel: "\u1218\u1295\u12ae\u122b\u12a9\u122d", plinko: "\u1355\u120a\u1295\u12ae", crash: "\u12ad\u122b\u123d", mines: "\u1348\u1295\u1302",
    "multi-hot-5": "\u1218\u120d\u1272 \u1206\u1275 5", customer: "\u12f0\u1295\u1260\u129b", requestCoins: "\u12a8\u12c8\u12aa\u120d \u1233\u1295\u1272\u121d \u1320\u12ed\u1245",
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
  return <button className="btn small ghost" type="button" onClick={toggle}>{lang === "en" ? "\u12a0\u121b" : "EN"}</button>;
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
        if (e?.status === 401) { try { await auth.signOut(); } catch {} if (alive) router.replace("/"); return; }
        setGuardError({ message: e?.message || "Request failed", code: e?.code, status: e?.status, target: e?.target, path: e?.path, origin: e?.origin });
      }
    })();
    return () => { alive = false; setGuardError(null); };
  }, [attempt]);
  return me;
}

const GUARD_TEXT = {
  en: { title: "Can't load your account", retry: "Try again", waking: "Waking up the server. This can take up to a minute\u2026" },
  am: { title: "\u1218\u1208\u12eb\u12ce\u1295 \u1218\u132b\u1295 \u12a0\u120d\u1270\u127b\u1208\u121d", retry: "\u12a5\u1295\u12f0\u1308\u1293 \u121e\u12ad\u122d", waking: "\u12a0\u1308\u120d\u130b\u12e9\u1295 \u12a5\u12eb\u1290\u1243\u1295 \u1290\u12cd\u1362 \u12a5\u1235\u12a8 \u12a0\u1295\u12f5 \u12f0\u1242\u1243 \u120a\u12c8\u1235\u12f5 \u12ed\u127d\u120b\u120d\u2026" },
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
const NAV_ITEMS = [
  { href: "/home", icon: "home", key: "home" },
  { href: "/sports", icon: "sports", key: "sports" },
  { href: "/games", icon: "games", key: "games" },
  { href: "/wallet", icon: "wallet", key: "wallet" },
  { href: "/history", icon: "history", key: "history" },
] as const;

export function CustomerShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { t } = useLang();
  return (
    <>
      <div className="wrap">{children}</div>
      <nav className="nav" aria-label="Primary navigation">
        {NAV_ITEMS.map(({ href, icon, key }) => {
          const active = path === href || (href === "/games" && path?.startsWith("/games"));
          return (
            <Link key={href} href={href} className={active ? "on" : ""} aria-current={active ? "page" : undefined}>
              <span className="ic"><NavIcon name={icon} size={18} /></span>
              <span>{t(key)}</span>
            </Link>
          );
        })}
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
