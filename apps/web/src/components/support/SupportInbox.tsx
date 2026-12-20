"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../lib/firebase";
import { friendly } from "../../lib/authErrors";
import { usePoll } from "../../lib/usePoll";
import { botText, codeOf, tr, type Code } from "../../lib/supportI18n";
import "./support.css";

// Staff support inbox (agents, sub-admins, super admins) for deposit / withdrawal complaints.
// SECURITY: talks only to /support/staff/* . The server decides who may see a ticket (agents: their own customers' tickets or tickets they took;
// sub-admins / super admins: all) and what they may do; this screen only shows the buttons the server says are allowed (`can`).
// Internal notes are returned to staff only. NOTHING here changes a balance, a deposit or a withdrawal: those stay in the Queue / Wallet screens.

type Scope = "queue" | "mine" | "escalated" | "all";
type SRow = { id: number; category: string; status: string; summary: string; reference: string | null; amount: number | null; last_message_at: string; customer: string; mine: boolean; taken: boolean; awaiting: boolean; assigned_name: string | null };
type SMsg = { id: number; from: string; internal: boolean; body: string; botKey: string | null; meta: any; name: string | null; createdAt: string };
type Summary = { queue: number; mine: number; escalated: number; awaiting: number };
type Detail = { thread: any; can: { post: boolean; claim: boolean; assign?: boolean; statuses: string[] }; messages: SMsg[] };
type Assignee = { id: string; name: string };

const newKey = () => "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const timeOf = (iso: string) => { try { return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); } catch { return ""; } };
const dayOf = (iso: string) => { try { return new Date(iso).toLocaleDateString(); } catch { return ""; } };
const Pill = ({ code, status }: { code: Code; status: string }) => <span className={"sc-st st-" + status}>{tr(code, "st_" + status)}</span>;

