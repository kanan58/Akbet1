"use client";
// Shared pieces of the Agent Coin cycle screens (agent view + Super Admin list/detail).
// Inline CSS + inline SVG only (no images, no fonts, no extra libraries) so it stays light on 2G / EDGE; works from 320px wide.
// Data comes from the existing cycle API: /agent/cycle/commission and /super-admin/agent-cycles (see services/api/src/agentCycle).
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/firebase";
import { friendly } from "../lib/authErrors";
import { fmt, useLang } from "../ui";

export const CYCLE_TARGET = 50000;
export const CYCLE_WARN = 40000;
export const CYCLE_NEAR = 36000; // heads-up at 90% of the warning level (display only)
export const PAGE_SIZE = 20;

export type CycleRow = {
  id: string; cycleNo: number; depositAmount: string; commissionAmount: string;
  cycleBefore: string | null; cycleAfter: string | null; createdAt: string | null; depositReference?: string | null;
};
export type Ledger = {
  commissionRate: string;
  currentCycle: {
    cycleNo: number; status: "open" | "locked"; commissionTotal: string; remainingTo50k: string; incrementCount: number;
    alert40kTriggered: boolean; alert40kTriggeredAt: string | null; isLocked50k: boolean; locked50kAt: string | null;
  };
  lifetime: { commissionTotal: string; incrementCount: number; cycles: number };
  rows: CycleRow[];
  nextCursor: string | null;
};

export const L = {
  en: {
    title: "Agent Coin", sub: "5% of every completed customer deposit", cycleTotal: "Current cycle", lifetime: "Lifetime commission",
    cycleNo: "Cycle", of: "of", left: "left to 50,000", count: "deposits counted", refresh: "Refresh", retry: "Try again",
    loading: "Loading…", empty: "No commission yet. Each completed customer deposit adds 5% here.", history: "5% history",
    deposit: "Deposit", commission: "+5%", runTotal: "Cycle total", more: "Load more", loadingMore: "Loading…",
    warnT: "Warning: 40,000 reached", warnB: "Your cycle passed 40,000 coins. The limit is 50,000.",
    limitT: "Limit reached: 50,000", limitB: "New deposits are paused. A Super Admin must settle your cycle.",
    nearT: "Heads-up: approaching 40,000", nearB: "coins left before the 40,000 warning.", near: "Near 40,000", view: "View",
    nothing: "Nothing to settle in this cycle yet.", saAlert: "Agent cycle alerts",
    ok: "OK", w40: "40,000 warning", l50: "50,000 limit", back: "← Agents", agents: "Agents", search: "Search name, email or phone",
    noAgents: "No agents found.", noMatch: "No matching agent.", tapHint: "Tap an agent for details", alertStatus: "Alert status",
    alertAt: "Warned at", lockedAt: "Locked at", none: "none", settle: "Settle & reset cycle", settleAsk: "Close this cycle and start a new one at 0? The agent is unlocked.",
    settleNote: "Note (optional)", confirm: "Yes, settle", cancel: "Cancel", settled: "Cycle settled. New cycle started at 0.", cycles: "cycles",
    flagged: "flagged", lockedN: "locked", warnN: "warning", customer: "Customer", ref: "Ref", total: "Total",
  },
  am: {
    title: "የወኪል ሳንቲም", sub: "ከእያንዳንዱ የተጠናቀቀ የደንበኛ ተቀማጭ 5%", cycleTotal: "የአሁኑ ዙር", lifetime: "ጠቅላላ ኮሚሽን",
    cycleNo: "ዙር", of: "ከ", left: "እስከ 50,000 የቀረ", count: "የተቆጠሩ ተቀማጮች", refresh: "አድስ", retry: "እንደገና ሞክር",
    loading: "በመጫን ላይ…", empty: "እስካሁን ኮሚሽን የለም። እያንዳንዱ የተጠናቀቀ የደንበኛ ተቀማጭ እዚህ 5% ይጨምራል።", history: "የ5% ታሪክ",
    deposit: "ተቀማጭ", commission: "+5%", runTotal: "የዙር ድምር", more: "ተጨማሪ ጫን", loadingMore: "በመጫን ላይ…",
    warnT: "ማስጠንቀቂያ፡ 40,000 ደርሷል", warnB: "ዙርዎ ከ40,000 ሳንቲም አልፏል። ገደቡ 50,000 ነው።",
    limitT: "ገደብ ደርሷል፡ 50,000", limitB: "አዲስ ተቀማጭ ታግዷል። ሱፐር አድሚን ዙርዎን ማጽዳት አለበት።",
    nearT: "ቅድመ ማሳሰቢያ፡ ወደ 40,000 እየተቃረበ ነው", nearB: "ሳንቲም ለ40,000 ማስጠንቀቂያ ቀርቷል።", near: "ወደ 40,000 ቀርቧል", view: "ይመልከቱ",
    nothing: "በዚህ ዙር እስካሁን የሚጸዳ የለም።", saAlert: "የወኪል ዙር ማንቂያዎች",
    ok: "መደበኛ", w40: "40,000 ማስጠንቀቂያ", l50: "50,000 ገደብ", back: "← ወኪሎች", agents: "ወኪሎች", search: "ስም፣ ኢሜይል ወይም ስልክ ፈልግ",
    noAgents: "ወኪል አልተገኘም።", noMatch: "ተመሳሳይ ወኪል የለም።", tapHint: "ለዝርዝር ወኪል ይንኩ", alertStatus: "የማንቂያ ሁኔታ",
    alertAt: "የተጠነቀቀበት", lockedAt: "የታገደበት", none: "የለም", settle: "ዙሩን አጽዳ እና እንደገና ጀምር", settleAsk: "ይህን ዙር ዘግቶ አዲስ ዙር በ0 ይጀምር? ወኪሉ ይፈታል።",
    settleNote: "ማስታወሻ (አማራጭ)", confirm: "አዎ፣ አጽዳ", cancel: "ተው", settled: "ዙሩ ተጠርቷል። አዲስ ዙር በ0 ተጀመረ።", cycles: "ዙሮች",
    flagged: "ምልክት የተደረገባቸው", lockedN: "የታገዱ", warnN: "ማስጠንቀቂያ", customer: "ደንበኛ", ref: "መለያ", total: "ድምር",
  },
};

