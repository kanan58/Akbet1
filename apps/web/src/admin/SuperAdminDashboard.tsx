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

const MIN_PASSWORD = 8;
const looksLikeEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

// What the super admin is typing for an Unassigned slot. Lives only in this component's memory:
// it is cleared after a successful save and is never rendered for Active/Disabled rows.
type Cred = { email: string; password: string; show: boolean };
type RowState = { phase: 'saving' | 'ok' | 'err'; text?: string };
const EMPTY: Cred = { email: '', password: '', show: false };

// Extra styles for this screen only (layered on top of the shared `css` from ui.tsx).
const slotsCss = `
.ad table.slots input{width:100%;box-sizing:border-box;font-size:16px}
.ad .cred{display:flex;flex-direction:column;gap:8px;min-width:230px}
.ad .pw{display:flex;gap:6px;align-items:stretch}
.ad .pw input{flex:1;min-width:0}
.ad .pw button{flex:0 0 auto;min-width:64px}
.ad small.msg{display:block;font-size:13px;line-height:1.35}
.ad .email{word-break:break-all}

@media (max-width:640px){
  .ad table.slots thead{display:none}
  .ad table.slots,.ad table.slots tbody,.ad table.slots tr,.ad table.slots td{display:block;width:100%;box-sizing:border-box}
  .ad table.slots tr{border:1px solid rgba(148,163,184,.35);border-radius:12px;margin:0 0 12px;padding:10px 12px}
  .ad table.slots td{padding:6px 0;border:0}
  .ad table.slots td::before{content:attr(data-label);display:block;font-size:12px;font-weight:600;letter-spacing:.03em;text-transform:uppercase;margin-bottom:3px;opacity:.85}
  .ad table.slots button{min-height:44px}
  .ad .cred{min-width:0}
}

@media (prefers-color-scheme: dark){
  .ad h1,.ad h2,.ad h3{color:#f8fafc}
  .ad table.slots th{color:#cbd5e1}
  .ad table.slots td:first-child{color:#f1f5f9;font-weight:600}
  .ad table.slots td::before{color:#cbd5e1}
  .ad .email{color:#f8fafc}
  .ad small.hint{color:#cbd5e1}
  .ad small.ok{color:#4ade80}
  .ad small.err{color:#fca5a5}
  .ad table.slots input{color:#f8fafc;background:#0b1220;border:1px solid #64748b;border-radius:8px;padding:9px 10px}
  .ad table.slots input::placeholder{color:#94a3b8}
  .ad table.slots input:focus{outline:2px solid #60a5fa;outline-offset:1px}
}
`;