function StaffThread({ code, id, onBack }: { code: Code; id: number; onBack: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [msgs, setMsgs] = useState<SMsg[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [internal, setInternal] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const after = useRef(0);
  const pend = useRef<{ key: string; body: string; internal: boolean } | null>(null);
  const bottom = useRef<HTMLDivElement | null>(null);
  const [assignees, setAssignees] = useState<Assignee[] | null>(null);
  const [pick, setPick] = useState(false);
  const haveD = useRef(false);
  const statusRef = useRef("");

  const refresh = useCallback(async () => {
    try {
      const r: Detail = await api(`/support/staff/threads/${id}?after=${after.current}`);
      haveD.current = true;
      statusRef.current = r.thread?.status ?? "";
      setD(r);
      setErr(null);
      if (r.messages.length) {
        after.current = Math.max(after.current, ...r.messages.map((m) => Number(m.id)));
        setMsgs((p) => { const seen = new Set(p.map((m) => m.id)); return [...p, ...r.messages.filter((m) => !seen.has(m.id))]; });
      }
      return r.messages.length > 0;
    } catch (e: any) {
      if (e?.status === 404) setErr(tr(code, "s_forbidden"));
      throw e;
    }
  }, [id, code]);
  // First load reads the ticket; after that the paged (50) messages call every 5-8 s while the page is visible (usePoll pauses when hidden / offline).
  const tick = useCallback(async () => {
    if (!haveD.current) return refresh();
    const r = await api(`/support/staff/threads/${id}/messages?after=${after.current}`);
    const fresh: SMsg[] = Array.isArray(r?.messages) ? r.messages : [];
    if (fresh.length) {
      after.current = Math.max(after.current, ...fresh.map((m) => Number(m.id)));
      setMsgs((p) => { const seen = new Set(p.map((m) => m.id)); return [...p, ...fresh.filter((m) => !seen.has(m.id))]; });
    }
    if (typeof r?.status === "string" && r.status !== statusRef.current) await refresh();
    return fresh.length > 0;
  }, [id, refresh]);
  usePoll(tick, { baseMs: 6000, maxMs: 8000 }, [id]);
  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [msgs.length]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null);
    try { await fn(); await refresh().catch(() => {}); } catch (e: any) { setErr(friendly(e, code === "am" ? "am" : "en")); } finally { setBusy(false); }
  };
  const send = () => {
    const body = draft.trim();
    if (!body || !d?.can.post) return;
    if (!pend.current || pend.current.body !== body || pend.current.internal !== internal) pend.current = { key: newKey(), body, internal };
    void run(async () => {
      await api(`/support/staff/threads/${id}/messages`, { method: "POST", body: JSON.stringify({ body, internal, clientKey: pend.current!.key }) });
      pend.current = null; setDraft("");
    });
  };
  const openAssign = () => {
    setPick((v) => !v);
    if (assignees === null) void api("/support/staff/assignees").then((r) => setAssignees(Array.isArray(r?.assignees) ? r.assignees : [])).catch(() => setAssignees([]));
  };
  const assignTo = (assigneeId: string) => void run(async () => {
    await api(`/support/staff/threads/${id}/assign`, { method: "PATCH", body: JSON.stringify({ assigneeId, note: note.trim() || undefined }) });
    setNote(""); setPick(false);
  });
  const claim = () => void run(() => api(`/support/staff/threads/${id}/claim`, { method: "POST", body: "{}" }));
  const setStatus = (status: string) => void run(async () => {
    await api(`/support/staff/threads/${id}/status`, { method: "PATCH", body: JSON.stringify({ status, note: note.trim() || undefined }) });
    setNote("");
  });

  const t = d?.thread;
  return (
    <div className="sc">
      <div className="sc-bar">
        <button type="button" className="btn small ghost" onClick={onBack}>{tr(code, "back")}</button>
        {t && <span className="sc-bar-t"><b>{tr(code, "ticket")} #{t.id}</b> <Pill code={code} status={t.status} /></span>}
        <button type="button" className="btn small ghost" onClick={() => void refresh().catch(() => {})}>{tr(code, "s_refresh")}</button>
      </div>
      <p className="sc-safe" role="note">{tr(code, "s_noMoney")}</p>
      {err && <p className="sc-err" role="alert">{err}</p>}
      {t && (
        <div className="sc-meta">
          <span><b>{tr(code, "cat_" + t.category)}</b>{t.reference ? ` · ${tr(code, "reference")}: ${t.reference}` : ""}{t.amount !== null ? ` · ${tr(code, "amount")}: ${t.amount}` : ""}</span>
          <span>{tr(code, "s_customer")}: {t.customer_name || t.customer_email || t.customer_phone || "-"}{t.customer_phone ? ` · ${t.customer_phone}` : ""}</span>
          <span>{tr(code, "s_agent")}: {t.agent_name || "-"} · {tr(code, "s_assigned")}: {t.assigned_name || tr(code, "s_unassigned")}</span>
          {t.linked && <span>{tr(code, "s_linkedStatus")}: {t.linked.kind} · <b>{t.linked.status}</b> · {t.linked.amount}</span>}
        </div>
      )}
      <div className="sc-msgs" aria-live="polite">
        {msgs.map((m) => {
          const staffMsg = m.from === "agent" || m.from === "sub_admin" || m.from === "super_admin";
          return (
            <div key={m.id} className={"sc-m " + (m.internal ? "note" : m.from === "customer" ? "bot" : staffMsg ? "me" : "bot")}>
              <span className="sc-who">
                {m.internal ? `${tr(code, "s_internalTag")} · ` : ""}
                {m.from === "bot" ? tr(code, "who_bot") : m.from === "customer" ? tr(code, "s_customer") : <><span className={"sc-role r-" + m.from}>{tr(code, m.from === "agent" ? "who_agent" : "who_" + m.from)}</span>{m.name || ""}</>}
              </span>
              <span className="sc-body">{m.from === "bot" ? botText(code, m.botKey, m.body, m.meta) : m.body}</span>
              <span className="sc-time">{timeOf(m.createdAt)}</span>
            </div>
          );
        })}
        <div ref={bottom} />
      </div>
      {d && (
        <div className="sc-in">
          {d.can.claim && <button type="button" className="btn small green" disabled={busy} onClick={claim}>{tr(code, "s_claim")}</button>}
          {d.can.post && (
            <>
              <label className="sc-toggle"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> {tr(code, "s_internal")}</label>
              {internal && <p className="sc-hint">{tr(code, "s_internalHint")}</p>}
              <textarea className="input" rows={3} maxLength={500} value={draft} placeholder={tr(code, internal ? "s_internal" : "s_reply")} aria-label={tr(code, internal ? "s_internal" : "s_reply")} onChange={(e) => setDraft(e.target.value)} />
              <button type="button" className="btn block green" disabled={busy || !draft.trim()} onClick={send}>{busy ? tr(code, "sending") : tr(code, internal ? "s_sendNote" : "s_sendReply")}</button>
            </>
          )}
          {err && <p className="sc-err sc-retry" role="alert">{err} <button type="button" className="btn small ghost" disabled={busy} onClick={() => void run(() => refresh())}>{tr(code, "tryAgain")}</button></p>}
          {d.can.assign && (
            <>
              <button type="button" className="btn small" disabled={busy} onClick={openAssign}>{tr(code, "s_assign")}</button>
              {pick && (
                <div className="sc-status" role="group" aria-label={tr(code, "s_assignPick")}>
                  {assignees === null && <span className="muted">…</span>}
                  {assignees && assignees.length === 0 && <span className="muted">{tr(code, "s_noAssignees")}</span>}
                  {(assignees ?? []).map((a) => <button key={a.id} type="button" className="chip" disabled={busy} onClick={() => assignTo(a.id)}>{a.name}</button>)}
                </div>
              )}
            </>
          )}
          {d.can.statuses.includes("RESOLVED") && <button type="button" className="btn small" disabled={busy} onClick={() => setStatus("RESOLVED")}>{tr(code, "s_close")}</button>}
          {d.can.statuses.length > 0 && (
            <>
              <p className="sc-hint">{tr(code, "s_setStatus")}</p>
              <textarea className="input" rows={2} maxLength={1000} value={note} placeholder={tr(code, "s_noteOptional")} aria-label={tr(code, "s_noteOptional")} onChange={(e) => setNote(e.target.value)} />
              <div className="sc-status">
                {d.can.statuses.map((s) => <button key={s} type="button" className="chip" disabled={busy} onClick={() => setStatus(s)}>{tr(code, "st_" + s)}</button>)}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default function SupportInbox({ lang }: { lang: string }) {
  const code = codeOf(lang);
  const [scope, setScope] = useState<Scope>("queue");
  const [open, setOpen] = useState<number | null>(null);
  const [rows, setRows] = useState<SRow[] | null>(null);
  const [sum, setSum] = useState<Summary | null>(null);
  const [err, setErr] = useState(false);
  const sig = useRef("");
  useEffect(() => { setRows(null); sig.current = ""; }, [scope]);
  const load = useCallback(async () => {
    try {
      const [s, l] = await Promise.all([api("/support/staff/summary"), api(`/support/staff/threads?scope=${scope}`)]);
      setSum(s);
      const next: SRow[] = Array.isArray(l?.threads) ? l.threads : [];
      const g = JSON.stringify([s, next.map((r) => [r.id, r.status, r.awaiting, r.last_message_at, r.assigned_name])]);
      const changed = g !== sig.current;
      sig.current = g;
      setRows(next);
      setErr(false);
      return changed;
    } catch (e) {
      setErr(true);
      throw e;
    }
  }, [scope]);
  usePoll(load, { baseMs: 15000, maxMs: 90000, enabled: open === null }, [scope]);

  if (open !== null) return <StaffThread code={code} id={open} onBack={() => { setOpen(null); sig.current = ""; }} />;
  const tabs: [Scope, string][] = [["queue", "s_queue"], ["mine", "s_mine"], ["escalated", "s_escalated"], ["all", "s_all"]];
  return (
    <div className="sc">
      <h3>{tr(code, "s_title")}</h3>
      {sum && (
        <div className="sc-counts">
          <div><b>{sum.queue}</b>{tr(code, "s_queue")}</div>
          <div><b>{sum.mine}</b>{tr(code, "s_mine")}</div>
          <div><b>{sum.escalated}</b>{tr(code, "s_escalated")}</div>
          <div><b>{sum.awaiting}</b>{tr(code, "s_awaiting")}</div>
        </div>
      )}
      <div className="sc-tabs">
        {tabs.map(([k, l]) => <button key={k} type="button" className={"tab" + (scope === k ? " on" : "")} onClick={() => setScope(k)}>{tr(code, l)}</button>)}
      </div>
      {err && rows === null && <div className="sc-err" role="alert">{tr(code, "loadFail")} <button type="button" className="btn small ghost" onClick={() => void load().catch(() => {})}>{tr(code, "tryAgain")}</button></div>}
      {rows === null && !err && <p className="muted">…</p>}
      {rows && rows.length === 0 && <p className="muted">{tr(code, "s_none")}</p>}
      <ul className="sc-list">
        {(rows ?? []).map((r) => (
          <li key={r.id}>
            <button type="button" className="sc-row" onClick={() => setOpen(r.id)}>
              <span className="sc-row-top"><b>{tr(code, "cat_" + r.category)}</b><Pill code={code} status={r.status} /></span>
              <span className="sc-row-sum">{r.customer} — {r.summary}</span>
              <span className="sc-row-meta">
                #{r.id} · {dayOf(r.last_message_at)} {timeOf(r.last_message_at)}{r.reference ? ` · ${r.reference}` : ""}{r.amount !== null ? ` · ${r.amount}` : ""}
                {r.awaiting && <i className="sc-new">{tr(code, "s_awaiting")}</i>}
                {r.mine ? <i className="sc-new">{tr(code, "s_mine")}</i> : r.taken ? <span>{r.assigned_name}</span> : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
