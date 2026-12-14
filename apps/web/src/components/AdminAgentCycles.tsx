"use client";
// Super Admin -> "Agent Coin": list of agents (cycle total, 5% commission total, 40,000 / 50,000 badges); tap an agent for details.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/firebase";
import { friendly } from "../lib/authErrors";
import { fmt, newKey, post, useLang } from "../ui";
import { AcyStyle, CycleBar, L, LedgerView, StatusBadge, statusOf, useLedger } from "./agentCycleKit";

type AgentRow = {
  agentId: string; fullName: string | null; email: string | null; phone: string | null; userStatus: string;
  cycle: { cycleNo: number; cycleAccumulated: string; lifetimeCommissionTotal: string; alert40kTriggered: boolean; isLocked50k: boolean };
};
type Listing = { summary: { agents: number; locked50k: number; alert40k: number }; agents: AgentRow[] };

const BASE = "/super-admin/agent-cycles";
const nameOf = (a: AgentRow) => a.fullName || a.email || a.phone || a.agentId.slice(0, 8);

function Detail({ agent, onBack, onChanged }: { agent: AgentRow; onBack: () => void; onChanged: () => void }) {
  const { lang } = useLang();
  const l = L[lang];
  const ledger = useLedger(`${BASE}/${agent.agentId}/commission`);
  const [ask, setAsk] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const key = useRef(newKey());   // one key per settle attempt: a double tap or a retry can never settle twice

  const settleable = Number(ledger.data?.currentCycle.commissionTotal ?? 0) > 0;

  const settle = async () => {
    if (busy) return;
    setBusy(true); setMsg(null);
    try {
      await post(`${BASE}/${agent.agentId}/settle`, { idempotencyKey: key.current, note: note.trim() || undefined });
      key.current = newKey();
      setAsk(false); setNote(""); setMsg({ ok: true, text: l.settled });
      await ledger.load(); onChanged();
    } catch (e: any) {
      setMsg({ ok: false, text: friendly(e, lang) });
    }
    setBusy(false);
  };

  return (
    <section className="acy" aria-label={nameOf(agent)}>
      <AcyStyle />
      <div><button type="button" className="acy-btn acy-ghost" onClick={onBack}>{l.back}</button></div>
      <div>
        <h2 className="acy-h" style={{ margin: 0, overflowWrap: "anywhere" }}>{nameOf(agent)}</h2>
        <p className="acy-sub" style={{ overflowWrap: "anywhere" }}>{[agent.email, agent.phone].filter(Boolean).join(" · ")}</p>
      </div>
      {msg && <div className={msg.ok ? "acy-banner acy-b-ok" : "acy-e"} role={msg.ok ? "status" : "alert"}>{msg.text}</div>}
      <LedgerView ledger={ledger} staff />
      {settleable ? (
        <div className="acy-card">
          {!ask ? (
            <button type="button" className="acy-btn" disabled={busy || ledger.state === "loading"} onClick={() => setAsk(true)}>{l.settle}</button>
          ) : (
            <div style={{ display: "grid", gap: 8 }}>
              <p style={{ margin: 0 }}>{l.settleAsk}</p>
              <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder={l.settleNote} aria-label={l.settleNote} />
              <div className="acy-actions">
                <button type="button" className="acy-btn acy-danger" disabled={busy} onClick={settle}>{busy ? l.loading : l.confirm}</button>
                <button type="button" className="acy-btn acy-ghost" disabled={busy} onClick={() => setAsk(false)}>{l.cancel}</button>
              </div>
            </div>
          )}
        </div>
      ) : ledger.data && <p className="acy-sub">{l.nothing}</p>}
    </section>
  );
}

export default function AdminAgentCycles({ onChanged }: { onChanged?: () => void }) {
  const { lang } = useLang();
  const l = L[lang];
  const [data, setData] = useState<Listing | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState("loading"); setErr("");
    try { setData(await api(BASE)); setState("ready"); }
    catch (e: any) { setErr(friendly(e, lang)); setState("error"); }
  }, [lang]);
  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!data) return [];
    return t ? data.agents.filter((a) => [a.fullName, a.email, a.phone].some((x) => (x ?? "").toLowerCase().includes(t))) : data.agents;
  }, [data, q]);

  const current = open && data ? data.agents.find((a) => a.agentId === open) : null;
  if (current) return <Detail agent={current} onBack={() => setOpen(null)} onChanged={() => { load(); onChanged?.(); }} />;

  return (
    <section className="acy" aria-label={l.title}>
      <AcyStyle />
      <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
        <div><h2 className="acy-h" style={{ margin: 0 }}>{l.title} · {l.agents}</h2><p className="acy-sub">{l.tapHint}</p></div>
        <button type="button" className="acy-btn acy-ghost" onClick={load}>{l.refresh}</button>
      </div>
      {data && (
        <div className="acy-chips">
          <span className="acy-badge acy-b-locked">{l.l50}: {data.summary.locked50k}</span>
          <span className="acy-badge acy-b-warn">{l.w40}: {data.summary.alert40k}</span>
          <span className="acy-badge acy-b-ok">{l.agents}: {data.summary.agents}</span>
        </div>
      )}
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={l.search} aria-label={l.search} />
      {state === "loading" && !data && <p className="acy-sub" role="status">{l.loading}</p>}
      {state === "error" && (
        <div className="acy-card"><div className="acy-e" role="alert">{err}</div><p><button type="button" className="acy-btn" onClick={load}>{l.retry}</button></p></div>
      )}
      {state === "ready" && data && shown.length === 0 && <p className="acy-sub">{data.agents.length === 0 ? l.noAgents : l.noMatch}</p>}
      {shown.map((a) => {
        const total = Number(a.cycle.cycleAccumulated);
        const s = statusOf(total, a.cycle.alert40kTriggered, a.cycle.isLocked50k);
        return (
          <button type="button" className="acy-agent" key={a.agentId} onClick={() => setOpen(a.agentId)}>
            <span style={{ fontWeight: 800, overflowWrap: "anywhere" }}>{nameOf(a)}</span>
            <StatusBadge s={s} lang={lang} />
            <span className="acy-small" style={{ gridColumn: "1 / -1" }}>
              {l.cycleTotal} {a.cycle.cycleNo}: <b>{fmt(total)}</b> / {fmt(50000)} · {l.lifetime}: <b>{fmt(a.cycle.lifetimeCommissionTotal)}</b>
            </span>
            <span style={{ gridColumn: "1 / -1" }}><CycleBar total={total} status={s} label={`${fmt(total)} / 50,000`} /></span>
          </button>
        );
      })}
    </section>
  );
}
