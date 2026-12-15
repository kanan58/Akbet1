"use client";
import { useEffect, useState } from "react";
import { BrandMark } from "../BrandLogo";
import { api } from "../../lib/firebase";
import {
  Badge,
  EmptyState,
  LoadingState,
  MiniBarChart,
  Stat,
  StatusNotice,
  Table,
  ThemeSwitch,
  fmt,
  newKey,
  post,
  put,
  useLang,
} from "../../ui";
import AdminStaffCoinPanel from "../../admin/SuperAdminDashboard";
import { AdminAgentCoins } from "../AdminAgentCoins";
import AdminAgentCycles from "../AdminAgentCycles";
import { AdminCycleAlert, useCycleAlerts } from "../agentCycleKit";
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
    pendDep: "Pending deposits", pendWd: "Pending withdrawals", openBets: "Open bets",
    casinoToday: "Casino today — GGR", casinoWeek: "Casino 7d — GGR",
    createStaff: "Add agent or sub-admin", fullName: "Full name", email: "Login email",
    issueCoins: "Issue coins to agent", chooseAgent: "Choose agent", notePh: "Note (optional)",
    reasonPh: "Change reason (min 3 chars)", showRtp: "Show RTP",
    syncOdds: "Sync sports odds", settleSports: "Settle sports results",
    changeRole: "Change role", setEmail: "Set login email", assignAgent: "Assign agent",
    freeze: "Freeze", unfreeze: "Unfreeze", resolve: "Mark resolved",
    integrityOk: "Ledger check passed: every wallet matches the ledger.",
    integrityBad: "Mismatch found in ledger.",
    filterAction: "Filter by action", allActions: "All actions",
    noAlerts: "No open alerts.", saveResult: "Save result", voidMatch: "Void match",
  },
  am: {
    customers: "ደንበኞች", activeAgents: "ንቁ ወኪሎች", openAlerts: "ክፍት ማንቂያዎች",
    custCoins: "የደንበኞች ሳንቲም", agentCoins: "የወኪሎች ሳንቲም", issued: "ጠቅላላ የተሰራጨ",
    pendDep: "በመጠባበቅ ላይ ያሉ ተቀማጮች", pendWd: "በመጠባበቅ ላይ ያሉ ክፍያዎች", openBets: "ክፍት ውርርዶች",
    casinoToday: "ካሲኖ ዛሬ — የተጣራ ትርፍ", casinoWeek: "ካሲኖ 7 ቀን — የተጣራ ትርፍ",
    createStaff: "ወኪል ወይም ንዑስ አስተዳዳሪ ጨምር", fullName: "ሙሉ ስም", email: "የመግቢያ ኢሜይል",
    issueCoins: "ለወኪል ሳንቲም ስጥ", chooseAgent: "ወኪል ይምረጡ", notePh: "ማስታወሻ (አማራጭ)",
    reasonPh: "የለውጥ ምክንያት (ቢያንስ 3 ፊደላት)", showRtp: "RTP አሳይ",
    syncOdds: "የስፖርት ዕድሎችን አዘምን", settleSports: "የስፖርት ውጤቶችን አወራርድ",
    changeRole: "ሚና ቀይር", setEmail: "ኢሜይል ቀይር", assignAgent: "ወኪል መድብ",
    freeze: "አግድ", unfreeze: "ፍቀድ", resolve: "ተፈትቷል በል",
    integrityOk: "የሂሳብ መዝገብ ትክክል ነው፤ ሁሉም ቦርሳዎች ይመሳሰላሉ።",
    integrityBad: "በሂሳብ መዝገቡ ውስጥ ልዩነት ተገኝቷል።",
    filterAction: "በድርጊት አጣራ", allActions: "ሁሉም ድርጊቶች",
    noAlerts: "ምንም ክፍት ማንቂያ የለም።", saveResult: "ውጤት አስቀምጥ", voidMatch: "ግጥሚያ ሰርዝ",
  },
};

