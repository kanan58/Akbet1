"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/firebase";
import { PAY_API } from "../lib/payApi";
import { fmt, newKey, post } from "../ui";

type Method = { id: number; kind: string; account_name: string; account_number: string; last4: string | null; active: boolean };
type Agent = {
  id: string;
  full_name: string | null;
  email: string | null;
  status: string;
  balance: number;
  min_float: number;
  pending_deposits_amount: number;
  pending_withdrawals_amount: number;
  methods: Method[];
  active_methods: Method[];
  level: "ready" | "warning" | "blocked";
  ready_for_auto_verify: boolean;
  warnings: string[];
};
type Overview = {
  summary: {
    total_float: number; agents: number; ready: number; needs_setup: number;
    pending_deposits_amount: number; pending_withdrawals_amount: number; verifier_enabled: boolean;
  };
  agents: Agent[];
};
type LedgerRow = { id: string | number; created_at: string; amount: string | number; note: string | null; agent_email: string | null; agent_name: string | null; admin_email: string | null };

const KINDS = [
  { value: "telebirr", label: "Telebirr" },
  { value: "cbe", label: "CBE" },
];
const kindLabel = (k: string) => KINDS.find((x) => x.value === k)?.label ?? k.toUpperCase();
const patch = (p: string, b: object) => api(p, { method: "PATCH", body: JSON.stringify(b) });
const errText = (e: any, path: string) => `${e?.message || "Request failed"}${e?.status ? ` (${e.status} ${path})` : ""}`;
const when = (s: string) => { try { return new Date(s).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }); } catch { return s; } };

const CSS = `
.aka{color:#f8fafc;display:grid;gap:12px;font-size:15px;line-height:1.4}
.aka *{box-sizing:border-box;min-width:0}
.aka-card{background:#111827;border:1px solid #334155;border-radius:14px;padding:14px}
.aka-h{margin:0 0 8px;font-size:16px;font-weight:800;color:#f8fafc}
.aka-label{color:#cbd5e1;font-size:13px}
.aka-sum{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.aka-sum b{display:block;font-size:20px;color:#f8fafc}
.aka-pill{display:inline-block;border-radius:999px;padding:3px 10px;font-size:12px;font-weight:700;border:1px solid transparent;margin:2px 4px 2px 0}
.aka-ok{background:#064e3b;color:#a7f3d0;border-color:#10b981}
.aka-warn{background:#78350f;color:#fde68a;border-color:#f59e0b}
.aka-bad{background:#881337;color:#fecdd3;border-color:#f43f5e}
.aka-off{background:#1e293b;color:#cbd5e1;border-color:#475569}
.aka-top{display:flex;gap:10px;justify-content:space-between;align-items:flex-start;flex-wrap:wrap}
.aka-name{font-weight:800;overflow-wrap:anywhere}
.aka-float{font-size:24px;font-weight:800;color:#f8fafc}
.aka-last4{font-weight:800;color:#fbbf24}
.aka-row{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:8px 0;border-top:1px solid #1f2937}
.aka input,.aka select{width:100%;min-height:44px;border-radius:10px;border:1px solid #475569;background:#0b1220;color:#f8fafc;padding:8px 12px;font-size:16px}
.aka input:focus,.aka select:focus{outline:2px solid #fbbf24;outline-offset:1px}
.aka label{display:grid;gap:4px;color:#cbd5e1;font-size:13px}
.aka-form{display:grid;gap:10px;margin-top:10px}
.aka-btn{min-height:44px;border-radius:10px;border:1px solid #fbbf24;background:#fbbf24;color:#111827;font-weight:800;padding:0 16px;font-size:15px;cursor:pointer}
.aka-btn[disabled]{opacity:.55;cursor:not-allowed}
.aka-ghost{background:transparent;color:#f8fafc;border-color:#64748b}
.aka-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.aka-err{color:#fecdd3;background:#881337;border-radius:10px;padding:10px 12px;overflow-wrap:anywhere}
.aka-okmsg{color:#a7f3d0;background:#064e3b;border-radius:10px;padding:10px 12px}
.aka-modal{position:fixed;inset:0;background:rgba(2,6,23,.8);display:flex;align-items:flex-end;justify-content:center;z-index:50;padding:12px}
.aka-sheet{width:100%;max-width:440px;background:#111827;border:1px solid #475569;border-radius:16px;padding:16px;max-height:92vh;overflow:auto}
.aka-led{display:grid;grid-template-columns:1fr auto;gap:2px 10px;padding:8px 0;border-top:1px solid #1f2937}
@media(max-width:640px){.aka-actions .aka-btn{flex:1}}
@media(min-width:641px){.aka-modal{align-items:center}}
`;