export type Status = "ok" | "near" | "warn" | "locked";
export const statusOf = (total: number, warned: boolean, locked: boolean): Status =>
  locked || total >= CYCLE_TARGET ? "locked" : warned || total >= CYCLE_WARN ? "warn" : total >= CYCLE_NEAR ? "near" : "ok";

export const CSS = `
.acy{display:grid;gap:12px;font-size:15px;line-height:1.4}
.acy *{box-sizing:border-box;min-width:0}
.acy-card{border:1px solid rgba(127,127,127,.35);background:rgba(127,127,127,.1);border-radius:14px;padding:12px}
.acy-h{margin:0 0 6px;font-size:16px;font-weight:800}
.acy-sub{opacity:.75;font-size:13px;margin:0}
.acy-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.acy-k{font-size:12px;opacity:.75}
.acy-v{font-size:20px;font-weight:800;overflow-wrap:anywhere}
.acy-big{font-size:26px;font-weight:800}
.acy-bar{display:block;width:100%;height:16px;margin:8px 0 2px}
.acy-banner{border-radius:12px;padding:10px 12px;border:1px solid}
.acy-banner b{display:block}
.acy-n{border-color:#f59e0b;border-style:dashed;background:rgba(245,158,11,.12)}
.acy-w{background:#78350f;color:#fef3c7;border-color:#f59e0b}
.acy-l{background:#7f1d1d;color:#fee2e2;border-color:#f43f5e}
.acy-e{background:#7f1d1d;color:#fee2e2;border-radius:10px;padding:10px 12px;overflow-wrap:anywhere}
.acy-badge{display:inline-block;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:700;border:1px solid;white-space:nowrap}
.acy-b-ok{background:#064e3b;color:#a7f3d0;border-color:#10b981}
.acy-b-near{border-color:#f59e0b;border-style:dashed}
.acy-b-warn{background:#78350f;color:#fde68a;border-color:#f59e0b}
.acy-b-locked{background:#7f1d1d;color:#fecdd3;border-color:#f43f5e}
.acy-row{display:grid;grid-template-columns:1fr auto;gap:2px 10px;padding:9px 0;border-top:1px solid rgba(127,127,127,.25)}
.acy-row:first-of-type{border-top:0}
.acy-plus{font-weight:800;color:#34d399;text-align:right}
.acy-small{font-size:12px;opacity:.75}
.acy-btn{min-height:44px;border-radius:10px;border:1px solid #fbbf24;background:#fbbf24;color:#111827;font-weight:800;padding:0 14px;font-size:15px;cursor:pointer}
.acy-btn[disabled]{opacity:.55;cursor:not-allowed}
.acy-ghost{background:transparent;color:inherit;border-color:rgba(127,127,127,.6)}
.acy-danger{background:#f43f5e;border-color:#f43f5e;color:#fff}
.acy-actions{display:flex;gap:8px;flex-wrap:wrap}
.acy input{width:100%;min-height:44px;border-radius:10px;border:1px solid rgba(127,127,127,.6);background:transparent;color:inherit;padding:8px 12px;font-size:16px}
.acy-agent{display:grid;grid-template-columns:1fr auto;gap:4px 10px;width:100%;text-align:left;color:inherit;font:inherit;min-height:56px;padding:10px 12px;border:1px solid rgba(127,127,127,.35);background:rgba(127,127,127,.1);border-radius:12px;cursor:pointer}
.acy-agent:focus-visible,.acy-btn:focus-visible,.acy input:focus{outline:2px solid #fbbf24;outline-offset:1px}
.acy-chips{display:flex;gap:6px;flex-wrap:wrap}
@media(max-width:360px){.acy-v{font-size:17px}.acy-big{font-size:22px}}
`;
export const AcyStyle = () => <style>{CSS}</style>;

