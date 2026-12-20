"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../lib/firebase";
import { friendly } from "../../lib/authErrors";
import { usePoll } from "../../lib/usePoll";
import { ASKS, CATS, QUICK_CODES, botText, codeOf, errorText, normalizeReference, parseAmount, quickLabel, tr, type Cat, type Code } from "../../lib/supportI18n";
import "./support.css";

// Customer support chat: customer <-> intake bot <-> agent / sub-admin, for deposit and withdrawal problems.
// SECURITY: this screen only talks to /support/my/* (customers only, every query scoped to the caller's own tickets).
// It never calls a wallet, deposit or withdrawal endpoint: chat text can not move money.
// 2G / EDGE: no images, no websockets. Polling pauses while the page is hidden or offline and slows down when quiet or failing.

type Row = { id: number; category: Cat; status: string; reference: string | null; amount: number | null; summary: string; created_at: string; last_message_at: string; unread: number };
type Linked = { kind: string; status: string; amount: number; created_at: string } | null;
type Msg = { id: number; from: "customer" | "bot" | "agent" | "support"; body: string; botKey: string | null; meta: any; createdAt: string };
type Thread = Row & { linked: Linked };

const newKey = () => "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const timeOf = (iso: string) => { try { return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); } catch { return ""; } };
const dayOf = (iso: string) => { try { return new Date(iso).toLocaleDateString(); } catch { return ""; } };
const useOnline = () => {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const f = () => setOn(navigator.onLine !== false);
    f();
    window.addEventListener("online", f);
    window.addEventListener("offline", f);
    return () => { window.removeEventListener("online", f); window.removeEventListener("offline", f); };
  }, []);
  return on;
};

function StatusPill({ code, status }: { code: Code; status: string }) {
  return <span className={"sc-st st-" + status}>{tr(code, "st_" + status)}</span>;
}

