"use client";
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api } from './api';

export const css = `
.ad{font:15px/1.45 system-ui,sans-serif;color:#1d2433;max-width:960px;margin:0 auto;padding:12px}
.ad h1{font-size:20px;margin:8px 0 12px}.ad h2{font-size:16px;margin:20px 0 8px}
.ad .scroll{overflow-x:auto;border:1px solid #d9dee8;border-radius:8px}
.ad table{border-collapse:collapse;width:100%;min-width:520px}
.ad th,.ad td{padding:8px 10px;text-align:left;border-bottom:1px solid #e8ebf1;white-space:nowrap}
.ad th{background:#f3f5f9;font-weight:600}
.ad button{min-height:36px;padding:0 12px;border:1px solid #1d4ed8;background:#1d4ed8;color:#fff;border-radius:6px;cursor:pointer}
.ad button.ghost{background:#fff;color:#1d4ed8}.ad button.bad{background:#b91c1c;border-color:#b91c1c}
.ad button:disabled{opacity:.5;cursor:default}.ad button:focus-visible,.ad input:focus-visible{outline:3px solid #f59e0b}
.ad input{min-height:36px;padding:0 8px;border:1px solid #9aa4b5;border-radius:6px}
.ad .err{color:#b91c1c;margin:8px 0}.ad .ok{color:#0f7a3d}.ad .muted{color:#5b6475}
.ad .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0}
.ad .tag{padding:2px 8px;border-radius:99px;background:#eef1f6;font-size:13px}
.ad .tag.pending{background:#fef3c7}.ad .tag.approved,.ad .tag.paid,.ad .tag.ok{background:#d1fae5}.ad .tag.rejected,.ad .tag.down{background:#fee2e2}
`;

export function useLoad<T>(path: string, pollMs = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    try {
      setData(await api<T>(path));
      setError('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    reload();
    if (!pollMs) return;
    const t = setInterval(reload, pollMs);
    return () => clearInterval(t);
  }, [reload, pollMs]);
  return { data, error, loading, reload };
}

export function Section<T>({
  title,
  state,
  empty,
  children,
}: {
  title: string;
  state: { data: T[] | null; error: string; loading: boolean; reload: () => void };
  empty: string;
  children: (rows: T[]) => ReactNode;
}) {
  return (
    <section>
      <h2>{title}</h2>
      {state.loading && <p className="muted">Loading…</p>}
      {state.error && (
        <p className="err" role="alert">
          {state.error}{' '}
          <button className="ghost" onClick={state.reload}>
            Try again
          </button>
        </p>
      )}
      {!state.loading &&
        !state.error &&
        state.data &&
        (state.data.length === 0 ? (
          <p className="muted">{empty}</p>
        ) : (
          <div className="scroll">{children(state.data)}</div>
        ))}
    </section>
  );
}

export function useAction(after: () => void) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const run = async (fn: () => Promise<unknown>, okText = 'Done') => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ text: okText, bad: false });
      after();
    } catch (e: any) {
      setMsg({ text: e.message, bad: true });
    } finally {
      setBusy(false);
    }
  };
  return { busy, msg, run };
}