const when = (s: string | null) => { if (!s) return ""; try { return new Date(s).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }); } catch { return s; } };
export const whenText = when;

/** Progress toward 50,000 with a tick at 40,000. Inline SVG, no external assets. */
export function CycleBar({ total, status, label }: { total: number; status: Status; label: string }) {
  const pct = Math.max(0, Math.min(100, (total / CYCLE_TARGET) * 100));
  const fill = status === "locked" ? "#f43f5e" : status === "warn" ? "#f59e0b" : status === "near" ? "#eab308" : "#10b981";
  return (
    <svg className="acy-bar" viewBox="0 0 100 8" preserveAspectRatio="none" role="img" aria-label={label}>
      <rect x="0" y="1" width="100" height="6" rx="3" fill="rgba(127,127,127,.35)" />
      <rect x="0" y="1" width={pct} height="6" rx="3" fill={fill} />
      <line x1="80" y1="0" x2="80" y2="8" stroke="#fbbf24" strokeWidth="0.8" />
    </svg>
  );
}

export function StatusBadge({ s, lang }: { s: Status; lang: "en" | "am" }) {
  const l = L[lang];
  return <span className={"acy-badge acy-b-" + s}>{s === "locked" ? l.l50 : s === "warn" ? l.w40 : s === "near" ? l.near : l.ok}</span>;
}

export function Banners({ s, total, lang }: { s: Status; total: number; lang: "en" | "am" }) {
  const l = L[lang];
  if (s === "near") return <div className="acy-banner acy-n" role="status"><b>{l.nearT}</b>{fmt(CYCLE_WARN - total)} {l.nearB}</div>;
  if (s === "locked") return <div className="acy-banner acy-l" role="alert"><b>{l.limitT}</b>{l.limitB}</div>;
  if (s === "warn") return <div className="acy-banner acy-w" role="status"><b>{l.warnT}</b>{l.warnB}</div>;
  return null;
}

