"use client";
import { useState } from 'react';
import { api } from './api';
import { css, Section, useAction, useLoad } from './ui';

type Dep = { id: string; customer: string; amount: string; method: string; reference: string | null; status: string; created_at: string };
type Wd = { id: string; customer: string; amount: string; method: string; payout_account: string; status: string; created_at: string };
type Cr = { id: string; amount: string; note: string | null; status: string; created_at: string };

export default function AgentDashboard() {
  const me = useLoad<{ float: string }>('/agent/me', 15000);
  const deps = useLoad<Dep[]>('/agent/deposits', 10000);
  const wds = useLoad<Wd[]>('/agent/withdrawals', 10000);
  const crs = useLoad<Cr[]>('/agent/coin-requests');
  const refresh = () => {
    me.reload();
    deps.reload();
    wds.reload();
    crs.reload();
  };
  const act = useAction(refresh);
  const [amt, setAmt] = useState('');
  const [note, setNote] = useState('');
  const post = (p: string, decision: string, ok: string) =>
    act.run(() => api(p, { method: 'POST', body: { decision } }), ok);

  return (
    <div className="ad">
      <style>{css}</style>
      <h1>Agent desk</h1>
      <p>
        <strong>Your coins:</strong> {me.data ? Number(me.data.float).toLocaleString() : me.error || 'Loading…'}
      </p>
      {act.msg && (
        <p className={act.msg.bad ? 'err' : 'ok'} role="status">
          {act.msg.text}
        </p>
      )}
      <Section title="Customer deposits" state={deps} empty="No deposit requests.">
        {(rows) => (
          <table>
            <thead>
              <tr>
                <th>Customer</th>
                <th>Coins</th>
                <th>Method</th>
                <th>Reference</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id}>
                  <td>{d.customer}</td>
                  <td>{Number(d.amount).toLocaleString()}</td>
                  <td>{d.method}</td>
                  <td>{d.reference}</td>
                  <td>
                    <span className={`tag ${d.status}`}>{d.status}</span>
                  </td>
                  <td>
                    {d.status === 'pending' && (
                      <span className="row">
                        <button
                          disabled={act.busy}
                          onClick={() => post(`/agent/deposits/${d.id}/decision`, 'approve', 'Deposit approved')}
                        >
                          Approve deposit
                        </button>
                        <button
                          className="bad"
                          disabled={act.busy}
                          onClick={() => post(`/agent/deposits/${d.id}/decision`, 'reject', 'Deposit rejected')}
                        >
                          Reject
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      <Section title="Customer withdrawals" state={wds} empty="No withdrawal requests.">
        {(rows) => (
          <table>
            <thead>
              <tr>
                <th>Customer</th>
                <th>Coins</th>
                <th>Pay to</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => (
                <tr key={w.id}>
                  <td>{w.customer}</td>
                  <td>{Number(w.amount).toLocaleString()}</td>
                  <td>
                    {w.method}: {w.payout_account}
                  </td>
                  <td>
                    <span className={`tag ${w.status}`}>{w.status}</span>
                  </td>
                  <td>
                    {w.status === 'pending' && (
                      <span className="row">
                        <button
                          disabled={act.busy}
                          onClick={() => post(`/agent/withdrawals/${w.id}/decision`, 'paid', 'Marked as paid')}
                        >
                          Mark paid
                        </button>
                        <button
                          className="bad"
                          disabled={act.busy}
                          onClick={() =>
                            post(`/agent/withdrawals/${w.id}/decision`, 'reject', 'Refunded to customer')
                          }
                        >
                          Reject and refund
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      <h2>Request coins from Super Admin</h2>
      <div className="row">
        <input
          aria-label="Coins"
          inputMode="numeric"
          placeholder="Coins"
          value={amt}
          onChange={(e) => setAmt(e.target.value.replace(/\D/g, ''))}
        />
        <input
          aria-label="Note"
          placeholder="Note (optional)"
          maxLength={300}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          style={{ flex: 1, minWidth: 160 }}
        />
        <button
          disabled={act.busy || !amt || Number(amt) <= 0}
          onClick={() =>
            act.run(async () => {
              await api('/agent/coin-requests', {
                method: 'POST',
                idempotent: true,
                body: { amount: Number(amt), note: note || undefined },
              });
              setAmt('');
              setNote('');
            }, 'Request sent')
          }
        >
          Send request
        </button>
      </div>
      <Section title="My coin requests" state={crs} empty="You haven't requested coins yet.">
        {(rows) => (
          <table>
            <thead>
              <tr>
                <th>Coins</th>
                <th>Note</th>
                <th>Requested</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{Number(r.amount).toLocaleString()}</td>
                  <td>{r.note ?? ''}</td>
                  <td>{new Date(r.created_at).toLocaleString()}</td>
                  <td>
                    <span className={`tag ${r.status}`}>{r.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
    </div>
  );
}
