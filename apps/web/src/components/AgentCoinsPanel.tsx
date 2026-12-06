"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/firebase";
import { PAY_API } from "../lib/payApi";
import { fmt, post } from "../ui";

type Method = { id: number; kind: string; account_name: string; account_number: string; last4: string | null; active: boolean };
type Issue = { code: string; severity: "blocker" | "warning"; message: string };
type Coins = {
  readiness: { float: number; minFloat: number; level: string; issues: Issue[] } | null;
  today: { deposits: number; withdrawals: number };
  methods: Method[];
};

const KINDS = [
  { value: "telebirr", label: "Telebirr" },
  { value: "cbe", label: "CBE" },
];
const kindLabel = (k: string) => KINDS.find((x) => x.value === k)?.label ?? k.toUpperCase();
const patch = (p: string, b: object) => api(p, { method: "PATCH", body: JSON.stringify(b) });
const errText = (e: any, path: string) => `${e?.message || "Request failed"}${e?.status ? ` (${e.status} ${path})` : ""}`;

const CSS = `
.akc{color:#f8fafc;display:grid;gap:12px;font-size:15px;line-height:1.4}
.akc *{box-sizing:border-box;min-width:0}
.akc-card{background:#111827;border:1px solid #334155;border-radius:14px;padding:14px}
.akc-h{margin:0 0 8px;font-size:16px;font-weight:800;color:#f8fafc}
.akc-label{color:#cbd5e1;font-size:13px}
.akc-big{font-size:32px;font-weight:800;color:#f8fafc;letter-spacing:-.5px}
.akc-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:10px}
.akc-grid b{display:block;font-size:18px;color:#f8fafc}
.akc-pill{display:inline-block;border-radius:999px;padding:3px 10px;font-size:12px;font-weight:700;border:1px solid transparent}
.akc-ok{background:#064e3b;color:#a7f3d0;border-color:#10b981}
.akc-warn{background:#78350f;color:#fde68a;border-color:#f59e0b}
.akc-bad{background:#881337;color:#fecdd3;border-color:#f43f5e}
.akc-off{background:#1e293b;color:#cbd5e1;border-color:#475569}
.akc-banner{border-radius:12px;padding:10px 12px;font-weight:600;margin-top:10px}
.akc-row{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:10px 0;border-top:1px solid #1f2937}
.akc-last4{font-size:20px;font-weight:800;color:#fbbf24;letter-spacing:1px}
.akc-note{color:#cbd5e1;font-size:13px;margin:8px 0 0}
.akc input,.akc select{width:100%;min-height:44px;border-radius:10px;border:1px solid #475569;background:#0b1220;color:#f8fafc;padding:8px 12px;font-size:16px}
.akc input:focus,.akc select:focus{outline:2px solid #fbbf24;outline-offset:1px}
.akc label{display:grid;gap:4px;color:#cbd5e1;font-size:13px}
.akc-form{display:grid;gap:10px;margin-top:10px}
.akc-btn{min-height:44px;border-radius:10px;border:1px solid #fbbf24;background:#fbbf24;color:#111827;font-weight:800;padding:0 16px;font-size:15px;cursor:pointer}
.akc-btn[disabled]{opacity:.55;cursor:not-allowed}
.akc-ghost{background:transparent;color:#f8fafc;border-color:#64748b}
.akc-actions{display:flex;gap:8px;flex-wrap:wrap}
.akc-err{color:#fecdd3;background:#881337;border-radius:10px;padding:10px 12px;overflow-wrap:anywhere}
@media(max-width:640px){.akc-actions .akc-btn{flex:1}}
`;

