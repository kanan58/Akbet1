"use client";
import { useEffect, useState } from "react";
import { api } from "../../lib/firebase";
import SupportInbox from "../support/SupportInbox";
import { codeOf, tr } from "../../lib/supportI18n";
import {
  Badge,
  EmptyState,
  LoadingState,
  MiniBarChart,
  Stat,
  StatusBadge,
  StatusNotice,
  Table,
  ThemeSwitch,
  fmt,
  newKey,
  post,
  useLang,
} from "../../ui";
import AdminMonitorPanel from "../../admin/SubAdminDashboard";
import dynamic from "next/dynamic";

const AccountProfileMenu = dynamic(() => import("../AccountProfileMenu"), { ssr: false });

const useLoad = (path: string, deps: any[] = []) => {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState("");
  const reload = () => {
    setErr("");
    return api(path).then(setD).catch((e) => setErr(e.message || "Request failed"));
  };
  useEffect(() => { reload(); }, deps);
  return { d, err, reload };
};

const L = {
  en: {
    customers: "Customers", activeAgents: "Active agents", openAlerts: "Open alerts",
    custCoins: "Customer coins", agentCoins: "Agent coins", issued: "Total issued",
    pendDep: "Pending deposits", pendWd: "Pending withdrawals", openBets: "Open casino stakes",
    sportsToday: "Sports today (Staked / Paid)", sportsWeek: "Sports 7d (Staked / Paid)",
    casinoToday: "Casino today — GGR", casinoWeek: "Casino 7d — GGR",
    activeGames: "Active casino rounds", noActiveGames: "No open Crash/Mines rounds.",
    freeze: "Freeze", unfreeze: "Unfreeze", reasonPh: "Reason (min 3 chars)",
    topUp: "Float top-up", amount: "Amount", notePh: "Note (optional)", sendTopUp: "Top up float",
    assignAgent: "Assign customer to agent", unassigned: "Unassigned", saveAssign: "Update assignment",
    exposure: "House sports exposure", awaiting: "Matches awaiting result", saveResult: "Save result", voidMatch: "Void match",
    resolve: "Mark resolved", noAlerts: "No open alerts.", checkLedger: "Check ledger integrity",
    integrityOk: "Ledger check passed: every wallet matches the ledger.",
    integrityBad: "Mismatch found in ledger.",
  },
  am: {
    customers: "ደንበኞች", activeAgents: "ንቁ ወኪሎች", openAlerts: "ክፍት ማንቂያዎች",
    custCoins: "የደንበኞች ሳንቲም", agentCoins: "የወኪሎች ሳንቲም", issued: "ጠቅላላ የተሰራጨ",
    pendDep: "በመጠባበቅ ላይ ያሉ ተቀማጮች", pendWd: "በመጠባበቅ ላይ ያሉ ክፍያዎች", openBets: "ክፍት የካሲኖ ውርርዶች",
    sportsToday: "ስፖርት ዛሬ (ውርርድ / ክፍያ)", sportsWeek: "ስፖርት 7 ቀን (ውርርድ / ክፍያ)",
    casinoToday: "ካሲኖ ዛሬ — የተጣራ ትርፍ", casinoWeek: "ካሲኖ 7 ቀን — የተጣራ ትርፍ",
    activeGames: "በሂደት ላይ ያሉ ጨዋታዎች", noActiveGames: "ምንም ክፍት ጨዋታ የለም።",
    freeze: "አግድ", unfreeze: "ፍቀድ", reasonPh: "ምክንያት (ቢያንስ 3 ፊደላት)",
    topUp: "የወኪል ሳንቲም ጨምር", amount: "መጠን", notePh: "ማስታወሻ (አማራጭ)", sendTopUp: "ሳንቲም ላክ",
    assignAgent: "ተጫዋችን ለወኪል መድብ", unassigned: "ያልተመደበ", saveAssign: "ምደባ አዘምን",
    exposure: "የስፖርት ስጋት መጠን", awaiting: "ውጤት የሚጠብቁ ግጥሚያዎች", saveResult: "ውጤት አስቀምጥ", voidMatch: "ግጥሚያ ሰርዝ",
    resolve: "ተፈትቷል በል", noAlerts: "ምንም ክፍት ማንቂያ የለም።", checkLedger: "የሂሳብ መዝገብ አረጋግጥ",
    integrityOk: "የሂሳብ መዝገብ ትክክል ነው፤ ሁሉም ቦርሳዎች ይመሳሰላሉ።",
    integrityBad: "በሂሳብ መዝገቡ ውስጥ ልዩነት ተገኝቷል።",
  },
};