/** Paginated commission ledger: first page ?limit=20, next pages &before=<nextCursor>. Ignores answers of a stale request. */
export function useLedger(path: string | null) {
  const { lang } = useLang();
  const [data, setData] = useState<Ledger | null>(null);
  const [rows, setRows] = useState<CycleRow[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [moreBusy, setMoreBusy] = useState(false);
  const [err, setErr] = useState("");
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (!path) return;
    const my = ++seq.current;
    setState("loading"); setErr("");
    try {
      const d: Ledger = await api(`${path}?limit=${PAGE_SIZE}`);
      if (my !== seq.current) return;
      setData(d); setRows(d.rows); setState("ready");
    } catch (e: any) {
      if (my !== seq.current) return;
      setErr(friendly(e, lang)); setState("error");
    }
  }, [path, lang]);

  const more = useCallback(async () => {
    if (!path || !data?.nextCursor || moreBusy) return;
    const my = seq.current;
    setMoreBusy(true); setErr("");
    try {
      const d: Ledger = await api(`${path}?limit=${PAGE_SIZE}&before=${encodeURIComponent(data.nextCursor)}`);
      if (my !== seq.current) return;
      setRows((r) => [...r, ...d.rows.filter((x) => !r.some((y) => y.id === x.id))]);
      setData({ ...data, nextCursor: d.nextCursor });
    } catch (e: any) {
      setErr(friendly(e, lang));
    }
    setMoreBusy(false);
  }, [path, data, moreBusy, lang]);

  useEffect(() => { load(); return () => { seq.current++; }; }, [load]);
  return { data, rows, state, err, moreBusy, load, more };
}

/** Totals card + 40,000 / 50,000 banners + the 5% history. Used by the agent screen and by the Super Admin detail screen. */
export function LedgerView({ ledger, staff }: { ledger: ReturnType<typeof useLedger>; staff?: boolean }) {
  const { lang } = useLang();
  const l = L[lang];
  const { data, rows, state, err, moreBusy, load, more } = ledger;
  if (state === "loading" && !data) return <p className="acy-sub" role="status">{l.loading}</p>;
  if (state === "error" && !data) {
    return (
      <div className="acy-card">
        <div className="acy-e" role="alert">{err}</div>
        <p><button type="button" className="acy-btn" onClick={load}>{l.retry}</button></p>
      </div>
    );
  }
  if (!data) return null;
  const c = data.currentCycle;
  const total = Number(c.commissionTotal);
  const s = statusOf(total, c.alert40kTriggered, c.isLocked50k);
  return (
    <>
      <Banners s={s} total={total} lang={lang} />
      <div className="acy-card">
        <div className="acy-k">{l.cycleTotal} · {l.cycleNo} {c.cycleNo} <StatusBadge s={s} lang={lang} /></div>
        <div className="acy-big">{fmt(total)} <span className="acy-sub">{l.of} {fmt(CYCLE_TARGET)}</span></div>
        <CycleBar total={total} status={s} label={`${fmt(total)} / ${fmt(CYCLE_TARGET)}`} />
        <div className="acy-small">{fmt(c.remainingTo50k)} {l.left}</div>
        <div className="acy-grid" style={{ marginTop: 10 }}>
          <div><div className="acy-k">{l.lifetime}</div><div className="acy-v">{fmt(data.lifetime.commissionTotal)}</div></div>
          <div><div className="acy-k">{l.count}</div><div className="acy-v">{fmt(c.incrementCount)}</div></div>
        </div>
        {staff && (
          <p className="acy-small" style={{ margin: "10px 0 0" }}>
            {l.alertStatus}: {l.w40} — {c.alert40kTriggered ? when(c.alert40kTriggeredAt) || "✓" : l.none}; {l.l50} — {c.isLocked50k ? when(c.locked50kAt) || "✓" : l.none}
          </p>
        )}
      </div>
      <div className="acy-card">
        <h3 className="acy-h">{l.history}</h3>
        {rows.length === 0 ? (
          <p className="acy-sub">{l.empty}</p>
        ) : (
          rows.map((r) => (
            <div className="acy-row" key={r.id}>
              <div>
                <div>{l.deposit} {fmt(r.depositAmount)}</div>
                <div className="acy-small">{when(r.createdAt)} · {l.cycleNo} {r.cycleNo}{staff && r.depositReference ? ` · ${l.ref} ${r.depositReference}` : ""}</div>
              </div>
              <div>
                <div className="acy-plus">{l.commission} {fmt(r.commissionAmount)}</div>
                <div className="acy-small" style={{ textAlign: "right" }}>{l.runTotal} {r.cycleAfter === null ? "" : fmt(r.cycleAfter)}</div>
              </div>
            </div>
          ))
        )}
        {err && <div className="acy-e" role="alert" style={{ marginTop: 8 }}>{err}</div>}
        {data.nextCursor && (
          <p><button type="button" className="acy-btn acy-ghost" disabled={moreBusy} onClick={more}>{moreBusy ? l.loadingMore : l.more}</button></p>
        )}
      </div>
    </>
  );
}

