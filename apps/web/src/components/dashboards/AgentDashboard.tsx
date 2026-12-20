"use client";
import { useEffect, useState } from "react";
import { api } from "../../lib/firebase";
import SupportInbox from "../support/SupportInbox";
import { codeOf, tr } from "../../lib/supportI18n";
import { friendly } from "../../lib/authErrors";
import {
  type AccentTone,
  Badge,
  EmptyState,
  FormField,
  LoadingState,
  MiniBarChart,
  Stat,
  StatusBadge,
  StatusNotice,
  ThemeSwitch,
  fmt,
  post,
  put,
  useLang,
} from "../../ui";
import AgentCoinDeskPanel from "../../admin/AgentDashboard";
import { AgentCoinsPanel } from "../AgentCoinsPanel";
import AgentCoinCycle from "../AgentCoinCycle";
import { AgentCycleAlert, useCycleStatus } from "../agentCycleKit";
import dynamic from "next/dynamic";

const AccountProfileMenu = dynamic(() => import("../AccountProfileMenu"), { ssr: false });

const L = {
  en: {
    float: "Float coins", depToday: "Deposits today", wdToday: "Paid today", playersCnt: "Assigned players",
    weekDep: "7d Deposits", weekWd: "7d Withdrawals", estComm: "Est. 5% commission (7d)",
    depQueue: "Deposit requests", wdQueue: "Withdrawal requests", noneWaiting: "None waiting.",
    ref: "Ref", customer: "Customer", openSlip: "Open receipt image", noSlip: "No slip attached", verifyReceipt: "Verify bank receipt",
    checkArrive: "Confirm the money arrived before approving.", payTo: "Pay to",
    approveRelease: "Approve & Release", rejectFake: "Reject (Fake Slip)",
    rejectReason: "Reason for rejection", payoutRefPh: "Payout reference (optional)", pinPh: "Agent PIN (4-8 digits)",
    paidBtn: "Approve & Pay", searchPlayers: "Search players (email, phone, name)", assigned: "Assigned",
    noPlayers: "No matching players.", histEmpty: "No completed tickets yet.",
    addAccount: "Add account", kindPh: "Telebirr / CBE ...", namePh: "Account name", numPh: "Account number",
    remove: "Remove", histTab: "Recent tickets",
    pinSection: "Payout security PIN", pinSet: "PIN active", pinUnset: "No PIN set", setPinBtn: "Save PIN",
    pinSaved: "Payout PIN saved.", fakeReason: "Fake or tampered receipt", strikesWarn: "Prior fraud strikes",
    vSms: "SMS Matched", vSmsCap: "SMS Matched (Over Cap)", vManual: "Needs Manual Check", vSim: "Simulated",
  },
  am: {
    float: "የእጅ ሳንቲም", depToday: "የዛሬ ተቀማጭ", wdToday: "የዛሬ ክፍያ", playersCnt: "የተመደቡ ተጫዋቾች",
    weekDep: "የ7 ቀን ተቀማጭ", weekWd: "የ7 ቀን ክፍያ", estComm: "ግምታዊ 5% ኮሚሽን (7 ቀን)",
    depQueue: "የገንዘብ ማስገቢያ ጥያቄዎች", wdQueue: "የገንዘብ ማውጫ ጥያቄዎች", noneWaiting: "የሚጠብቅ የለም።",
    ref: "መለያ", customer: "ደንበኛ", openSlip: "የደረሰኝ ምስል ክፈት", noSlip: "ምስል አልተያያዘም", verifyReceipt: "የባንክ ደረሰኝ አረጋግጥ",
    checkArrive: "ከማጽደቅዎ በፊት ገንዘቡ መግባቱን ያረጋግጡ።", payTo: "ይክፈሉ ወደ",
    approveRelease: "አጽድቅ እና ሳንቲም ልቀቅ", rejectFake: "ውድቅ አድርግ (የተጭበረበረ)",
    rejectReason: "ውድቅ የተደረገበት ምክንያት", payoutRefPh: "የክፍያ ማጣቀሻ (አማራጭ)", pinPh: "የወኪል PIN (4-8 አሃዞች)",
    paidBtn: "አጽድቅ እና ክፈል", searchPlayers: "ተጫዋቾችን ፈልግ (ኢሜይል፣ ስልክ፣ ስም)", assigned: "የተመደበ",
    noPlayers: "ተመሳሳይ ተጫዋች የለም።", histEmpty: "እስካሁን የተወሰነ ጥያቄ የለም።",
    addAccount: "አካውንት ጨምር", kindPh: "ቴሌብር / ንግድ ባንክ ...", namePh: "የአካውንት ስም", numPh: "የአካውንት ቁጥር",
    remove: "አስወግድ", histTab: "የቅርብ ጊዜ ውሳኔዎች",
    pinSection: "የክፍያ ደህንነት PIN", pinSet: "PIN ነቅቷል", pinUnset: "PIN አልተዘጋጀም", setPinBtn: "PIN አስቀምጥ",
    pinSaved: "የክፍያ PIN ተቀምጧል።", fakeReason: "የተጭበረበረ ደረሰኝ", strikesWarn: "የቀድሞ የማጭበርበር ማስጠንቀቂያዎች",
    vSms: "SMS ተዛምዷል", vSmsCap: "SMS ተዛምዷል (ከገደብ በላይ)", vManual: "የወኪል ማረጋገጫ ያስፈልጋል", vSim: "የሙከራ",
  },
};