// ---------------------------------------------------------------- ticket list
function ThreadList({ code, onOpen, onNew }: { code: Code; onOpen: (id: number) => void; onNew: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState(false);
  const sig = useRef("");
  const online = useOnline();
  const load = useCallback(async () => {
    try {
      const d = await api("/support/my/threads");
      const next: Row[] = Array.isArray(d?.threads) ? d.threads : [];
      const s = JSON.stringify(next.map((r) => [r.id, r.status, r.unread, r.last_message_at]));
      const changed = s !== sig.current;
      sig.current = s;
      setRows(next);
      setErr(false);
      return changed;
    } catch (e) {
      setErr(true);
      throw e;
    }
  }, []);
  usePoll(load, { baseMs: 20000, maxMs: 90000 });
  return (
    <div className="sc">
      <p className="sc-safe" role="note">{tr(code, "safetyNote")}</p>
      <button type="button" className="btn block green" onClick={onNew}>{tr(code, "newTicket")}</button>
      {!online && <p className="sc-off" role="status">{tr(code, "offline")}</p>}
      <h3>{tr(code, "myTickets")}</h3>
      {rows === null && !err && <p className="muted">…</p>}
      {err && rows === null && (
        <div className="sc-err" role="alert">{tr(code, "loadFail")} <button type="button" className="btn small ghost" onClick={() => void load().catch(() => {})}>{tr(code, "tryAgain")}</button></div>
      )}
      {rows && rows.length === 0 && <p className="muted">{tr(code, "noTickets")}</p>}
      <ul className="sc-list">
        {(rows ?? []).map((r) => (
          <li key={r.id}>
            <button type="button" className="sc-row" onClick={() => onOpen(r.id)}>
              <span className="sc-row-top">
                <b>{tr(code, "cat_" + r.category)}</b>
                <StatusPill code={code} status={r.status} />
              </span>
              <span className="sc-row-sum">{r.summary}</span>
              <span className="sc-row-meta">
                #{r.id} · {dayOf(r.last_message_at)} {timeOf(r.last_message_at)}
                {r.unread > 0 && <i className="sc-new">{r.unread} {tr(code, "unread")}</i>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- guided intake (the bot's first step)
type Answers = { category?: Cat; quick?: string; ref?: string; amount?: string; text?: string };
const ORDER: (keyof Answers)[] = ["text", "amount", "ref", "quick", "category"];

function Intake({ code, lang, onCancel, onCreated }: { code: Code; lang: Code; onCancel: () => void; onCreated: (id: number) => void }) {
  const [a, setA] = useState<Answers>({});
  const [input, setInput] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey()); // one key per intake: a retry after a lost answer can never create a second ticket
  const cat = a.category;
  const asks = cat ? ASKS[cat] : null;
  const step: "category" | "quick" | "ref" | "amount" | "summary" =
    !cat ? "category" : a.quick === undefined ? "quick" : asks!.reference && a.ref === undefined ? "ref" : asks!.amount && a.amount === undefined ? "amount" : "summary";
  const needText = a.quick === "own" || a.quick === undefined;

  const undo = () => {
    setErr(null); setInput("");
    setA((p) => { const n = { ...p }; for (const k of ORDER) if (n[k] !== undefined) { delete n[k]; break; } return n; });
  };
  const submitRef = (skip: boolean) => {
    if (skip) { setA((p) => ({ ...p, ref: "" })); setErr(null); setInput(""); return; }
    const r = normalizeReference(input);
    if (!r) { setErr(tr(code, "badRef")); return; }
    setA((p) => ({ ...p, ref: r })); setErr(null); setInput("");
  };
  const submitAmount = (skip: boolean) => {
    if (skip) { setA((p) => ({ ...p, amount: "" })); setErr(null); setInput(""); return; }
    const n = parseAmount(input);
    if (n === null) { setErr(tr(code, "badAmount")); return; }
    setA((p) => ({ ...p, amount: String(n) })); setErr(null); setInput("");
  };
  const submit = async () => {
    const text = (a.text ?? input).trim();
    if (needText && !text) { setErr(tr(code, "summaryRequired")); return; }
    setBusy(true); setErr(null);
    try {
      const d = await api("/support/my/threads", {
        method: "POST",
        body: JSON.stringify({
          category: a.category,
          reference: a.ref || null,
          amount: a.amount || null,
          quickCode: a.quick && a.quick !== "own" ? a.quick : null,
          summary: text || null,
          lang,
          idempotencyKey: key.current,
        }),
      });
      const id = Number(d?.thread?.id);
      if (Number.isSafeInteger(id)) onCreated(id);
      else setErr(tr(code, "fail"));
    } catch (e: any) {
      setErr(errorText(code, e, friendly(e, code === "am" ? "am" : "en") || tr(code, "fail")));
    } finally {
      setBusy(false);
    }
  };

  const bubbles: { me: boolean; text: string }[] = [{ me: false, text: tr(code, "askCategory") }];
  if (cat) {
    bubbles.push({ me: true, text: tr(code, "cat_" + cat) }, { me: false, text: tr(code, "askQuick") });
    if (a.quick !== undefined) {
      bubbles.push({ me: true, text: a.quick === "own" ? tr(code, "ownWords") : quickLabel(code, a.quick) });
      if (asks!.reference) bubbles.push({ me: false, text: tr(code, "askRef") });
      if (asks!.reference && a.ref !== undefined) bubbles.push({ me: true, text: a.ref || tr(code, "skip") });
      if (asks!.amount && (!asks!.reference || a.ref !== undefined)) bubbles.push({ me: false, text: tr(code, "askAmount") });
      if (asks!.amount && a.amount !== undefined) bubbles.push({ me: true, text: a.amount || tr(code, "skip") });
      if (step === "summary") bubbles.push({ me: false, text: needText ? tr(code, "askSummary") : tr(code, "askMore") });
    }
  }

  return (
    <div className="sc">
      <div className="sc-bar">
        <button type="button" className="btn small ghost" onClick={Object.keys(a).length ? undo : onCancel}>{tr(code, "back")}</button>
        {Object.keys(a).length > 0 && <button type="button" className="btn small ghost" onClick={() => { setA({}); setInput(""); setErr(null); }}>{tr(code, "startOver")}</button>}
      </div>
      <div className="sc-msgs" aria-live="polite">
        {bubbles.map((b, i) => (
          <div key={i} className={"sc-m " + (b.me ? "me" : "bot")}>
            {!b.me && <span className="sc-who">{tr(code, "who_bot")}</span>}
            {b.text}
          </div>
        ))}
      </div>
      <div className="sc-in">
        {step === "category" && (
          <div className="sc-chips">
            {CATS.map((c) => <button key={c} type="button" className="chip" onClick={() => { setA({ category: c }); setErr(null); }}>{tr(code, "cat_" + c)}</button>)}
          </div>
        )}
        {step === "quick" && cat && (
          <div className="sc-chips">
            {QUICK_CODES[cat].map((q) => <button key={q} type="button" className="chip" onClick={() => { setA((p) => ({ ...p, quick: q })); setErr(null); }}>{quickLabel(code, q)}</button>)}
            <button type="button" className="chip" onClick={() => { setA((p) => ({ ...p, quick: "own" })); setErr(null); }}>{tr(code, "ownWords")}</button>
          </div>
        )}
        {(step === "ref" || step === "amount") && (
          <div className="sc-field">
            <input
              className="input"
              value={input}
              inputMode={step === "amount" ? "decimal" : "text"}
              maxLength={step === "amount" ? 14 : 80}
              placeholder={tr(code, step === "ref" ? "refPlaceholder" : "amtPlaceholder")}
              aria-label={tr(code, step === "ref" ? "refPlaceholder" : "amtPlaceholder")}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") (step === "ref" ? submitRef : submitAmount)(false); }}
            />
            <div className="sc-chips">
              <button type="button" className="btn small green" onClick={() => (step === "ref" ? submitRef : submitAmount)(false)}>{tr(code, "next")}</button>
              <button type="button" className="chip" onClick={() => (step === "ref" ? submitRef : submitAmount)(true)}>{tr(code, "skip")}</button>
            </div>
          </div>
        )}
        {step === "summary" && (
          <div className="sc-field">
            <textarea
              className="input"
              rows={3}
              maxLength={500}
              value={input}
              placeholder={tr(code, "summaryPlaceholder")}
              aria-label={tr(code, "summaryPlaceholder")}
              onChange={(e) => { setInput(e.target.value); setA((p) => ({ ...p, text: e.target.value })); }}
            />
            <button type="button" className="btn block green" disabled={busy} onClick={() => void submit()}>{busy ? tr(code, "sending") : tr(code, "sendTicket")}</button>
          </div>
        )}
        {err && <p className="sc-err" role="alert">{err}</p>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- one ticket
function ThreadView({ code, id, onBack }: { code: Code; id: number; onBack: () => void }) {
  const [thread, setThread] = useState<Thread | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendErr, setSendErr] = useState<string | null>(null);
  const after = useRef(0);
  const pend = useRef<{ key: string; body: string } | null>(null); // the same text keeps the same key, so a retry can not post twice
  const bottom = useRef<HTMLDivElement | null>(null);
  const online = useOnline();

  const haveThread = useRef(false);
  const refresh = useCallback(async () => {
    try {
      const d = await api(`/support/my/threads/${id}?after=${after.current}`);
      haveThread.current = true;
      setThread(d.thread);
      const fresh: Msg[] = Array.isArray(d.messages) ? d.messages : [];
      setLoadErr(false);
      if (fresh.length) {
        after.current = Math.max(after.current, ...fresh.map((m) => Number(m.id)));
        setMsgs((p) => { const seen = new Set(p.map((m) => m.id)); return [...p, ...fresh.filter((m) => !seen.has(m.id))]; });
      }
      return fresh.length > 0;
    } catch (e) {
      setLoadErr(true);
      throw e;
    }
  }, [id]);
  // First load reads the ticket; after that only the small, paged (50) messages call, every 5-8 s while the page is visible (usePoll pauses when hidden / offline).
  const tick = useCallback(async () => {
    if (!haveThread.current) return refresh();
    try {
      const d = await api(`/support/my/threads/${id}/messages?after=${after.current}`);
      const fresh: Msg[] = Array.isArray(d?.messages) ? d.messages : [];
      setLoadErr(false);
      if (typeof d?.status === "string") setThread((p) => (p && p.status !== d.status ? { ...p, status: d.status } : p));
      if (fresh.length) {
        after.current = Math.max(after.current, ...fresh.map((m) => Number(m.id)));
        setMsgs((p) => { const seen = new Set(p.map((m) => m.id)); return [...p, ...fresh.filter((m) => !seen.has(m.id))]; });
      }
      return fresh.length > 0;
    } catch (e) {
      setLoadErr(true);
      throw e;
    }
  }, [id, refresh]);
  usePoll(tick, { baseMs: 5000, maxMs: 8000 }, [id]);
  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [msgs.length]);

  const send = async () => {
    const body = draft.trim();
    if (!body || sending) return;
    if (!pend.current || pend.current.body !== body) pend.current = { key: newKey(), body };
    setSending(true); setSendErr(null);
    try {
      await api(`/support/my/threads/${id}/messages`, { method: "POST", body: JSON.stringify({ body, clientKey: pend.current.key }) });
      pend.current = null;
      setDraft("");
      await refresh().catch(() => {});
    } catch (e: any) {
      setSendErr(errorText(code, e, tr(code, "fail")));
    } finally {
      setSending(false);
    }
  };

  const intakeText = (t: Thread) =>
    [`${tr(code, "category")}: ${tr(code, "cat_" + t.category)}`, t.reference ? `${tr(code, "reference")}: ${t.reference}` : "", t.amount !== null ? `${tr(code, "amount")}: ${t.amount}` : "", `${tr(code, "details")}: ${t.summary}`].filter(Boolean).join("\n");

  return (
    <div className="sc">
      <div className="sc-bar">
        <button type="button" className="btn small ghost" onClick={onBack}>{tr(code, "back")}</button>
        {thread && <span className="sc-bar-t"><b>{tr(code, "ticket")} #{thread.id}</b> <StatusPill code={code} status={thread.status} /></span>}
      </div>
      {thread?.linked && (
        <p className="sc-link">{tr(code, "linked")}: {thread.linked.kind} · {thread.linked.status} · {thread.linked.amount}</p>
      )}
      {!online && <p className="sc-off" role="status">{tr(code, "offline")}</p>}
      {loadErr && !thread && <div className="sc-err" role="alert">{tr(code, "loadFail")} <button type="button" className="btn small ghost" onClick={() => void refresh().catch(() => {})}>{tr(code, "tryAgain")}</button></div>}
      <div className="sc-msgs" aria-live="polite">
        {msgs.map((m) => {
          const mine = m.from === "customer";
          const text = m.meta?.intake && thread ? intakeText(thread) : botText(code, m.botKey, m.body, m.meta);
          return (
            <div key={m.id} className={"sc-m " + (mine ? "me" : m.from === "bot" ? "bot" : "staff")}>
              <span className="sc-who">{mine ? tr(code, "who_customer") : <><span className={"sc-role r-" + m.from}>{tr(code, "who_" + m.from)}</span></>}</span>
              <span className="sc-body">{text}</span>
              <span className="sc-time">{timeOf(m.createdAt)}</span>
            </div>
          );
        })}
        <div ref={bottom} />
      </div>
      <div className="sc-in">
        {thread?.status === "RESOLVED" && <p className="sc-hint">{tr(code, "reopenHint")}</p>}
        <textarea
          className="input"
          rows={2}
          maxLength={500}
          value={draft}
          placeholder={tr(code, "typeMessage")}
          aria-label={tr(code, "typeMessage")}
          onChange={(e) => setDraft(e.target.value)}
        />
        {sendErr && <p className="sc-err sc-retry" role="alert">{sendErr} <button type="button" className="btn small ghost" disabled={sending} onClick={() => void send()}>{tr(code, "tryAgain")}</button></p>}
        <button type="button" className="btn block green" disabled={sending || !draft.trim()} onClick={() => void send()}>{sending ? tr(code, "sending") : tr(code, "send")}</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- shell
export default function SupportChat({ lang }: { lang: string }) {
  const code = codeOf(lang);
  const [view, setView] = useState<{ k: "list" } | { k: "new" } | { k: "thread"; id: number }>({ k: "list" });
  if (view.k === "new") return <Intake code={code} lang={code} onCancel={() => setView({ k: "list" })} onCreated={(id) => setView({ k: "thread", id })} />;
  if (view.k === "thread") return <ThreadView code={code} id={view.id} onBack={() => setView({ k: "list" })} />;
  return <ThreadList code={code} onOpen={(id) => setView({ k: "thread", id })} onNew={() => setView({ k: "new" })} />;
}