export function AgentCoinsPanel() {
  const [data, setData] = useState<Coins | null>(null);
  const [err, setErr] = useState("");
  const [formErr, setFormErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [kind, setKind] = useState("telebirr");
  const [name, setName] = useState("");
  const [number, setNumber] = useState("");
  const [active, setActive] = useState(true);

  const path = `${PAY_API.agent}/coins`;
  const load = useCallback(async () => {
    try {
      setData(await api(path));
      setErr("");
    } catch (e: any) {
      setErr(errText(e, path));
    }
  }, [path]);
  useEffect(() => { load(); }, [load]);

  const reset = () => { setEditId(null); setKind("telebirr"); setName(""); setNumber(""); setActive(true); setFormErr(""); };

  async function save() {
    if (busy) return;
    setBusy(true);
    setFormErr("");
    try {
      if (editId) {
        await patch(`${PAY_API.agent}/methods/manage/${editId}`, { account_name: name, account_number: number, active });
      } else {
        await post(`${PAY_API.agent}/methods/manage`, { kind, account_name: name, account_number: number, active });
      }
      reset();
      await load();
    } catch (e: any) {
      setFormErr(e?.message || "Could not save");
    } finally {
      setBusy(false);
    }
  }

  async function toggle(m: Method) {
    if (busy) return;
    setBusy(true);
    try {
      await patch(`${PAY_API.agent}/methods/manage/${m.id}`, { active: !m.active });
      await load();
    } catch (e: any) {
      setFormErr(e?.message || "Could not update");
    } finally {
      setBusy(false);
    }
  }

  function edit(m: Method) {
    setEditId(m.id); setKind(m.kind); setName(m.account_name); setNumber(m.account_number); setActive(m.active); setFormErr("");
  }

  if (err) {
    return (
      <div className="akc"><style>{CSS}</style>
        <div className="akc-err" role="alert">{err}</div>
        <button type="button" className="akc-btn" onClick={load}>Try again</button>
      </div>
    );
  }
  if (!data) return <div className="akc"><style>{CSS}</style><div className="akc-card akc-label">Loading…</div></div>;

  const r = data.readiness;
  const float = r?.float ?? 0;
  const zero = float <= 0;
  const low = !zero && !!r && float < r.minFloat;

  return (
    <div className="akc">
      <style>{CSS}</style>

      <section className="akc-card" aria-label="Coin float">
        <div className="akc-label">Available coin float</div>
        <div className="akc-big">{fmt(float)} <span className="akc-label">coins</span></div>
        <div className="akc-grid">
          <div><span className="akc-label">Approved deposits today</span><b>{fmt(data.today.deposits)}</b></div>
          <div><span className="akc-label">Paid withdrawals today</span><b>{fmt(data.today.withdrawals)}</b></div>
        </div>
        {zero && (
          <div className="akc-banner akc-bad" role="alert">
            Your float is 0. Deposits cannot be released until the Super Admin issues you coins.
          </div>
        )}
        {low && (
          <div className="akc-banner akc-warn" role="status">
            Low float. Auto-release pauses for deposits bigger than your balance until the Super Admin issues more coins.
          </div>
        )}
        {r && r.issues.length > 0 && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
            {r.issues.map((i) => (
              <span key={i.code} className={`akc-pill ${i.severity === "blocker" ? "akc-bad" : "akc-warn"}`}>{i.message}</span>
            ))}
          </div>
        )}
        {r && r.issues.length === 0 && <div style={{ marginTop: 10 }}><span className="akc-pill akc-ok">Ready for live deposits</span></div>}
      </section>

      <section className="akc-card" aria-label="Receiving accounts">
        <h3 className="akc-h">My receiving accounts</h3>
        <p className="akc-note" style={{ marginTop: 0 }}>
          Customers must transfer to this exact account for automatic receipt approval.
        </p>

        {data.methods.length === 0 && <p className="akc-label">No account yet. Add your Telebirr or CBE account below.</p>}
        {data.methods.map((m) => (
          <div className="akc-row" key={m.id}>
            <div>
              <div><b>{kindLabel(m.kind)}</b> <span className={`akc-pill ${m.active ? "akc-ok" : "akc-off"}`}>{m.active ? "Active" : "Off"}</span></div>
              <div className="akc-label">{m.account_name}</div>
              <div className="akc-last4">••••{m.last4 ?? "????"}</div>
            </div>
            <div className="akc-actions">
              <button type="button" className="akc-btn akc-ghost" disabled={busy} onClick={() => edit(m)}>Edit</button>
              <button type="button" className="akc-btn akc-ghost" disabled={busy} onClick={() => toggle(m)}>{m.active ? "Turn off" : "Turn on"}</button>
            </div>
          </div>
        ))}

        <div className="akc-form">
          <h4 className="akc-h" style={{ margin: 0 }}>{editId ? "Edit account" : "Add account"}</h4>
          <label>Method
            <select value={kind} onChange={(e) => setKind(e.target.value)} disabled={!!editId}>
              {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </select>
          </label>
          <label>Account / phone number
            <input inputMode="numeric" autoComplete="off" value={number} onChange={(e) => setNumber(e.target.value)} placeholder={kind === "telebirr" ? "0912345678" : "1000123456789"} />
          </label>
          <label>Account holder name
            <input autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name shown to customers" />
          </label>
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input type="checkbox" style={{ width: 22, minHeight: 22 }} checked={active} onChange={(e) => setActive(e.target.checked)} />
            Active (customers can see it)
          </label>
          {number.replace(/\D/g, "").length >= 4 && (
            <div className="akc-label">Last 4 digits: <span className="akc-last4">••••{number.replace(/\D/g, "").slice(-4)}</span></div>
          )}
          {formErr && <div className="akc-err" role="alert">{formErr}</div>}
          <div className="akc-actions">
            <button type="button" className="akc-btn" disabled={busy || !name.trim() || !number.trim()} onClick={save}>
              {busy ? "Saving…" : editId ? "Save changes" : "Add account"}
            </button>
            {editId && <button type="button" className="akc-btn akc-ghost" disabled={busy} onClick={reset}>Cancel</button>}
          </div>
        </div>
      </section>
    </div>
  );
}

export default AgentCoinsPanel;