function OverviewTab({ lang }: { lang: "en" | "am" }) {
  const { t } = useLang();
  const l = L[lang];
  const { d, err, reload } = useLoad("/sub-admin/overview");
  const active = useLoad("/sub-admin/games/active");
  if (err) return <StatusNotice tone="coral" message={err} />;
  if (!d) return <LoadingState message={t("loading")} />;
  const pl = (rows: any[]) => rows.map((r) => [
    t(r.game_id), r.rounds, fmt(r.staked), fmt(r.paid),
    <b key={r.game_id} className={Number(r.house_profit) >= 0 ? "ok" : "err"}>{fmt(r.house_profit)}</b>,
  ]);
  const sum = (rows: any[]) => rows.reduce((s, r) => s + Number(r.house_profit), 0);

  return (
    <>
      <div className="top" style={{ marginBottom: 8 }}>
        <span className="muted">{l.activeGames}: <b>{d.open_game_rounds ?? 0}</b></span>
        <button type="button" className="btn small ghost" onClick={() => { reload(); active.reload(); }}>{t("refresh")}</button>
      </div>
      <div className="stat-grid">
        <Stat label={l.customers} value={d.customers} tone="cyan" />
        <Stat label={l.activeAgents} value={d.agents} tone="emerald" />
        <Stat label={l.openAlerts} value={d.open_alerts} tone={Number(d.open_alerts) > 0 ? "coral" : "emerald"} />
        <Stat label={l.custCoins} value={fmt(d.customer_coins)} tone="gold" />
        <Stat label={l.agentCoins} value={fmt(d.agent_coins)} tone="cyan" />
        <Stat label={l.issued} value={fmt(d.total_issued)} tone="violet" />
        <Stat label={l.pendDep} value={d.pending_deposits} tone="gold" />
        <Stat label={l.pendWd} value={d.pending_withdrawals} tone="gold" />
        <Stat label={l.openBets} value={fmt(d.open_bets)} tone="violet" />
        <Stat label={l.sportsToday} value={`${fmt(d.sports_today_staked)} / ${fmt(d.sports_today_paid)}`} tone="cyan" />
        <Stat label={l.sportsWeek} value={`${fmt(d.sports_week_staked)} / ${fmt(d.sports_week_paid)}`} tone="cyan" />
      </div>

      {d.week?.length > 0 && (
        <div className="card">
          <MiniBarChart bars={d.week.map((r: any) => ({ label: r.game_id, value: Number(r.house_profit) }))} />
        </div>
      )}

      <h3>{l.casinoToday}: <span className={sum(d.today) >= 0 ? "ok" : "err"}>{fmt(sum(d.today))}</span></h3>
      <div className="card"><Table head={["Game", "Rounds", "Staked", "Paid", "GGR"]} rows={pl(d.today)} /></div>

      <h3>{l.casinoWeek}: <span className={sum(d.week) >= 0 ? "ok" : "err"}>{fmt(sum(d.week))}</span></h3>
      <div className="card"><Table head={["Game", "Rounds", "Staked", "Paid", "GGR"]} rows={pl(d.week)} /></div>

      <h3>{l.activeGames}</h3>
      <div className="card">
        {(active.d ?? []).length === 0 ? <EmptyState message={l.noActiveGames} /> : (
          <Table
            head={["Game", "Player", "Bet", "RTP", "Started"]}
            rows={(active.d ?? []).map((g: any) => [t(g.game_id), g.player, fmt(g.bet), `${g.rtp_used}%`, new Date(g.created_at).toLocaleTimeString()])}
          />
        )}
      </div>
    </>
  );
}