/** The agent's cycle status for the dashboard itself. Reloads when `refresh` changes; a failed check keeps the last answer. */
export function useCycleStatus(refresh: unknown) {
  const [cycle, setCycle] = useState<{ total: number; s: Status } | null>(null);
  useEffect(() => {
    let live = true;
    api("/agent/cycle/commission?limit=1").then((d: Ledger) => {
      if (!live) return;
      const c = d.currentCycle, total = Number(c.commissionTotal);
      setCycle({ total, s: statusOf(total, c.alert40kTriggered, c.isLocked50k) });
    }).catch(() => {});
    return () => { live = false; };
  }, [refresh]);
  return cycle;
}

/** How many agents are locked, warned or approaching, for the Super Admin dashboard itself. */
export function useCycleAlerts(refresh: unknown) {
  const [counts, setCounts] = useState({ locked: 0, warn: 0, near: 0 });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    api("/super-admin/agent-cycles").then((d: any) => {
      if (!live) return;
      const n = { ok: 0, locked: 0, warn: 0, near: 0 };
      for (const a of d.agents ?? []) n[statusOf(Number(a.cycle.cycleAccumulated), a.cycle.alert40kTriggered, a.cycle.isLocked50k)]++;
      setCounts({ locked: n.locked, warn: n.warn, near: n.near });
    }).catch(() => {});
    return () => { live = false; };
  }, [refresh, tick]);
  return { ...counts, reload: () => setTick((t) => t + 1) };
}

/** Banner above the tabs; the whole banner opens the Agent Coin view. */
export function AlertButton({ s, title, text, onOpen }: { s: Status; title: string; text: string; onOpen: () => void }) {
  const { lang } = useLang();
  const tone = s === "locked" ? "acy-l" : s === "warn" ? "acy-w" : "acy-n";
  return (
    <div className="acy" role={s === "locked" ? "alert" : "status"} style={{ marginBottom: 10 }}>
      <AcyStyle />
      <button type="button" className={"acy-banner " + tone} onClick={onOpen} style={{ width: "100%", textAlign: "left", font: "inherit", cursor: "pointer", color: s === "near" ? "inherit" : undefined }}>
        <b>{title}</b>{text} <u>{L[lang].view} ›</u>
      </button>
    </div>
  );
}

export function AgentCycleAlert({ cycle, onOpen }: { cycle: { total: number; s: Status }; onOpen: () => void }) {
  const { lang } = useLang();
  const l = L[lang];
  const { s, total } = cycle;
  const title = s === "locked" ? l.limitT : s === "warn" ? l.warnT : l.nearT;
  const text = s === "locked" ? l.limitB : s === "warn" ? l.warnB : `${fmt(CYCLE_WARN - total)} ${l.nearB}`;
  return <AlertButton s={s} title={title} text={text} onOpen={onOpen} />;
}

export function AdminCycleAlert({ locked, warn, near, onOpen }: { locked: number; warn: number; near: number; onOpen: () => void }) {
  const { lang } = useLang();
  const l = L[lang];
  const text = [locked && `${l.l50}: ${locked}`, warn && `${l.w40}: ${warn}`, near && `${l.near}: ${near}`].filter(Boolean).join(" · ");
  return <AlertButton s={locked ? "locked" : warn ? "warn" : "near"} title={l.saAlert} text={text} onOpen={onOpen} />;
}