function MethodsManager({ agent, onChanged }: { agent: Agent; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [editId, setEditId] = useState<number | null>(null);
  const [kind, setKind] = useState("telebirr");
  const [name, setName] = useState("");
  const [number, setNumber] = useState("");
  const base = `${PAY_API.ops}/agents/${agent.id}/methods/manage`;

  const reset = () => { setEditId(null); setKind("telebirr"); setName(""); setNumber(""); setErr(""); };
  async function run(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true); setErr("");
    try { await fn(); reset(); onChanged(); } catch (e: any) { setErr(e?.message || "Could not save"); } finally { setBusy(false); }
  }

  return (
    <div style={{ marginTop: 10 }}>
      {agent.methods.length === 0 && <div className="aka-label">No payment accounts yet.</div>}
      {agent.methods.map((m) => (
        <div className="aka-row" key={m.id}>
          <div>
            <b>{kindLabel(m.kind)}</b> <span className={`aka-pill ${m.active ? "aka-ok" : "aka-off"}`}>{m.active ? "Active" : "Off"}</span>
            <div className="aka-label">{m.account_name} · <span className="aka-last4">{m.account_number}</span></div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="aka-btn aka-ghost" disabled={busy} onClick={() => { setEditId(m.id); setKind(m.kind); setName(m.account_name); setNumber(m.account_number); setErr(""); }}>Edit</button>
            <button type="button" className="aka-btn aka-ghost" disabled={busy} onClick={() => run(() => patch(`${base}/${m.id}`, { active: !m.active }))}>{m.active ? "Turn off" : "Turn on"}</button>
          </div>
        </div>
      ))}
      <div className="aka-form">
        <b>{editId ? "Fix account" : "Add account for this agent"}</b>
        <label>Method
          <select value={kind} onChange={(e) => setKind(e.target.value)} disabled={!!editId}>
            {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
        </label>
        <label>Account / phone number
          <input inputMode="numeric" autoComplete="off" value={number} onChange={(e) => setNumber(e.target.value)} />
        </label>
        <label>Account holder name
          <input autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {err && <div className="aka-err" role="alert">{err}</div>}
        <div className="aka-actions" style={{ marginTop: 0 }}>
          <button type="button" className="aka-btn" disabled={busy || !name.trim() || !number.trim()}
            onClick={() => run(() => editId
              ? patch(`${base}/${editId}`, { account_name: name, account_number: number })
              : post(base, { kind, account_name: name, account_number: number }))}>
            {busy ? "Saving…" : editId ? "Save changes" : "Add account"}
          </button>
          {editId && <button type="button" className="aka-btn aka-ghost" disabled={busy} onClick={reset}>Cancel</button>}
        </div>
      </div>
    </div>
  );
}

export function AdminAgentCoins() {
  const [ov, setOv] = useState<Overview | null>(null);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [err, setErr] = useState("");
  const [issueFor, setIssueFor] = useState<Agent | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [issueErr, setIssueErr] = useState("");
  const [issueOk, setIssueOk] = useState("");
  const [openMethods, setOpenMethods] = useState<string | null>(null);
  const keyRef = useRef("");

  const load = useCallback(async () => {
    const p = `${PAY_API.ops}/agents-overview`;
    try {
      const [o, l] = await Promise.all([api(p), api(`${PAY_API.ops}/coin-ledger`)]);
      setOv(o); setLedger(Array.isArray(l) ? l : []); setErr("");
    } catch (e: any) { setErr(errText(e, p)); }
  }, []);
  useEffect(() => { load(); }, [load]);

  function openIssue(a: Agent) {
    keyRef.current = newKey(); // one key per opened form: a double tap cannot issue twice
    setIssueFor(a); setAmount(""); setNote(""); setIssueErr(""); setIssueOk("");
  }

  async function issue() {
    if (!issueFor || submitting) return;
    const n = Math.round(Number(amount) * 100) / 100;
    if (!(n > 0)) { setIssueErr("Enter an amount greater than 0"); return; }
    setSubmitting(true); setIssueErr(""); setIssueOk("");
    try {
      const r: any = await post(`${PAY_API.ops}/issue-coins`, {
        agentId: issueFor.id, amount: n, note: note.trim() || undefined, idempotencyKey: keyRef.current,
      });
      const bal = Number(r?.agentBalance);
      if (Number.isFinite(bal)) {
        setOv((cur) => cur && {
          ...cur,
          agents: cur.agents.map((a) => (a.id === issueFor.id ? { ...a, balance: bal } : a)),
        });
      }
      setIssueOk(r?.duplicate ? "Already issued. Balance is up to date." : `Issued ${fmt(n)} coins.`);
      keyRef.current = newKey();
      setAmount(""); setNote("");
      load();
    } catch (e: any) {
      setIssueErr(e?.message || "Could not issue coins");
    } finally { setSubmitting(false); }
  }

  if (err) {
    return (
      <div className="aka"><style>{CSS}</style>
        <div className="aka-err" role="alert">{err}</div>
        <button type="button" className="aka-btn" onClick={load}>Try again</button>
      </div>
    );
  }
  if (!ov) return <div className="aka"><style>{CSS}</style><div className="aka-card aka-label">Loading…</div></div>;

  const s = ov.summary;
  return (
    <div className="aka">
      <style>{CSS}</style>

      <section className="aka-card aka-sum" aria-label="Summary">
        <div><span className="aka-label">Total agent float</span><b>{fmt(s.total_float)}</b></div>
        <div><span className="aka-label">Ready / needs setup</span><b>{s.ready} / {s.needs_setup}</b></div>
        <div><span className="aka-label">Pending deposits</span><b>{fmt(s.pending_deposits_amount)}</b></div>
        <div><span className="aka-label">Pending withdrawals</span><b>{fmt(s.pending_withdrawals_amount)}</b></div>
        {!s.verifier_enabled && (
          <div style={{ gridColumn: "1 / -1" }}><span className="aka-pill aka-warn">Receipt verifier is not configured on the server</span></div>
        )}
      </section>

      {ov.agents.length === 0 && <div className="aka-card aka-label">No agents yet.</div>}

      {ov.agents.map((a) => (
        <section className="aka-card" key={a.id}>
          <div className="aka-top">
            <div>
              <div className="aka-name">{a.full_name || a.email || a.id.slice(0, 8)}</div>
              {a.full_name && a.email && <div className="aka-label">{a.email}</div>}
              <span className={`aka-pill ${a.status === "active" ? "aka-ok" : "aka-bad"}`}>{a.status}</span>
              <span className={`aka-pill ${a.ready_for_auto_verify ? "aka-ok" : a.level === "blocked" ? "aka-bad" : "aka-warn"}`}>
                {a.ready_for_auto_verify ? "Ready for auto-verify" : a.level === "blocked" ? "Needs setup" : "Check warnings"}
              </span>
            </div>
            <div style={{ textAlign: "right" }}>
              <div className="aka-label">Live coin float</div>
              <div className="aka-float">{fmt(a.balance)}</div>
            </div>
          </div>

          <div style={{ marginTop: 8 }}>
            {a.active_methods.map((m) => (
              <span key={m.id} className="aka-pill aka-ok">{kindLabel(m.kind)} ••••{m.last4 ?? "????"}</span>
            ))}
            {a.active_methods.length === 0 && <span className="aka-pill aka-bad">Missing Telebirr/CBE account</span>}
            {a.warnings.map((w) => (
              <span key={w} className={`aka-pill ${/disabled|Zero|No active|No account/.test(w) ? "aka-bad" : "aka-warn"}`}>{w}</span>
            ))}
          </div>

          <div className="aka-label" style={{ marginTop: 6 }}>
            Pending: deposits {fmt(a.pending_deposits_amount)} · withdrawals {fmt(a.pending_withdrawals_amount)}
          </div>

          <div className="aka-actions">
            <button type="button" className="aka-btn" onClick={() => openIssue(a)} disabled={a.status !== "active"}>Issue coins</button>
            <button type="button" className="aka-btn aka-ghost" onClick={() => setOpenMethods(openMethods === a.id ? null : a.id)}>
              {openMethods === a.id ? "Hide accounts" : "Payment accounts"}
            </button>
          </div>

          {openMethods === a.id && <MethodsManager agent={a} onChanged={load} />}
        </section>
      ))}

      <section className="aka-card" aria-label="Coin issuance ledger">
        <h3 className="aka-h">Recent coin issuance</h3>
        {ledger.length === 0 && <div className="aka-label">Nothing issued yet.</div>}
        {ledger.map((l) => (
          <div className="aka-led" key={l.id}>
            <div style={{ overflowWrap: "anywhere" }}><b>{l.agent_name || l.agent_email}</b>{l.note ? <span className="aka-label"> · {l.note}</span> : null}</div>
            <div style={{ textAlign: "right" }}><b>+{fmt(l.amount)}</b></div>
            <div className="aka-label">{when(l.created_at)}</div>
            <div className="aka-label" style={{ textAlign: "right", overflowWrap: "anywhere" }}>{l.admin_email ?? ""}</div>
          </div>
        ))}
      </section>

      {issueFor && (
        <div className="aka-modal" role="dialog" aria-modal="true" aria-label="Issue coins">
          <div className="aka-sheet">
            <h3 className="aka-h">Issue coins to {issueFor.full_name || issueFor.email}</h3>
            <div className="aka-label">Current float: {fmt(ov.agents.find((x) => x.id === issueFor.id)?.balance ?? issueFor.balance)}</div>
            <div className="aka-form">
              <label>Amount
                <input inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="e.g. 5000" />
              </label>
              <label>Note (optional)
                <input autoComplete="off" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
              </label>
              {issueErr && <div className="aka-err" role="alert">{issueErr}</div>}
              {issueOk && <div className="aka-okmsg" role="status">{issueOk}</div>}
              <div className="aka-actions" style={{ marginTop: 0 }}>
                <button type="button" className="aka-btn" disabled={submitting || !amount.trim()} onClick={issue}>
                  {submitting ? "Issuing…" : "Issue coins"}
                </button>
                <button type="button" className="aka-btn aka-ghost" disabled={submitting} onClick={() => setIssueFor(null)}>Close</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default AdminAgentCoins;