function OverviewTab({ lang }: { lang: "en" | "am" }) {
  const { t } = useLang();
  const l = L[lang];
  const { d, err, reload } = useLoad("/sub-admin/overview");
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
        <span className="muted">Sports 7d: <b>{fmt(d.sports_week_staked)} / {fmt(d.sports_week_paid)}</b></span>
        <button type="button" className="btn small ghost" onClick={reload}>{t("refresh")}</button>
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
    </>
  );
}

function UsersAndRolesTab({ lang }: { lang: "en" | "am" }) {
  const { t } = useLang();
  const l = L[lang];
  const [q, setQ] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [rows, setRows] = useState<any[]>([]);
  const [staff, setStaff] = useState({ fullName: "", email: "", role: "agent" });
  const [editing, setEditing] = useState<{ id: string; mode: "role" | "email" | "freeze" | "unfreeze"; label: string } | null>(null);
  const [newRole, setNewRole] = useState("customer");
  const [newEmail, setNewEmail] = useState("");
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const search = () =>
    api(`/super-admin/users?q=${encodeURIComponent(q)}&role=${encodeURIComponent(roleFilter)}`)
      .then(setRows)
      .catch((e) => setMsg({ ok: false, text: e.message }));
  useEffect(() => { search(); }, [roleFilter]);

  return (
    <>
      {msg && <StatusNotice tone={msg.ok ? "emerald" : "coral"} message={msg.text} />}
      <div className="grid3" style={{ marginBottom: 10 }}>
        <input className="input" style={{ margin: 0 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Email / phone / name" />
        <select className="input" style={{ margin: 0 }} value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
          <option value="">All roles</option>
          <option value="customer">customer</option>
          <option value="agent">agent</option>
          <option value="sub_admin">sub_admin</option>
          <option value="super_admin">super_admin</option>
        </select>
        <button type="button" className="btn cyan" onClick={search}>{t("search")}</button>
      </div>

      <div className="card">
        <Table
          head={["User", "Role", "Status", "Balance", "Actions"]}
          rows={rows.map((u) => [
            u.email ?? u.phone ?? u.full_name,
            <Badge key="r" s={u.role} />,
            <Badge key="s" s={u.status} />,
            fmt(u.balance),
            <div key="a" className="row-wrap">
              <button className="btn small" onClick={() => { setEditing({ id: u.id, mode: "role", label: u.email ?? u.phone }); setNewRole(u.role); setReason(""); }}>{l.changeRole}</button>
              <button className="btn small ghost" onClick={() => { setEditing({ id: u.id, mode: "email", label: u.email ?? u.phone }); setNewEmail(u.email ?? ""); }}>{l.setEmail}</button>
              {u.role !== "super_admin" && (
                <button
                  className={"btn small " + (u.status === "active" ? "red" : "green")}
                  onClick={() => { setEditing({ id: u.id, mode: u.status === "active" ? "freeze" : "unfreeze", label: u.email ?? u.phone }); setReason(""); }}
                >
                  {u.status === "active" ? l.freeze : l.unfreeze}
                </button>
              )}
            </div>,
          ])}
        />
      </div>

      {editing && (
        <div className="card">
          <b>{editing.label}</b>
          {editing.mode === "role" && (
            <div style={{ marginTop: 8 }}>
              <select className="input" value={newRole} onChange={(e) => setNewRole(e.target.value)}>
                <option value="customer">customer</option>
                <option value="agent">agent</option>
                <option value="sub_admin">sub_admin</option>
                <option value="super_admin">super_admin</option>
              </select>
              <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={l.reasonPh} />
              <div className="grid2">
                <button
                  className="btn"
                  onClick={async () => {
                    try {
                      await put(`/super-admin/users/${editing.id}/role`, { role: newRole, ...(reason.trim().length >= 3 ? { reason: reason.trim() } : {}) });
                      setEditing(null);
                      setMsg({ ok: true, text: "Role updated" });
                      search();
                    } catch (e: any) { setMsg({ ok: false, text: e.message }); }
                  }}
                >
                  {t("save")}
                </button>
                <button className="btn ghost" onClick={() => setEditing(null)}>{t("cancel")}</button>
              </div>
            </div>
          )}
          {editing.mode === "email" && (
            <div style={{ marginTop: 8 }}>
              <input className="input" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder={l.email} />
              <div className="grid2">
                <button
                  className="btn"
                  onClick={async () => {
                    try {
                      await put(`/super-admin/users/${editing.id}/email`, { email: newEmail });
                      setEditing(null);
                      setMsg({ ok: true, text: "Email updated" });
                      search();
                    } catch (e: any) { setMsg({ ok: false, text: e.message }); }
                  }}
                >
                  {t("save")}
                </button>
                <button className="btn ghost" onClick={() => setEditing(null)}>{t("cancel")}</button>
              </div>
            </div>
          )}
          {(editing.mode === "freeze" || editing.mode === "unfreeze") && (
            <div style={{ marginTop: 8 }}>
              <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={l.reasonPh} />
              <div className="grid2">
                <button
                  className={"btn " + (editing.mode === "freeze" ? "red" : "green")}
                  disabled={reason.trim().length < 3}
                  onClick={async () => {
                    try {
                      await post(`/sub-admin/users/${editing.id}/${editing.mode}`, { reason: reason.trim() });
                      setEditing(null);
                      setMsg({ ok: true, text: "Status updated" });
                      search();
                    } catch (e: any) { setMsg({ ok: false, text: e.message }); }
                  }}
                >
                  {t("confirm")}
                </button>
                <button className="btn ghost" onClick={() => setEditing(null)}>{t("cancel")}</button>
              </div>
            </div>
          )}
        </div>
      )}

      <h3>{l.createStaff}</h3>
      <div className="card">
        <input className="input" value={staff.fullName} onChange={(e) => setStaff({ ...staff, fullName: e.target.value })} placeholder={l.fullName} />
        <input className="input" type="email" value={staff.email} onChange={(e) => setStaff({ ...staff, email: e.target.value })} placeholder={l.email} />
        <select className="input" value={staff.role} onChange={(e) => setStaff({ ...staff, role: e.target.value })}>
          <option value="agent">Agent</option>
          <option value="sub_admin">Sub-admin</option>
        </select>
        <button
          className="btn block"
          onClick={async () => {
            try {
              await post("/super-admin/staff", staff);
              setStaff({ fullName: "", email: "", role: "agent" });
              setMsg({ ok: true, text: "Staff account prepared" });
              search();
            } catch (e: any) { setMsg({ ok: false, text: e.message }); }
          }}
        >
          {t("confirm")}
        </button>
      </div>
    </>
  );
}

function CoinsTab({ lang }: { lang: "en" | "am" }) {
  const { t } = useLang();
  const l = L[lang];
  const { d, reload } = useLoad("/sub-admin/agents");
  const [agentId, setAgentId] = useState("");
  const [amount, setAmount] = useState(10000);
  const [note, setNote] = useState("");
  const [key, setKey] = useState(() => newKey());
  const [confirming, setConfirming] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const agent = (d ?? []).find((a: any) => a.id === agentId);

  const issue = async () => {
    try {
      const r = await post("/super-admin/issue-coins", { agentId, amount, note: note || undefined, idempotencyKey: key });
      setMsg({ ok: true, t: `Done. New balance: ${fmt(r.agentBalance)}` });
      setKey(newKey());
      setConfirming(false);
      reload();
    } catch (e: any) { setMsg({ ok: false, t: e.message }); }
  };

  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>{l.issueCoins}</h3>
      <select className="input" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
        <option value="">{l.chooseAgent}</option>
        {(d ?? []).map((a: any) => <option key={a.id} value={a.id}>{a.full_name} ({fmt(a.balance)})</option>)}
      </select>
      <input className="input" type="number" value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
      <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={l.notePh} />
      {!confirming ? (
        <button className="btn block" disabled={!agentId || !(amount > 0)} onClick={() => setConfirming(true)}>{l.issueCoins}</button>
      ) : (
        <div className="inline-panel">
          <span>{l.issueCoins}: <b>{fmt(amount)}</b> → <b>{agent?.full_name}</b></span>
          <div className="grid2" style={{ marginTop: 8 }}>
            <button className="btn green" onClick={issue}>{t("confirm")}</button>
            <button className="btn ghost" onClick={() => setConfirming(false)}>{t("cancel")}</button>
          </div>
        </div>
      )}
      {msg && <div style={{ marginTop: 10 }}><StatusNotice tone={msg.ok ? "emerald" : "coral"} message={msg.t} /></div>}
    </div>
  );
}

function GamesTab({ lang }: { lang: "en" | "am" }) {
  const { t } = useLang();
  const l = L[lang];
  const { d, reload } = useLoad("/super-admin/games");
  const [drafts, setDrafts] = useState<Record<string, { rtp: number; showRtp: boolean; minBet: number; maxBet: number; reason: string }>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  if (!d) return <LoadingState message={t("loading")} />;
  const getDraft = (g: any) => drafts[g.game_id] ?? {
    rtp: Number(g.rtp),
    showRtp: !!g.show_rtp,
    minBet: Number(g.min_bet),
    maxBet: Number(g.max_bet),
    reason: "",
  };

  return (
    <>
      {msg && <StatusNotice tone={msg.ok ? "emerald" : "coral"} message={msg.text} />}
      {d.map((g: any) => {
        const dr = getDraft(g);
        const upd = (patch: Partial<typeof dr>) => setDrafts({ ...drafts, [g.game_id]: { ...dr, ...patch } });
        return (
          <div key={g.game_id} className="card">
            <div className="top" style={{ marginBottom: 8 }}>
              <b>{t(g.game_id)}</b>
              <label className="row" style={{ margin: 0 }}>
                <input type="checkbox" checked={dr.showRtp} onChange={(e) => upd({ showRtp: e.target.checked })} />
                <span className="muted">{l.showRtp}</span>
              </label>
            </div>
            <div className="grid3">
              <div><span className="muted">RTP %</span><input className="input compact" type="number" step="0.5" value={dr.rtp} onChange={(e) => upd({ rtp: Number(e.target.value) })} /></div>
              <div><span className="muted">Min bet</span><input className="input compact" type="number" value={dr.minBet} onChange={(e) => upd({ minBet: Number(e.target.value) })} /></div>
              <div><span className="muted">Max bet</span><input className="input compact" type="number" value={dr.maxBet} onChange={(e) => upd({ maxBet: Number(e.target.value) })} /></div>
            </div>
            <div className="grid2" style={{ marginTop: 6 }}>
              <input className="input compact" style={{ margin: 0 }} value={dr.reason} onChange={(e) => upd({ reason: e.target.value })} placeholder={l.reasonPh} />
              <button
                className="btn small"
                disabled={dr.reason.trim().length < 3}
                onClick={async () => {
                  try {
                    await put(`/super-admin/games/${g.game_id}`, { rtp: dr.rtp, showRtp: dr.showRtp, minBet: dr.minBet, maxBet: dr.maxBet, reason: dr.reason.trim() });
                    upd({ reason: "" });
                    setMsg({ ok: true, text: `${t(g.game_id)} saved` });
                    await reload();
                  } catch (e: any) { setMsg({ ok: false, text: e.message }); }
                }}
              >
                {t("save")}
              </button>
            </div>
            {g.reason && <p className="muted" style={{ marginBottom: 0 }}>Last change: {g.reason}</p>}
          </div>
        );
      })}
    </>
  );
}

function SportsTab({ lang }: { lang: "en" | "am" }) {
  const { t } = useLang();
  const l = L[lang];
  const ex = useLoad("/sub-admin/sports/exposure");
  const pend = useLoad("/sub-admin/sports/pending");
  const [score, setScore] = useState<Record<string, { h: string; a: string }>>({});
  const [voidingId, setVoidingId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<any>, okText?: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fn();
      await ex.reload();
      await pend.reload();
      if (okText) setMsg({ ok: true, text: `${okText}: ${JSON.stringify(res)}` });
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    }
    setBusy(false);
  };

  return (
    <>
      <div className="grid2" style={{ marginBottom: 12 }}>
        <button type="button" className="btn cyan" disabled={busy} onClick={() => run(() => post("/super-admin/sports/sync"), l.syncOdds)}>{l.syncOdds}</button>
        <button type="button" className="btn emerald" disabled={busy} onClick={() => run(() => post("/super-admin/sports/settle"), l.settleSports)}>{l.settleSports}</button>
      </div>
      {msg && <StatusNotice tone={msg.ok ? "emerald" : "coral"} message={msg.text} />}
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
              <button type="button" className="btn emerald" onClick={() => run(() => post(`/sub-admin/sports/events/${m.id}/result`, { home: Number(sc.h), away: Number(sc.a) }), "Settled")}>{l.saveResult}</button>
              <button type="button" className="btn coral" onClick={() => setVoidingId(m.id)}>{l.voidMatch}</button>
            </div>
            {voidingId === m.id && (
              <div className="inline-panel">
                <div className="grid2">
                  <button type="button" className="btn small coral" onClick={() => { setVoidingId(null); run(() => post(`/sub-admin/sports/events/${m.id}/void`), "Voided"); }}>{t("confirm")}</button>
                  <button type="button" className="btn small ghost" onClick={() => setVoidingId(null)}>{t("cancel")}</button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

function RiskTab({ lang }: { lang: "en" | "am" }) {
  const { t } = useLang();
  const l = L[lang];
  const { d, reload } = useLoad("/super-admin/risk");
  const [vals, setVals] = useState<Record<string, number>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!d) return <LoadingState message={t("loading")} />;
  return (
    <>
      {msg && <StatusNotice tone={msg.ok ? "emerald" : "coral"} message={msg.text} />}
      <div className="card">
        {d.map((r: any) => {
          const val = vals[r.key] ?? Number(r.value);
          const reason = reasons[r.key] ?? "";
          return (
            <div key={r.key} className="item">
              <b>{r.key}</b>
              <div className="row-wrap">
                <input className="input compact" style={{ width: 110, margin: 0 }} type="number" value={val} onChange={(e) => setVals({ ...vals, [r.key]: Number(e.target.value) })} />
                <input className="input compact" style={{ width: 150, margin: 0 }} value={reason} onChange={(e) => setReasons({ ...reasons, [r.key]: e.target.value })} placeholder={l.reasonPh} />
                <button
                  className="btn small"
                  disabled={reason.trim().length < 3}
                  onClick={async () => {
                    try {
                      await put("/super-admin/risk", { key: r.key, value: val, reason: reason.trim() });
                      setReasons({ ...reasons, [r.key]: "" });
                      setMsg({ ok: true, text: `${r.key} updated` });
                      await reload();
                    } catch (e: any) { setMsg({ ok: false, text: e.message }); }
                  }}
                >
                  {t("save")}
                </button>
              </div>
            </div>
          );
        })}
      </div>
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
  const { t } = useLang();
  const l = L[lang];
  const [day, setDay] = useState(new Date().toISOString().slice(0, 10));
  const { d, err, reload } = useLoad("/super-admin/reconciliation?day=" + day, [day]);
  if (err) return <StatusNotice tone="coral" message={err} />;
  if (!d) return <LoadingState message={t("loading")} />;
  return (
    <>
      <div className="top" style={{ marginBottom: 8 }}>
        <span className={d.integrityOk ? "ok" : "err"}><b>{d.integrityOk ? l.integrityOk : `${l.integrityBad} (${d.mismatches.length})`}</b></span>
        <button type="button" className="btn small ghost" onClick={reload}>{t("refresh")}</button>
      </div>
      <div className="stat-grid">
        <Stat label={l.custCoins} value={fmt(d.summary?.customer_balance)} tone="gold" />
        <Stat label={l.agentCoins} value={fmt(d.summary?.agent_balance)} tone="cyan" />
        <Stat label="Casino GGR" value={fmt(d.summary?.casino_ggr)} tone="emerald" />
        <Stat label="Sports GGR" value={fmt(d.summary?.sports_ggr)} tone="violet" />
      </div>
      <div className="card">
        <Table
          head={["Ledger type", "Count", "Total volume"]}
          rows={(d.ledgerByType ?? []).map((r: any) => [r.type, r.count, fmt(r.total)])}
        />
      </div>
      <input className="input" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
      <div className="card">
        <Table
          head={["Agent", "Issued", "Deposits approved", "Withdrawals paid", "Float now"]}
          rows={(d.agents ?? []).map((a: any) => [a.full_name ?? a.email ?? a.phone, fmt(a.issued), fmt(a.deposits_approved), fmt(a.withdrawals_paid), fmt(a.balance)])}
        />
      </div>
    </>
  );
}

function AuditLogsTab({ lang }: { lang: "en" | "am" }) {
  const { t } = useLang();
  const l = L[lang];
  const [action, setAction] = useState("");
  const { d, err, reload } = useLoad(`/super-admin/audit-logs?limit=100&action=${encodeURIComponent(action)}`, [action]);
  return (
    <>
      <div className="grid2" style={{ marginBottom: 10 }}>
        <input className="input" style={{ margin: 0 }} value={action} onChange={(e) => setAction(e.target.value)} placeholder={l.filterAction} />
        <button type="button" className="btn ghost" onClick={reload}>{t("refresh")}</button>
      </div>
      {err && <StatusNotice tone="coral" message={err} />}
      <div className="card">
        <Table
          head={["When", "Actor", "Role", "Action", "Target", "After"]}
          rows={(d ?? []).map((x: any) => [
            new Date(x.created_at).toLocaleString(),
            x.actor_label,
            <Badge key="r" s={x.actor_role} />,
            x.action,
            x.target_id ?? "—",
            x.after_state ? <code key="af" style={{ fontSize: 11 }}>{JSON.stringify(x.after_state).slice(0, 80)}</code> : "—",
          ])}
        />
      </div>
    </>
  );
}

export default function SuperAdminDashboard() {
  const { t, lang } = useLang();
  const [tab, setTab] = useState("Overview");
  const cycles = useCycleAlerts(tab); // re-checked on every tab change
  const flagged = cycles.locked + cycles.warn + cycles.near;
  const tabs = [
    ["Overview", t("overview")],
    ["StaffSlots", lang === "en" ? "Staff Slots & Coin Requests" : "የሰራተኛ ቦታዎች እና ሳንቲም"],
    ["AgentCoin", (lang === "en" ? "Agent Coin" : "የወኪል ሳንቲም") + (flagged ? ` (${flagged})` : "")],
    ["Users", t("users")],
    ["Coins", t("coins")],
    ["Games", t("games")],
    ["Sports", t("sports")],
    ["Risk", t("risk")],
    ["Alerts", t("alerts")],
    ["Reconciliation", t("reconciliation")],
    ["AuditLogs", t("auditLogs")],
  ] as const;

  return (
    <main className="wrap wide">
      <div className="top">
        <h1 className="brand-title"><BrandMark />{t("superAdminDash")}</h1>
        <div className="row-wrap">
          <ThemeSwitch />
          <AccountProfileMenu />
        </div>
      </div>
      {flagged > 0 && tab !== "AgentCoin" && <AdminCycleAlert locked={cycles.locked} warn={cycles.warn} near={cycles.near} onOpen={() => setTab("AgentCoin")} />}
      <div className="tabs">
        {tabs.map(([id, label]) => (
          <button key={id} className={"tab" + (tab === id ? " on" : "")} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      {tab === "Overview" && <OverviewTab lang={lang} />}
      {tab === "StaffSlots" && (
        <>
          <AdminAgentCoins />
          <AdminStaffCoinPanel />
        </>
      )}
      {tab === "AgentCoin" && <AdminAgentCycles onChanged={cycles.reload} />}
      {tab === "Users" && <UsersAndRolesTab lang={lang} />}
      {tab === "Coins" && <CoinsTab lang={lang} />}
      {tab === "Games" && <GamesTab lang={lang} />}
      {tab === "Sports" && <SportsTab lang={lang} />}
      {tab === "Risk" && <RiskTab lang={lang} />}
      {tab === "Alerts" && <AlertsTab lang={lang} />}
      {tab === "Reconciliation" && <ReconciliationTab lang={lang} />}
      {tab === "AuditLogs" && <AuditLogsTab lang={lang} />}
    </main>
  );
}