function AgentsTab({ lang }: { lang: "en" | "am" }) {
  const { t } = useLang();
  const l = L[lang];
  const { d, reload } = useLoad("/sub-admin/agents");
  const [activeAction, setActiveAction] = useState<{ id: string; mode: "freeze" | "unfreeze" | "topup"; name: string } | null>(null);
  const [reason, setReason] = useState("");
  const [topAmount, setTopAmount] = useState(5000);
  const [note, setNote] = useState("");
  const [idem, setIdem] = useState(() => newKey());
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async (fn: () => Promise<any>, okText: string) => {
    try {
      setMsg(null);
      await fn();
      setActiveAction(null);
      setReason("");
      setNote("");
      await reload();
      setMsg({ ok: true, text: okText });
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    }
  };

  return (
    <>
      {msg && <StatusNotice tone={msg.ok ? "emerald" : "coral"} message={msg.text} />}
      <div className="card">
        <Table
          head={["Agent", "Contact", "Status", "Coins", "Players", "Pending", "Actions"]}
          rows={(d ?? []).map((a: any) => [
            a.full_name,
            a.email ?? a.phone,
            <Badge key="s" s={a.status} />,
            fmt(a.balance),
            a.assigned_players ?? 0,
            `${a.pending_deposits} dep / ${a.pending_withdrawals} wd`,
            <div key="act" className="row-wrap">
              <button type="button" className="btn small" onClick={() => { setActiveAction({ id: a.id, mode: "topup", name: a.full_name }); setIdem(newKey()); }}>
                {l.topUp}
              </button>
              {a.status === "active" ? (
                <button type="button" className="btn small coral" onClick={() => { setActiveAction({ id: a.id, mode: "freeze", name: a.full_name }); setReason(""); }}>
                  {l.freeze}
                </button>
              ) : (
                <button type="button" className="btn small emerald" onClick={() => { setActiveAction({ id: a.id, mode: "unfreeze", name: a.full_name }); setReason(""); }}>
                  {l.unfreeze}
                </button>
              )}
            </div>,
          ])}
        />
      </div>

      {activeAction && (
        <div className="card">
          <b>{activeAction.name} — {activeAction.mode === "topup" ? l.topUp : activeAction.mode === "freeze" ? l.freeze : l.unfreeze}</b>
          {activeAction.mode === "topup" ? (
            <div style={{ marginTop: 8 }}>
              <input className="input" type="number" value={topAmount} onChange={(e) => setTopAmount(Number(e.target.value))} placeholder={l.amount} />
              <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={l.notePh} />
              <div className="grid2">
                <button
                  className="btn green"
                  onClick={() => run(async () => {
                    await post(`/sub-admin/agents/${activeAction.id}/top-up`, { amount: topAmount, idempotencyKey: idem, ...(note.trim() ? { note: note.trim() } : {}) });
                    setIdem(newKey());
                  }, l.sendTopUp + " OK")}
                >
                  {l.sendTopUp}
                </button>
                <button className="btn ghost" onClick={() => setActiveAction(null)}>{t("cancel")}</button>
              </div>
            </div>
          ) : (
            <div style={{ marginTop: 8 }}>
              <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={l.reasonPh} />
              <div className="grid2">
                <button
                  className={"btn " + (activeAction.mode === "freeze" ? "red" : "green")}
                  disabled={reason.trim().length < 3}
                  onClick={() => run(() => post(`/sub-admin/users/${activeAction.id}/${activeAction.mode}`, { reason: reason.trim() }), "Updated")}
                >
                  {t("confirm")}
                </button>
                <button className="btn ghost" onClick={() => setActiveAction(null)}>{t("cancel")}</button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}

function UsersTab({ lang }: { lang: "en" | "am" }) {
  const { t } = useLang();
  const l = L[lang];
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<any[]>([]);
  const agents = useLoad("/sub-admin/agents");
  const [target, setTarget] = useState<{ id: string; mode: "freeze" | "unfreeze" | "assign"; label: string; agentId: string } | null>(null);
  const [reason, setReason] = useState("");
  const [agentId, setAgentId] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const search = () => api("/sub-admin/users?q=" + encodeURIComponent(q)).then(setRows).catch((e) => setMsg({ ok: false, text: e.message }));
  useEffect(() => { search(); }, []);

  return (
    <>
      <div className="grid2" style={{ marginBottom: 10 }}>
        <input className="input" style={{ margin: 0 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Email / phone / name" />
        <button type="button" className="btn cyan" onClick={search}>{t("search")}</button>
      </div>
      {msg && <StatusNotice tone={msg.ok ? "emerald" : "coral"} message={msg.text} />}
      <div className="card">
        <Table
          head={["User", "Status", "Agent", "Coins", "Actions"]}
          rows={rows.map((u) => [
            u.email ?? u.phone ?? u.full_name,
            <Badge key="st" s={u.status} />,
            u.agent_name ?? l.unassigned,
            fmt(u.balance),
            <div key="ac" className="row-wrap">
              <button
                type="button"
                className={"btn small " + (u.status === "active" ? "coral" : "emerald")}
                onClick={() => { setTarget({ id: u.id, mode: u.status === "active" ? "freeze" : "unfreeze", label: u.email ?? u.phone, agentId: u.agent_id ?? "" }); setReason(""); }}
              >
                {u.status === "active" ? l.freeze : l.unfreeze}
              </button>
              <button
                type="button"
                className="btn small ghost"
                onClick={() => { setTarget({ id: u.id, mode: "assign", label: u.email ?? u.phone, agentId: u.agent_id ?? "" }); setAgentId(u.agent_id ?? ""); }}
              >
                {l.assignAgent}
              </button>
            </div>,
          ])}
        />
      </div>

      {target && (
        <div className="card">
          <b>{target.label}</b>
          {target.mode === "assign" ? (
            <div style={{ marginTop: 8 }}>
              <select className="input" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                <option value="">{l.unassigned}</option>
                {(agents.d ?? []).map((a: any) => <option key={a.id} value={a.id}>{a.full_name}</option>)}
              </select>
              <div className="grid2">
                <button
                  className="btn"
                  onClick={async () => {
                    try {
                      await post("/sub-admin/assign-agent", { customerId: target.id, agentId: agentId || null });
                      setTarget(null);
                      setMsg({ ok: true, text: l.saveAssign + " OK" });
                      search();
                    } catch (e: any) { setMsg({ ok: false, text: e.message }); }
                  }}
                >
                  {l.saveAssign}
                </button>
                <button className="btn ghost" onClick={() => setTarget(null)}>{t("cancel")}</button>
              </div>
            </div>
          ) : (
            <div style={{ marginTop: 8 }}>
              <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={l.reasonPh} />
              <div className="grid2">
                <button
                  className={"btn " + (target.mode === "freeze" ? "red" : "green")}
                  disabled={reason.trim().length < 3}
                  onClick={async () => {
                    try {
                      await post(`/sub-admin/users/${target.id}/${target.mode}`, { reason: reason.trim() });
                      setTarget(null);
                      setMsg({ ok: true, text: "Updated" });
                      search();
                    } catch (e: any) { setMsg({ ok: false, text: e.message }); }
                  }}
                >
                  {t("confirm")}
                </button>
                <button className="btn ghost" onClick={() => setTarget(null)}>{t("cancel")}</button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}

function SportsTab({ lang }: { lang: "en" | "am" }) {
  const l = L[lang];
  const ex = useLoad("/sub-admin/sports/exposure");
  const pend = useLoad("/sub-admin/sports/pending");
  const [score, setScore] = useState<Record<string, { h: string; a: string }>>({});
  const [voidingId, setVoidingId] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const run = async (fn: () => Promise<any>) => {
    try { setMsg(""); await fn(); await ex.reload(); await pend.reload(); } catch (e: any) { setMsg(e.message); }
  };

  return (
    <>
      {msg && <StatusNotice tone="coral" message={msg} />}
      <h3>{l.exposure}</h3>
      {ex.d && <p className="muted">Open bets: {ex.d.totals.open_bets} · Stakes: {fmt(ex.d.totals.open_stakes)}</p>}
      <div className="card">
        <Table
          head={["Match", "Pick", "Bets", "Max payout", "Action"]}
          rows={(ex.d?.rows ?? []).map((r: any) => [
            `${r.home} vs ${r.away}`,
            `${r.market} ${r.selection}${Number(r.line) ? " " + r.line : ""}`,
            r.bets,
            fmt(r.payout),
            <button key="s" type="button" className="btn small ghost" onClick={() => run(() => post(`/sub-admin/sports/events/${r.event_id}/suspend`, { suspended: !r.suspended }))}>
              {r.suspended ? "Resume" : "Suspend"}
            </button>,
          ])}
        />
      </div>

      <h3>{l.awaiting}</h3>
      {(pend.d ?? []).length === 0 && <div className="card"><EmptyState message="None." /></div>}
      {(pend.d ?? []).map((m: any) => {
        const sc = score[m.id] ?? { h: "", a: "" };
        return (
          <div key={m.id} className="card">
            <b>{m.home} vs {m.away}</b> <span className="muted">{new Date(m.commence_time).toLocaleString()}</span>
            <div className="grid2" style={{ marginTop: 8 }}>
              <input className="input" type="number" placeholder={m.home} value={sc.h} onChange={(e) => setScore({ ...score, [m.id]: { ...sc, h: e.target.value } })} />
              <input className="input" type="number" placeholder={m.away} value={sc.a} onChange={(e) => setScore({ ...score, [m.id]: { ...sc, a: e.target.value } })} />
            </div>
            <div className="grid2">
              <button type="button" className="btn emerald" onClick={() => run(() => post(`/sub-admin/sports/events/${m.id}/result`, { home: Number(sc.h), away: Number(sc.a) }))}>{l.saveResult}</button>
              <button type="button" className="btn coral" onClick={() => setVoidingId(m.id)}>{l.voidMatch}</button>
            </div>
            {voidingId === m.id && (
              <div className="inline-panel">
                <span className="muted">Refund all bets on this match?</span>
                <div className="grid2" style={{ marginTop: 6 }}>
                  <button type="button" className="btn small coral" onClick={() => { setVoidingId(null); run(() => post(`/sub-admin/sports/events/${m.id}/void`)); }}>Confirm</button>
                  <button type="button" className="btn small ghost" onClick={() => setVoidingId(null)}>Cancel</button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

function AlertsTab({ lang }: { lang: "en" | "am" }) {
  const { t } = useLang();
  const l = L[lang];
  const { d, reload } = useLoad("/sub-admin/alerts");
  if (!d) return <LoadingState message={t("loading")} />;
  return (
    <>
      {d.length === 0 && <div className="card"><EmptyState message={l.noAlerts} /></div>}
      {d.map((a: any) => (
        <div key={a.id} className="card">
          <b>{a.type}</b> <span className="muted">{new Date(a.created_at).toLocaleString()}</span>
          <pre style={{ whiteSpace: "pre-wrap", fontSize: 12 }}>{JSON.stringify(a.details, null, 2)}</pre>
          <button type="button" className="btn small" onClick={async () => { await post(`/sub-admin/alerts/${a.id}/resolve`); reload(); }}>{l.resolve}</button>
        </div>
      ))}
    </>
  );
}

function ReconciliationTab({ lang }: { lang: "en" | "am" }) {
  const l = L[lang];
  const [day, setDay] = useState(new Date().toISOString().slice(0, 10));
  const { d } = useLoad("/sub-admin/reconciliation?day=" + day, [day]);
  const [integrity, setIntegrity] = useState<{ ok: boolean; msg: string } | null>(null);
  const check = async () => {
    try {
      const r = await api("/sub-admin/integrity");
      setIntegrity({ ok: r.ok, msg: r.ok ? l.integrityOk : `${l.integrityBad} (${r.mismatches.length})` });
    } catch (e: any) {
      setIntegrity({ ok: false, msg: e.message });
    }
  };
  return (
    <>
      <div className="card">
        <div className="row-wrap">
          <button type="button" className="btn small cyan" onClick={check}>{l.checkLedger}</button>
        </div>
        {integrity && (
          <div style={{ marginTop: 10 }}>
            <StatusNotice tone={integrity.ok ? "emerald" : "coral"} message={integrity.msg} />
          </div>
        )}
      </div>
      <input className="input" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
      <div className="card">
        <Table
          head={["Agent", "Issued", "Deposits approved", "Withdrawals paid", "Float now"]}
          rows={(d ?? []).map((a: any) => [a.full_name ?? a.email ?? a.phone, fmt(a.issued), fmt(a.deposits_approved), fmt(a.withdrawals_paid), fmt(a.balance)])}
        />
      </div>
    </>
  );
}

export default function SubAdminDashboard() {
  const { t, lang } = useLang();
  const [tab, setTab] = useState("Overview");
  const tabs = [
    ["Overview", t("overview")],
    ["Monitor", lang === "en" ? "System Monitor" : "የስርዓት ክትትል"],
    ["Agents", t("agents")],
    ["Users", t("users")],
    ["Sports", t("sports")],
    ["Alerts", t("alerts")],
    ["Daily", t("reconciliation")],
    ["Support", tr(codeOf(lang), "s_title")],
  ] as const;

  return (
    <main className="wrap wide">
      <div className="top">
        <div className="row-wrap">
          <h1 style={{ margin: 0 }}>{t("subAdminDash")}</h1>
          <StatusBadge label={lang === "en" ? "Read-only" : "ለንባብ ብቻ"} tone="gold" />
        </div>
        <div className="row-wrap">
          <ThemeSwitch />
          <AccountProfileMenu />
        </div>
      </div>

      <div className="tabs">
        {tabs.map(([id, label]) => (
          <button key={id} className={"tab" + (tab === id ? " on" : "")} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      {tab === "Overview" && <OverviewTab lang={lang} />}
      {tab === "Monitor" && <AdminMonitorPanel />}
      {tab === "Agents" && <AgentsTab lang={lang} />}
      {tab === "Users" && <UsersTab lang={lang} />}
      {tab === "Sports" && <SportsTab lang={lang} />}
      {tab === "Alerts" && <AlertsTab lang={lang} />}
      {tab === "Daily" && <ReconciliationTab lang={lang} />}
      {tab === "Support" && <SupportInbox lang={lang} />}
    </main>
  );
}
