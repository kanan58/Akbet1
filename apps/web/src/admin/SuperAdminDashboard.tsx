"use client";
import { useState } from 'react';
import { api } from './api';
import { css, Section, useAction, useLoad } from './ui';

type Slot = {
  slot: number;
  user_id: string | null;
  email: string | null;
  assigned: boolean;
  disabled: boolean;
  created_at: string;
  float: string;
};
type Req = { id: string; agent_email: string; amount: string; note: string | null; status: string; created_at: string };

function StaffTable({ role, label, count }: { role: 'sub_admin' | 'agent'; label: string; count: number }) {
  const q = useLoad<Slot[]>(`/admin/staff?role=${role}`);
  const act = useAction(q.reload);
  const [emails, setEmails] = useState<Record<number, string>>({});
  const [link, setLink] = useState('');
  return (
    <>
      <Section
        title={`${label} (${q.data?.filter((s) => s.assigned).length ?? 0} of ${count} slots used)`}
        state={q}
        empty="No slots found."
      >
        {(rows) => (
          <table>
            <thead>
              <tr>
                <th>Slot</th>
                <th>Email</th>
                {role === 'agent' && <th>Coins</th>}
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.slot}>
                  <td>{s.slot}</td>
                  <td>
                    {s.email ?? (
                      <input
                        aria-label={`Email for slot ${s.slot}`}
                        type="email"
                        placeholder="name@example.com"
                        value={emails[s.slot] ?? ''}
                        onChange={(e) => setEmails({ ...emails, [s.slot]: e.target.value })}
                      />
                    )}
                  </td>
                  {role === 'agent' && <td>{s.assigned ? Number(s.float).toLocaleString() : '–'}</td>}
                  <td>
                    <span className="tag">{!s.assigned ? 'Unassigned' : s.disabled ? 'Disabled' : 'Active'}</span>
                  </td>
                  <td>
                    {!s.assigned ? (
                      <button
                        disabled={act.busy || !emails[s.slot]}
                        onClick={() =>
                          act.run(async () => {
                            const r = await api<{ resetLink: string }>(`/admin/staff/${role}`, {
                              method: 'POST',
                              body: { slot: s.slot, email: emails[s.slot] },
                            });
                            setLink(r.resetLink);
                          }, 'Account created. Send the set-password link below to the new user.')
                        }
                      >
                        Create
                      </button>
                    ) : (
                      <span className="row">
                        <button
                          className="ghost"
                          disabled={act.busy}
                          onClick={() =>
                            act.run(async () => {
                              const r = await api<{ resetLink: string }>(`/admin/staff/${s.user_id}/reset-link`, {
                                method: 'POST',
                              });
                              setLink(r.resetLink);
                            }, 'Reset link ready. Send it to the user.')
                          }
                        >
                          Reset password
                        </button>
                        <button
                          className={s.disabled ? 'ghost' : 'bad'}
                          disabled={act.busy}
                          onClick={() =>
                            act.run(
                              () =>
                                api(`/admin/staff/${s.user_id}/disable`, {
                                  method: 'POST',
                                  body: { disabled: !s.disabled },
                                }),
                              s.disabled ? 'Enabled' : 'Disabled'
                            )
                          }
                        >
                          {s.disabled ? 'Enable' : 'Disable'}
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
      {act.msg && (
        <p className={act.msg.bad ? 'err' : 'ok'} role="status">
          {act.msg.text}
        </p>
      )}
      {link && (
        <div className="row">
          <input
            readOnly
            aria-label="Password link"
            value={link}
            style={{ flex: 1, minWidth: 220 }}
            onFocus={(e) => e.currentTarget.select()}
          />
          <button className="ghost" onClick={() => navigator.clipboard.writeText(link)}>
            Copy link
          </button>
          <button className="ghost" onClick={() => setLink('')}>
            Hide
          </button>
        </div>
      )}
    </>
  );
}

export default function SuperAdminDashboard() {
  const reqs = useLoad<Req[]>('/admin/coin-requests', 15000);
  const act = useAction(reqs.reload);
  return (
    <div className="ad">
      <style>{css}</style>
      <h1>Super Admin</h1>
      <StaffTable role="sub_admin" label="Sub-admins" count={5} />
      <StaffTable role="agent" label="Agents" count={15} />
      <Section title="Agent coin requests" state={reqs} empty="No coin requests yet.">
        {(rows) => (
          <table>
            <thead>
              <tr>
                <th>Agent</th>
                <th>Coins</th>
                <th>Note</th>
                <th>Requested</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.agent_email}</td>
                  <td>{Number(r.amount).toLocaleString()}</td>
                  <td>{r.note ?? ''}</td>
                  <td>{new Date(r.created_at).toLocaleString()}</td>
                  <td>
                    <span className={`tag ${r.status}`}>{r.status}</span>
                  </td>
                  <td>
                    {r.status === 'pending' && (
                      <span className="row">
                        <button
                          disabled={act.busy}
                          onClick={() =>
                            act.run(
                              () =>
                                api(`/admin/coin-requests/${r.id}/decision`, {
                                  method: 'POST',
                                  body: { decision: 'approve' },
                                }),
                              'Coins released'
                            )
                          }
                        >
                          Release coins
                        </button>
                        <button
                          className="bad"
                          disabled={act.busy}
                          onClick={() =>
                            act.run(
                              () =>
                                api(`/admin/coin-requests/${r.id}/decision`, {
                                  method: 'POST',
                                  body: { decision: 'reject' },
                                }),
                              'Request rejected'
                            )
                          }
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
      {act.msg && (
        <p className={act.msg.bad ? 'err' : 'ok'} role="status">
          {act.msg.text}
        </p>
      )}
    </div>
  );
}