export default function AgentDashboard() {
  const { t, lang } = useLang();
  const l = L[lang];
  const [tab, setTab] = useState<"queue" | "players" | "methods" | "history" | "coindesk" | "agentcoin" | "support">("queue");
  const [q, setQ] = useState<any>(null);
  const [methods, setMethods] = useState<any[]>([]);
  const [players, setPlayers] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [nm, setNm] = useState({ kind: "Telebirr", account_name: "", account_number: "" });
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [payRefById, setPayRefById] = useState<Record<string, string>>({});
  const [pinById, setPinById] = useState<Record<string, string>>({});
  const [newPin, setNewPin] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const cycle = useCycleStatus(q); // re-checked every time the queue reloads (refresh, approve, reject)

  const load = async () => {
    try {
      const [queue, meth] = await Promise.all([api("/agent/queue"), api("/agent/methods")]);
      setQ(queue);
      setMethods(meth);
    } catch (e: any) {
      setMsg({ ok: false, text: friendly(e, lang) });
    }
  };

  const loadPlayers = async (term = search) => {
    try {
      setPlayers(await api("/agent/players?q=" + encodeURIComponent(term)));
    } catch (e: any) {
      setMsg({ ok: false, text: friendly(e, lang) });
    }
  };

  const loadHistory = async () => {
    try {
      setHistory(await api("/agent/history"));
    } catch (e: any) {
      setMsg({ ok: false, text: friendly(e, lang) });
    }
  };

  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (tab === "players") loadPlayers();
    else if (tab === "history") loadHistory();
  }, [tab]);

  const act = async (fn: () => Promise<any>, okMsg?: string) => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setRejectId(null);
      setRejectReason("");
      await load();
      if (tab === "history") await loadHistory();
      if (okMsg) setMsg({ ok: true, text: okMsg });
    } catch (e: any) {
      setMsg({ ok: false, text: friendly(e, lang) });
    }
    setBusy(false);
  };

  const depBadge = (d: any): { tone: AccentTone; label: string } => {
    if (d.is_simulated || d.verification_status === "SIMULATED") return { tone: "violet", label: l.vSim };
    if (d.verification_status === "SMS_MATCHED") return { tone: "emerald", label: l.vSms };
    if (d.verification_status === "SMS_MATCHED_OVER_CAP") return { tone: "gold", label: l.vSmsCap };
    return { tone: "gold", label: l.vManual };
  };

  // Same rule as the API (services/api/src/agentCycle/math.ts COMMISSION_RATE = 5%): commission is earned on completed
  // customer DEPOSITS only (not withdrawals). This card is an estimate; the exact ledger is on the Agent Coin tab.
  const AGENT_COMMISSION_RATE = 0.05;
  const weekDeposits = Number(q?.week?.deposits ?? 0);
  const estComm = Math.round(weekDeposits * AGENT_COMMISSION_RATE * 100) / 100;

  return (
    <main className="wrap wide">
      <div className="top">
        <h1>{t("agentDash")}</h1>
        <div className="row-wrap">
          <button
            type="button"
            className="btn small ghost"
            onClick={() => { load(); if (tab === "players") loadPlayers(); if (tab === "history") loadHistory(); }}
          >
            {t("refresh")}
          </button>
          <ThemeSwitch />
          <AccountProfileMenu />
        </div>
      </div>

      {q && (
        <>
          <div className="stat-grid">
            <Stat label={l.float} value={fmt(q.balance)} tone="gold" />
            <Stat label={l.depToday} value={fmt(q.today.deposits)} tone="emerald" />
            <Stat label={l.wdToday} value={fmt(q.today.withdrawals)} tone="cyan" />
            <Stat label={l.playersCnt} value={q.assignedPlayers ?? 0} tone="violet" />
            <Stat label={l.estComm} value={fmt(estComm)} tone="emerald" />
          </div>
          <div className="card">
            <MiniBarChart
              height={76}
              bars={[
                { label: l.depToday, value: Number(q.today.deposits), color: "var(--accent-emerald)" },
                { label: l.wdToday, value: Number(q.today.withdrawals), color: "var(--accent-coral)" },
                { label: l.weekDep, value: Number(q.week?.deposits ?? 0), color: "var(--accent-cyan)" },
                { label: l.weekWd, value: Number(q.week?.withdrawals ?? 0), color: "var(--accent-gold)" },
              ]}
            />
          </div>
        </>
      )}

      {cycle && cycle.s !== "ok" && tab !== "agentcoin" && <AgentCycleAlert cycle={cycle} onOpen={() => setTab("agentcoin")} />}

      <div className="tabs">
        <button type="button" className={"tab" + (tab === "queue" ? " on" : "")} onClick={() => setTab("queue")}>
          {t("queue")} ({(q?.deposits?.length ?? 0) + (q?.withdrawals?.length ?? 0)})
        </button>
        <button type="button" className={"tab" + (tab === "players" ? " on" : "")} onClick={() => setTab("players")}>{t("players")}</button>
        <button type="button" className={"tab" + (tab === "history" ? " on" : "")} onClick={() => setTab("history")}>{l.histTab}</button>
        <button type="button" className={"tab" + (tab === "support" ? " on" : "")} onClick={() => setTab("support")}>{tr(codeOf(lang), "s_title")}</button>
        <button type="button" className={"tab" + (tab === "methods" ? " on" : "")} onClick={() => setTab("methods")}>{t("paymentMethods")}</button>
        <button type="button" className={"tab" + (tab === "coindesk" ? " on" : "")} onClick={() => setTab("coindesk")}>
          {lang === "en" ? "Coin Desk" : "የሳንቲም ጠረጴዛ"}
        </button>
        <button type="button" className={"tab" + (tab === "agentcoin" ? " on" : "")} onClick={() => setTab("agentcoin")}>
          {lang === "en" ? "Agent Coin" : "የወኪል ሳንቲም"}{cycle && cycle.s !== "ok" ? (cycle.s === "locked" ? " 🔒" : " ⚠️") : ""}
        </button>
      </div>

      {msg && <StatusNotice tone={msg.ok ? "emerald" : "coral"} message={msg.text} />}
      {!q && tab !== "coindesk" && tab !== "agentcoin" && tab !== "support" && <LoadingState message={t("loading")} />}

      {q && tab === "queue" && (
        <>
          <h3>{l.depQueue} ({q.deposits.length})</h3>
          {q.deposits.length === 0 && <EmptyState message={l.noneWaiting} />}
          {q.deposits.map((d: any) => {
            const vb = depBadge(d);
            return (
              <div key={d.id} className="card">
                <div className="item" style={{ border: 0, padding: 0 }}>
                  <b className="tabular" style={{ fontSize: 20 }}>{fmt(d.amount)}</b>
                  <div className="row-wrap">
                    <span>{d.method}</span>
                    <StatusBadge label={vb.label} tone={vb.tone} />
                  </div>
                </div>
                <p className="muted">
                  {l.ref}: <b>{d.bank_tx_ref ?? d.reference}</b> · {l.customer}: {d.contact}
                  {Number(d.fraud_strikes ?? 0) > 0 && (
                    <span className="err"> · {l.strikesWarn}: {d.fraud_strikes}</span>
                  )}
                </p>
                <div className="row-wrap" style={{ marginBottom: 8 }}>
                  {typeof d.slipUrl === "string" && d.slipUrl.startsWith("https://") ? (
                    <a href={d.slipUrl} target="_blank" rel="noopener noreferrer">{l.openSlip}</a>
                  ) : (
                    <span className="muted">{l.noSlip}</span>
                  )}
                  {typeof d.receiptVerifyUrl === "string" && d.receiptVerifyUrl.startsWith("https://") && (
                    <>
                      <span className="muted">·</span>
                      <a href={d.receiptVerifyUrl} target="_blank" rel="noopener noreferrer">{l.verifyReceipt}</a>
                    </>
                  )}
                </div>
                <p className="muted" style={{ marginTop: 0 }}>{l.checkArrive}</p>
                <div className="grid2">
                  <button
                    type="button"
                    className="btn emerald"
                    disabled={busy}
                    onClick={() => act(() => post(`/pay/deposits/${d.id}/approve`))}
                  >
                    {l.approveRelease}
                  </button>
                  <button
                    type="button"
                    className="btn coral"
                    disabled={busy}
                    onClick={() => act(() => post(`/pay/deposits/${d.id}/reject`, { reason: l.fakeReason, reasonCode: "fake_receipt" }))}
                  >
                    {l.rejectFake}
                  </button>
                </div>
                <div style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn small ghost block"
                    disabled={busy}
                    onClick={() => { setRejectId(`dep:${d.id}`); setRejectReason(""); }}
                  >
                    {t("reject")}
                  </button>
                </div>
                {rejectId === `dep:${d.id}` && (
                  <div className="inline-panel">
                    <input className="input compact" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder={l.rejectReason} />
                    <div className="grid2">
                      <button
                        type="button"
                        className="btn small coral"
                        disabled={busy || rejectReason.trim().length < 2}
                        onClick={() => act(() => post(`/pay/deposits/${d.id}/reject`, { reason: rejectReason.trim() }))}
                      >
                        {t("confirm")}
                      </button>
                      <button type="button" className="btn small ghost" onClick={() => setRejectId(null)}>{t("cancel")}</button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          <h3>{l.wdQueue} ({q.withdrawals.length})</h3>
          {q.withdrawals.length === 0 && <EmptyState message={l.noneWaiting} />}
          {q.withdrawals.map((w: any) => (
            <div key={w.id} className="card">
              <div className="item" style={{ border: 0, padding: 0 }}>
                <b className="tabular" style={{ fontSize: 20 }}>{fmt(w.amount)}</b>
                <StatusBadge label={w.method} tone="cyan" />
              </div>
              <p className="muted">{l.payTo}: <b>{w.account_number}</b><br />{l.customer}: {w.contact}</p>
              <div className="grid2">
                <input
                  className="input compact"
                  value={payRefById[w.id] ?? ""}
                  onChange={(e) => setPayRefById({ ...payRefById, [w.id]: e.target.value })}
                  placeholder={l.payoutRefPh}
                />
                <input
                  className="input compact"
                  type="password"
                  inputMode="numeric"
                  value={pinById[w.id] ?? ""}
                  onChange={(e) => setPinById({ ...pinById, [w.id]: e.target.value })}
                  placeholder={l.pinPh}
                />
              </div>
              <div className="grid2">
                <button
                  type="button"
                  className="btn emerald"
                  disabled={busy || (q.hasPin && !(pinById[w.id] ?? "").trim())}
                  onClick={() =>
                    act(() =>
                      post(`/pay/withdrawals/${w.id}/approve`, {
                        ...(payRefById[w.id]?.trim() ? { payoutRef: payRefById[w.id].trim() } : {}),
                        ...(pinById[w.id]?.trim() ? { pin: pinById[w.id].trim() } : {}),
                      }),
                    )
                  }
                >
                  {l.paidBtn}
                </button>
                <button type="button" className="btn coral" disabled={busy} onClick={() => { setRejectId(`wd:${w.id}`); setRejectReason(""); }}>{t("reject")}</button>
              </div>
              {rejectId === `wd:${w.id}` && (
                <div className="inline-panel">
                  <input className="input compact" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder={l.rejectReason} />
                  <div className="grid2">
                    <button type="button" className="btn small coral" disabled={busy || rejectReason.trim().length < 2} onClick={() => act(() => post(`/pay/withdrawals/${w.id}/reject`, { reason: rejectReason.trim() }))}>{t("confirm")}</button>
                    <button type="button" className="btn small ghost" onClick={() => setRejectId(null)}>{t("cancel")}</button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </>
      )}

      {tab === "players" && (
        <>
          <div className="grid2" style={{ marginBottom: 10 }}>
            <input className="input" style={{ margin: 0 }} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={l.searchPlayers} />
            <button type="button" className="btn cyan" onClick={() => loadPlayers(search)}>{t("search")}</button>
          </div>
          <div className="card">
            {players.length === 0 && <EmptyState message={l.noPlayers} />}
            {players.map((p) => (
              <div key={p.id} className="item">
                <div>
                  <span className="row-wrap">
                    <b>{p.full_name ?? p.email ?? p.phone}</b>
                    {p.assigned && <StatusBadge label={l.assigned} tone="emerald" />}
                  </span>
                  <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                    {p.email ?? p.phone} · <Badge s={p.status} />
                    {Number(p.fraud_strikes ?? 0) > 0 && <span className="err"> · {l.strikesWarn}: {p.fraud_strikes}</span>}
                  </div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div><b className="tabular">{fmt(p.balance)}</b></div>
                  <div className="muted tabular" style={{ fontSize: 11 }}>
                    +{fmt(p.total_deposits)} / -{fmt(p.total_withdrawals)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {tab === "history" && (
        <div className="card">
          {history.length === 0 && <EmptyState message={l.histEmpty} />}
          {history.map((h) => (
            <div key={h.id} className="item">
              <div>
                <span className="row-wrap"><b>{h.kind === "deposit" ? t("deposit") : t("withdraw")}</b> <Badge s={h.status} /></span>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  {h.contact} · {h.method} · {h.ref}
                  {h.verification_status ? ` · ${h.verification_status}` : ""}
                </div>
              </div>
              <b className="tabular">{fmt(h.amount)}</b>
            </div>
          ))}
        </div>
      )}

      {tab === "methods" && (
        <>
          <div className="card">
            <div className="top" style={{ marginBottom: 8 }}>
              <h3 style={{ margin: 0 }}>{l.pinSection}</h3>
              <StatusBadge label={q?.hasPin ? l.pinSet : l.pinUnset} tone={q?.hasPin ? "emerald" : "gold"} />
            </div>
            <div className="grid2">
              <input
                className="input"
                style={{ margin: 0 }}
                type="password"
                inputMode="numeric"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value)}
                placeholder={l.pinPh}
              />
              <button
                type="button"
                className="btn emerald"
                disabled={busy || !/^\d{4,8}$/.test(newPin.trim())}
                onClick={() => act(async () => { await put("/agent/pin", { pin: newPin.trim() }); setNewPin(""); }, l.pinSaved)}
              >
                {l.setPinBtn}
              </button>
            </div>
          </div>

          <div className="card">
            {methods.map((m, i) => (
              <div key={i} className="item">
                <span>{m.kind}: <b className="tabular">{m.account_number}</b> <span className="muted">{m.account_name}</span></span>
                <button type="button" className="btn small ghost" disabled={busy} onClick={() => act(() => put("/agent/methods", methods.filter((_, j) => j !== i)))}>
                  {l.remove}
                </button>
              </div>
            ))}
            <FormField label={t("paymentMethods")} htmlFor="agent-meth-kind">
              <input id="agent-meth-kind" className="input" value={nm.kind} onChange={(e) => setNm({ ...nm, kind: e.target.value })} placeholder={l.kindPh} />
              <input className="input" value={nm.account_name} onChange={(e) => setNm({ ...nm, account_name: e.target.value })} placeholder={l.namePh} />
              <input className="input" value={nm.account_number} onChange={(e) => setNm({ ...nm, account_number: e.target.value })} placeholder={l.numPh} />
            </FormField>
            <button
              type="button"
              className="btn block"
              disabled={busy || !nm.account_name.trim() || !nm.account_number.trim()}
              onClick={() => act(async () => {
                await put("/agent/methods", [...methods, nm]);
                setNm({ kind: "Telebirr", account_name: "", account_number: "" });
              })}
            >
              {l.addAccount}
            </button>
          </div>
        </>
      )}

      {tab === "support" && <SupportInbox lang={lang} />}

      {tab === "agentcoin" && <AgentCoinCycle />}

      {tab === "coindesk" && (
        <>
          <AgentCoinsPanel />
          <AgentCoinDeskPanel />
        </>
      )}
    </main>
  );
}