function StaffTable({ role, label, count }: { role: 'sub_admin' | 'agent'; label: string; count: number }) {
  const q = useLoad<Slot[]>(`/admin/staff?role=${role}`);
  const act = useAction(q.reload);
  const [creds, setCreds] = useState<Record<number, Cred>>({});
  const [status, setStatus] = useState<Record<number, RowState>>({});
  const [link, setLink] = useState('');

  const cred = (n: number): Cred => creds[n] ?? EMPTY;
  const mark = (n: number, s: RowState | null) =>
    setStatus((m) => {
      const next = { ...m };
      if (s) next[n] = s;
      else delete next[n];
      return next;
    });
  const edit = (n: number, patch: Partial<Cred>) => {
    setCreds((c) => ({ ...c, [n]: { ...(c[n] ?? EMPTY), ...patch } }));
    if (status[n]?.phase === 'err') mark(n, null); // typing again clears an old error
  };

  async function save(slot: number) {
    if (status[slot]?.phase === 'saving') return; // ignore double taps / repeated Enter
    const { email, password } = cred(slot);
    const mail = email.trim();
    if (!looksLikeEmail(mail)) return mark(slot, { phase: 'err', text: 'Enter a valid email address.' });
    if (password.length < MIN_PASSWORD) {
      return mark(slot, { phase: 'err', text: `Password must be at least ${MIN_PASSWORD} characters.` });
    }
    mark(slot, { phase: 'saving' });
    try {
      // The password goes to the API once and is not kept anywhere afterwards.
      await api(`/admin/staff/${role}`, { method: 'POST', body: { slot, email: mail, password } });
      setCreds((c) => {
        const next = { ...c };
        delete next[slot];
        return next;
      });
      mark(slot, { phase: 'ok', text: 'Saved. They can log in now.' });
      q.reload();
    } catch (e) {
      mark(slot, { phase: 'err', text: e instanceof Error ? e.message : 'Could not save. Try again.' });
    }
  }

  return (
    <>
      <Section
        title={`${label} (${q.data?.filter((s) => s.assigned).length ?? 0} of ${count} slots used)`}
        state={q}
        empty="No slots found."
      >
        {(rows) => (
          <table className="slots">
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
              {rows.map((s) => {
                const c = cred(s.slot);
                const rs = status[s.slot];
                const saving = rs?.phase === 'saving';
                const canSave = looksLikeEmail(c.email.trim()) && c.password.length >= MIN_PASSWORD && !saving;
                const onEnter = (e: React.KeyboardEvent) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (canSave) save(s.slot);
                  }
                };
                return (
                  <tr key={s.slot}>
                    <td data-label="Slot">{s.slot}</td>
                    <td data-label="Email">
                      {!s.assigned ? (
                        <div className="cred">
                          <input
                            aria-label={`Email for slot ${s.slot}`}
                            type="email"
                            inputMode="email"
                            autoComplete="off"
                            autoCapitalize="off"
                            autoCorrect="off"
                            spellCheck={false}
                            placeholder="name@example.com"
                            value={c.email}
                            disabled={saving}
                            onChange={(e) => edit(s.slot, { email: e.target.value })}
                            onKeyDown={onEnter}
                          />
                          <div className="pw">
                            <input
                              aria-label={`Password for slot ${s.slot}`}
                              type={c.show ? 'text' : 'password'}
                              autoComplete="new-password"
                              autoCapitalize="off"
                              autoCorrect="off"
                              spellCheck={false}
                              minLength={MIN_PASSWORD}
                              placeholder={`Password (min ${MIN_PASSWORD} characters)`}
                              value={c.password}
                              disabled={saving}
                              onChange={(e) => edit(s.slot, { password: e.target.value })}
                              onKeyDown={onEnter}
                            />
                            <button
                              type="button"
                              className="ghost"
                              aria-pressed={c.show}
                              aria-label={c.show ? `Hide password for slot ${s.slot}` : `Show password for slot ${s.slot}`}
                              disabled={saving}
                              onClick={() => edit(s.slot, { show: !c.show })}
                            >
                              {c.show ? 'Hide' : 'Show'}
                            </button>
                          </div>
                          {c.password.length > 0 && c.password.length < MIN_PASSWORD && (
                            <small className="msg hint">
                              At least {MIN_PASSWORD} characters ({MIN_PASSWORD - c.password.length} more)
                            </small>
                          )}
                          {rs && (
                            <small
                              className={`msg ${rs.phase === 'err' ? 'err' : 'ok'}`}
                              role={rs.phase === 'err' ? 'alert' : 'status'}
                            >
                              {rs.phase === 'saving' ? 'Saving...' : rs.text}
                            </small>
                          )}
                        </div>
                      ) : (
                        <>
                          <span className="email">{s.email ?? '–'}</span>
                          {rs?.phase === 'ok' && (
                            <small className="msg ok" role="status">
                              {rs.text}
                            </small>
                          )}
                        </>
                      )}
                    </td>
                    {role === 'agent' && (
                      <td data-label="Coins">{s.assigned ? Number(s.float).toLocaleString() : '–'}</td>
                    )}
                    <td data-label="Status">
                      <span className="tag">{!s.assigned ? 'Unassigned' : s.disabled ? 'Disabled' : 'Active'}</span>
                    </td>
                    <td data-label="Actions">
                      {!s.assigned ? (
                        <button disabled={!canSave} onClick={() => save(s.slot)}>
                          {saving ? 'Saving...' : 'Save'}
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
                );
              })}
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
      <style>{slotsCss}</style>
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
