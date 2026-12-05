"use client";
import { css, Section, useLoad } from './ui';

type Health = { api: string; db: string; dbLatencyMs: number; errors_1h: number; errors_24h: number; at: string };
type Err = { id: number; method: string; path: string; status: number; message: string; created_at: string };
type Cust = { email: string; balance: string; disabled: boolean };
type Ag = { email: string; float: string; pending_deposits: number; pending_withdrawals: number };

export default function SubAdminDashboard() {
  const health = useLoad<Health>('/monitor/health', 10000);
  const errors = useLoad<Err[]>('/monitor/errors', 10000);
  const customers = useLoad<Cust[]>('/monitor/customers', 30000);
  const agents = useLoad<Ag[]>('/monitor/agents', 30000);
  const h = health.data;
  return (
    <div className="ad">
      <style>{css}</style>
      <h1>
        Sub-admin monitor <span className="tag">Read-only</span>
      </h1>
      <h2>System health</h2>
      {health.error && (
        <p className="err" role="alert">
          {health.error}
        </p>
      )}
      {!h && !health.error && <p className="muted">Loading…</p>}
      {h && (
        <p className="row">
          <span className={`tag ${h.api === 'ok' ? 'ok' : 'down'}`}>API {h.api}</span>
          <span className={`tag ${h.db === 'ok' ? 'ok' : 'down'}`}>
            Database {h.db} ({h.dbLatencyMs} ms)
          </span>
          <span className="tag">
            Errors: {h.errors_1h} in 1h, {h.errors_24h} in 24h
          </span>
          <span className="muted">Updated {new Date(h.at).toLocaleTimeString()}</span>
        </p>
      )}
      <Section title="Recent server errors" state={errors} empty="No server errors recorded.">
        {(rows) => (
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Request</th>
                <th>Status</th>
                <th>Message</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id}>
                  <td>{new Date(e.created_at).toLocaleString()}</td>
                  <td>
                    {e.method} {e.path}
                  </td>
                  <td>{e.status}</td>
                  <td>{e.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      <Section title="Customers" state={customers} empty="No customers yet.">
        {(rows) => (
          <table>
            <thead>
              <tr>
                <th>Email</th>
                <th>Balance</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.email}>
                  <td>{c.email}</td>
                  <td>{Number(c.balance).toLocaleString()}</td>
                  <td>{c.disabled ? 'Disabled' : 'Active'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      <Section title="Agents" state={agents} empty="No agents assigned yet.">
        {(rows) => (
          <table>
            <thead>
              <tr>
                <th>Email</th>
                <th>Coins</th>
                <th>Pending deposits</th>
                <th>Pending withdrawals</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.email}>
                  <td>{a.email}</td>
                  <td>{Number(a.float).toLocaleString()}</td>
                  <td>{a.pending_deposits}</td>
                  <td>{a.pending_withdrawals}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
    </div>
  );
}
