// Support chat: customer <-> intake bot <-> agent / sub-admin, for deposit and withdrawal problems.
//
// Security model (every rule is enforced here in SQL AND in rules.ts):
//   * /support/my/*     customers only (requireRole at the mount). Every query is scoped to the caller's own customer_id; another
//                       customer's ticket answers 404, same as a ticket that does not exist.
//   * /support/staff/*  agents, sub-admins, super admins only, behind the staff network guard. Agents see tickets of their own customers
//                       or tickets they took; sub-admins and super admins see all. Internal notes are returned to staff only.
//   * Money: nothing in this file writes to wallets, the ledger, deposit_requests or withdraw_requests. The only contact with those tables
//     is one read-only SELECT of the CUSTOMER'S OWN request (matched by the reference they typed) so staff can see its status.
//     Deposits and withdrawals are still decided in the existing agent / admin workflows.
import { Router, type Request } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool, withTx, HttpError, audit } from '../lib/db.js';
import * as Bot from './bot.js';
import * as R from './rules.js';

type Q = Pick<PoolClient, 'query'>;
const actorOf = (req: Request): R.Actor => ({ id: req.user!.id, role: req.user!.role });
const ticketIdOf = (req: Request): number => {
  const n = Number(req.params.id);
  if (!Number.isSafeInteger(n) || n < 1) throw new HttpError(400, 'Bad ticket id', 'bad_id');
  return n;
};
const afterOf = (req: Request): number => {
  const n = Number(req.query.after ?? 0);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};
const key = z.string().refine(R.isSafeKey, 'bad key');

async function addMessage(c: Q, threadId: number, m: { senderId: string | null; role: string; body: string; internal?: boolean; botKey?: string | null; meta?: object | null; clientKey?: string | null }) {
  const { rows } = await c.query(
    `INSERT INTO support_messages(thread_id, sender_id, sender_role, internal, body, bot_key, meta, client_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, created_at`,
    [threadId, m.senderId, m.role, !!m.internal, m.body, m.botKey ?? null, m.meta ? JSON.stringify(m.meta) : null, m.clientKey ?? null],
  );
  return rows[0] as { id: number; created_at: string };
}
const botMessage = (c: Q, threadId: number, line: Bot.BotLine, meta?: object) => addMessage(c, threadId, { senderId: null, role: 'bot', body: line.text, botKey: line.key, meta: meta ?? null });

/** Read-only: the customer's OWN deposit / withdrawal request that carries the reference they typed. Never writes. */
async function findLinked(c: Q, customerId: string, category: Bot.Category, ref: string | null): Promise<{ kind: 'deposit' | 'withdrawal'; id: string } | null> {
  if (!ref) return null;
  if (category !== 'withdrawal') {
    const d = await c.query('SELECT id FROM deposit_requests WHERE customer_id=$1 AND bank_tx_ref=$2 ORDER BY created_at DESC LIMIT 1', [customerId, ref]);
    if (d.rows[0]) return { kind: 'deposit', id: d.rows[0].id };
  }
  if (category === 'withdrawal' || category === 'other') {
    const w = await c.query(
      `SELECT id FROM withdraw_requests WHERE customer_id=$1 AND upper(regexp_replace(coalesce(payout_ref,''),'[^A-Za-z0-9]','','g'))=$2 ORDER BY created_at DESC LIMIT 1`,
      [customerId, ref],
    );
    if (w.rows[0]) return { kind: 'withdrawal', id: w.rows[0].id };
  }
  return null;
}
async function linkedDetail(c: Q, kind: string | null, id: string | null) {
  if (!kind || !id) return null;
  const sql = kind === 'deposit'
    ? 'SELECT status, amount::float8 AS amount, method, bank_tx_ref AS reference, created_at FROM deposit_requests WHERE id=$1'
    : 'SELECT status, amount::float8 AS amount, method, payout_ref AS reference, created_at FROM withdraw_requests WHERE id=$1';
  const { rows } = await c.query(sql, [id]);
  return rows[0] ? { kind, ...rows[0] } : null;
}

// ============================ customer ============================
export const supportCustomerRouter = Router();

const UNREAD = `(SELECT count(*)::int FROM support_messages m WHERE m.thread_id = t.id AND m.id > t.customer_read_upto AND NOT m.internal AND m.sender_role <> 'customer')`;
const CUSTOMER_COLS = `t.id, t.category, t.status, t.reference, t.amount::float8 AS amount, t.quick_code, t.summary, t.linked_kind, t.linked_id, t.created_at, t.last_message_at,
  t.resolved_at, (t.assigned_to IS NOT NULL) AS taken`;

supportCustomerRouter.get('/summary', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT count(*) FILTER (WHERE t.status <> 'RESOLVED')::int AS open, coalesce(sum(${UNREAD}), 0)::int AS unread FROM support_threads t WHERE t.customer_id = $1`,
    [req.user!.id],
  );
  res.json(rows[0]);
});

supportCustomerRouter.get('/threads', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${CUSTOMER_COLS}, ${UNREAD} AS unread FROM support_threads t WHERE t.customer_id = $1 ORDER BY t.last_message_at DESC, t.id DESC LIMIT 30`,
    [req.user!.id],
  );
  res.json({ threads: rows.map(({ linked_id: _l, ...t }) => t) });
});

/** One ticket + the NEW messages after `after` (internal notes never included). Reading marks them as seen. */
async function customerView(c: Q, threadId: number, customerId: string, after: number) {
  const t = (await c.query(`SELECT ${CUSTOMER_COLS} FROM support_threads t WHERE t.id = $1 AND t.customer_id = $2`, [threadId, customerId])).rows[0];
  if (!t) return null;
  const msgs = (await c.query(
    `SELECT m.id, m.sender_role, m.body, m.bot_key, m.meta, m.created_at FROM support_messages m
     WHERE m.thread_id = $1 AND m.id > $2 AND NOT m.internal ORDER BY m.id LIMIT 50`,
    [threadId, after],
  )).rows;
  if (msgs.length) await c.query('UPDATE support_threads SET customer_read_upto = greatest(customer_read_upto, $2) WHERE id = $1', [threadId, msgs[msgs.length - 1].id]);
  const linked = await linkedDetail(c, t.linked_kind, t.linked_id);
  const { linked_id: _l, ...thread } = t;
  return {
    thread: { ...thread, unread: 0, linked: linked ? { kind: linked.kind, status: linked.status, amount: linked.amount, created_at: linked.created_at } : null },
    messages: msgs.map((m) => ({ id: m.id, from: R.senderLabelForCustomer(m.sender_role), body: m.body, botKey: m.bot_key, meta: m.meta, createdAt: m.created_at })),
  };
}

supportCustomerRouter.get('/threads/:id', async (req, res) => {
  const v = await customerView(pool, ticketIdOf(req), req.user!.id, afterOf(req));
  if (!v) throw new HttpError(404, 'Ticket not found', 'not_found');
  res.json(v);
});

/** Messages only (newest page after `after`, max 50, internal notes never included). Same scoping as the ticket view. */
supportCustomerRouter.get('/threads/:id/messages', async (req, res) => {
  const v = await customerView(pool, ticketIdOf(req), req.user!.id, afterOf(req));
  if (!v) throw new HttpError(404, 'Ticket not found', 'not_found');
  res.json({ status: v.thread.status, messages: v.messages });
});

const intakeSchema = z.object({
  category: z.string(),
  reference: z.union([z.string().max(200), z.number()]).nullish(),
  amount: z.union([z.string().max(40), z.number()]).nullish(),
  quickCode: z.string().max(40).nullish(),
  summary: z.string().max(2000).nullish(),
  lang: z.enum(['en', 'am', 'om']).default('en'),
  idempotencyKey: key,
});

/** The intake bot's last step: validate what the guided chat collected, open the ticket and queue it for the customer's agent / the support team. */
supportCustomerRouter.post('/threads', async (req, res) => {
  const b = intakeSchema.parse(req.body);
  const intake = Bot.validateIntake(b);
  if (!intake.ok) throw new HttpError(400, intake.error, intake.error);
  const i = intake.value;
  const me = req.user!.id;

  const out = await withTx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['support:' + me]);
    const again = (await c.query('SELECT id FROM support_threads WHERE customer_id = $1 AND idempotency_key = $2', [me, b.idempotencyKey])).rows[0];
    if (again) return { id: Number(again.id), replay: true };
    const active = (await c.query(`SELECT count(*)::int AS n FROM support_threads WHERE customer_id = $1 AND status <> 'RESOLVED'`, [me])).rows[0].n;
    if (active >= R.MAX_ACTIVE_THREADS) throw new HttpError(409, 'You already have open tickets. Add to one of them or wait until it is resolved.', 'too_many_open');
    const today = (await c.query(`SELECT count(*)::int AS n FROM support_threads WHERE customer_id = $1 AND created_at > now() - interval '24 hours'`, [me])).rows[0].n;
    if (today >= R.MAX_THREADS_PER_DAY) throw new HttpError(429, 'Too many tickets today. Please add to an existing ticket.', 'too_many_today');

    const agentId = (await c.query('SELECT agent_id FROM users WHERE id = $1', [me])).rows[0]?.agent_id ?? null;
    const linked = await findLinked(c, me, i.category, i.reference);
    const id = Number((await c.query(
      `INSERT INTO support_threads(customer_id, agent_id, category, reference, amount, quick_code, summary, linked_kind, linked_id, lang, idempotency_key, last_customer_msg_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now()) RETURNING id`,
      [me, agentId, i.category, i.reference, i.amount, i.quickCode, i.summary, linked?.kind ?? null, linked?.id ?? null, b.lang, b.idempotencyKey],
    )).rows[0].id);

    await botMessage(c, id, Bot.GREET);
    await addMessage(c, id, { senderId: me, role: 'customer', body: Bot.intakeBody(i), meta: { intake: true, category: i.category, quickCode: i.quickCode } });
    const tip = Bot.tipFor(i.category);
    if (tip) await botMessage(c, id, tip);
    await botMessage(c, id, Bot.queuedLine(id, agentId !== null), { ticket: id });
    await botMessage(c, id, Bot.SAFETY);
    const lastId = (await c.query('SELECT max(id) AS m FROM support_messages WHERE thread_id = $1', [id])).rows[0].m;
    await c.query('UPDATE support_threads SET customer_read_upto = $2, last_message_at = now() WHERE id = $1', [id, lastId]);
    return { id, replay: false };
  });
  const v = await customerView(pool, out.id, me, 0);
  res.status(out.replay ? 200 : 201).json({ ...v, replay: out.replay });
});

const postSchema = z.object({ body: z.string().min(1).max(R.CHAT_MAX, 'Message is too long'), clientKey: key });
supportCustomerRouter.post('/threads/:id/messages', async (req, res) => {
  const b = postSchema.parse(req.body);
  const text = Bot.cleanText(b.body, R.CHAT_MAX);
  if (!text) throw new HttpError(400, 'Message is empty', 'empty');
  const id = ticketIdOf(req), me = req.user!.id;
  const out = await withTx(async (c) => {
    const t = (await c.query('SELECT id, status FROM support_threads WHERE id = $1 AND customer_id = $2 FOR UPDATE', [id, me])).rows[0];
    if (!t) throw new HttpError(404, 'Ticket not found', 'not_found');
    const dup = (await c.query('SELECT id, created_at FROM support_messages WHERE thread_id = $1 AND sender_id = $2 AND client_key = $3', [id, me, b.clientKey])).rows[0];
    if (dup) return { id: Number(dup.id), createdAt: dup.created_at, status: t.status, replay: true };
    const n = (await c.query('SELECT count(*)::int AS n FROM support_messages WHERE thread_id = $1', [id])).rows[0].n;
    if (n >= R.MAX_THREAD_MESSAGES) throw new HttpError(409, 'This ticket is full. Please open a new one.', 'thread_full');
    const m = await addMessage(c, id, { senderId: me, role: 'customer', body: text, clientKey: b.clientKey });
    let status: string = t.status;
    if (t.status === 'RESOLVED') {                      // a reply reopens a resolved ticket
      status = 'OPEN';
      await c.query(`UPDATE support_threads SET status = 'OPEN', resolved_at = NULL WHERE id = $1`, [id]);
      await botMessage(c, id, Bot.REOPENED);
    }
    await c.query('UPDATE support_threads SET last_customer_msg_at = now(), last_message_at = now(), updated_at = now() WHERE id = $1', [id]);
    return { id: Number(m.id), createdAt: m.created_at, status, replay: false };
  });
  res.status(out.replay ? 200 : 201).json(out);
});

// ============================ staff (agents, sub-admins, super admins) ============================
export const supportStaffRouter = Router();

/** SQL visibility for the caller. `n` is the next free $-parameter index. */
function visibility(u: R.Actor, n: number): { sql: string; params: unknown[] } {
  return u.role === 'agent' ? { sql: `(t.agent_id = $${n} OR t.assigned_to = $${n})`, params: [u.id] } : { sql: 'TRUE', params: [] };
}
const AWAITING = `(t.status <> 'RESOLVED' AND t.last_customer_msg_at IS NOT NULL AND (t.last_staff_msg_at IS NULL OR t.last_customer_msg_at > t.last_staff_msg_at))`;
/** The queue: unassigned open tickets. Agents: their own customers'. Sub-admins / super admins: tickets with no agent plus escalations. */
const queueSql = (u: R.Actor) => `(t.assigned_to IS NULL AND t.status <> 'RESOLVED'${u.role === 'agent' ? '' : ` AND (t.agent_id IS NULL OR t.status = 'ESCALATED')`})`;

supportStaffRouter.get('/summary', async (req, res) => {
  const u = actorOf(req);
  const v = visibility(u, 2);
  const { rows } = await pool.query(
    `SELECT count(*) FILTER (WHERE ${queueSql(u)})::int AS queue,
            count(*) FILTER (WHERE t.assigned_to = $1 AND t.status <> 'RESOLVED')::int AS mine,
            count(*) FILTER (WHERE t.status = 'ESCALATED')::int AS escalated,
            count(*) FILTER (WHERE ${AWAITING})::int AS awaiting
     FROM support_threads t WHERE ${v.sql}`,
    [u.id, ...v.params],
  );
  res.json(rows[0]);
});

const listSchema = z.object({
  scope: z.enum(['queue', 'mine', 'escalated', 'all']).default('queue'),
  status: z.enum(R.STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
  before: z.string().datetime().optional(),
});
supportStaffRouter.get('/threads', async (req, res) => {
  const u = actorOf(req);
  const q = listSchema.parse(req.query);
  const params: unknown[] = [u.id];
  const v = visibility(u, 2);
  params.push(...v.params);
  const where = [v.sql];
  if (q.scope === 'queue') where.push(queueSql(u));
  else if (q.scope === 'mine') where.push(`t.assigned_to = $1 AND t.status <> 'RESOLVED'`);
  else if (q.scope === 'escalated') where.push(`t.status = 'ESCALATED'`);
  if (q.status) { params.push(q.status); where.push(`t.status = $${params.length}`); }
  if (q.before) { params.push(q.before); where.push(`t.last_message_at < $${params.length}`); }
  params.push(q.limit);
  const { rows } = await pool.query(
    `SELECT t.id, t.category, t.status, t.reference, t.amount::float8 AS amount, t.quick_code, t.summary, t.linked_kind, t.lang, t.created_at, t.last_message_at,
            coalesce(cu.full_name, cu.email, cu.phone) AS customer, (t.assigned_to = $1) AS mine, (t.assigned_to IS NOT NULL) AS taken, ${AWAITING} AS awaiting,
            coalesce(st.full_name, st.email) AS assigned_name
     FROM support_threads t JOIN users cu ON cu.id = t.customer_id LEFT JOIN users st ON st.id = t.assigned_to
     WHERE ${where.join(' AND ')} ORDER BY t.last_message_at DESC, t.id DESC LIMIT $${params.length}`,
    params,
  );
  res.json({ threads: rows });
});

async function staffThread(c: Q, id: number) {
  return (await c.query(
    `SELECT t.id, t.customer_id, t.agent_id, t.assigned_to, t.category, t.status, t.reference, t.amount::float8 AS amount, t.quick_code, t.summary, t.linked_kind, t.linked_id,
            t.lang, t.created_at, t.last_message_at, t.resolved_at, ${AWAITING} AS awaiting,
            cu.full_name AS customer_name, cu.email AS customer_email, cu.phone AS customer_phone,
            coalesce(ag.full_name, ag.email) AS agent_name, coalesce(st.full_name, st.email) AS assigned_name
     FROM support_threads t JOIN users cu ON cu.id = t.customer_id LEFT JOIN users ag ON ag.id = t.agent_id LEFT JOIN users st ON st.id = t.assigned_to
     WHERE t.id = $1`, [id])).rows[0] as (R.Ticket & Record<string, any>) | undefined;
}

supportStaffRouter.get('/threads/:id', async (req, res) => {
  const u = actorOf(req), id = ticketIdOf(req), after = afterOf(req);
  const t = await staffThread(pool, id);
  if (!t || !R.canView(u, t)) throw new HttpError(404, 'Ticket not found', 'not_found');   // not allowed looks the same as not there
  const msgs = (await pool.query(
    `SELECT m.id, m.sender_role, m.internal, m.body, m.bot_key, m.meta, m.created_at, coalesce(s.full_name, s.email) AS sender_name
     FROM support_messages m LEFT JOIN users s ON s.id = m.sender_id WHERE m.thread_id = $1 AND m.id > $2 ORDER BY m.id LIMIT 50`, [id, after])).rows;
  const linked = await linkedDetail(pool, t.linked_kind, t.linked_id);
  const { customer_id: _c, agent_id: _a, linked_id: _l, ...safe } = t as Record<string, any>;
  res.json({
    thread: { ...safe, mine: t.assigned_to === u.id, taken: t.assigned_to !== null, linked },
    can: { post: R.canStaffPost(u, t), claim: R.canClaim(u, t) && t.assigned_to !== u.id, assign: R.canAssign(u, t), statuses: R.allowedStatuses(u, t) },
    messages: R.visibleTo(u.role, msgs).map((m) => ({
      id: m.id, from: m.sender_role, internal: m.internal, body: m.body, botKey: m.bot_key, meta: m.meta, name: m.sender_name, createdAt: m.created_at,
    })),
  });
});

supportStaffRouter.get('/threads/:id/messages', async (req, res) => {
  const u = actorOf(req), id = ticketIdOf(req), after = afterOf(req);
  const t = await staffThread(pool, id);
  if (!t || !R.canView(u, t)) throw new HttpError(404, 'Ticket not found', 'not_found');
  const msgs = (await pool.query(
    `SELECT m.id, m.sender_role, m.internal, m.body, m.bot_key, m.meta, m.created_at, coalesce(s.full_name, s.email) AS sender_name
     FROM support_messages m LEFT JOIN users s ON s.id = m.sender_id WHERE m.thread_id = $1 AND m.id > $2 ORDER BY m.id LIMIT 50`, [id, after])).rows;
  res.json({ status: t.status, messages: R.visibleTo(u.role, msgs).map((m) => ({ id: m.id, from: m.sender_role, internal: m.internal, body: m.body, botKey: m.bot_key, meta: m.meta, name: m.sender_name, createdAt: m.created_at })) });
});

const replySchema = z.object({ body: z.string().min(1).max(R.CHAT_MAX, 'Message is too long'), internal: z.boolean().optional(), clientKey: key });
supportStaffRouter.post('/threads/:id/messages', async (req, res) => {
  const b = replySchema.parse(req.body);
  const text = Bot.cleanText(b.body, R.CHAT_MAX);
  if (!text) throw new HttpError(400, 'Message is empty', 'empty');
  const u = actorOf(req), id = ticketIdOf(req), internal = !!b.internal;
  if (internal && !R.canWriteInternal(u.role)) throw new HttpError(403, 'Forbidden');
  const out = await withTx(async (c) => {
    const t = (await c.query('SELECT id, customer_id, agent_id, assigned_to, status FROM support_threads WHERE id = $1 FOR UPDATE', [id])).rows[0] as R.Ticket | undefined;
    if (!t || !R.canStaffPost(u, t)) throw new HttpError(404, 'Ticket not found', 'not_found');
    const dup = (await c.query('SELECT id, created_at FROM support_messages WHERE thread_id = $1 AND sender_id = $2 AND client_key = $3', [id, u.id, b.clientKey])).rows[0];
    if (dup) return { id: Number(dup.id), createdAt: dup.created_at, replay: true };
    const n = (await c.query('SELECT count(*)::int AS n FROM support_messages WHERE thread_id = $1', [id])).rows[0].n;
    if (n >= R.MAX_THREAD_MESSAGES) throw new HttpError(409, 'This ticket is full.', 'thread_full');
    const m = await addMessage(c, id, { senderId: u.id, role: u.role, body: text, internal, clientKey: b.clientKey });
    if (internal) {
      await c.query('UPDATE support_threads SET updated_at = now() WHERE id = $1', [id]);
    } else {
      // A public reply answers the customer: take the ticket if nobody has it, and move OPEN -> IN_REVIEW.
      const take = t.assigned_to === null && R.canClaim(u, t);
      await c.query(
        `UPDATE support_threads SET last_staff_msg_at = now(), last_message_at = now(), updated_at = now(),
                assigned_to = CASE WHEN $2 THEN $3::uuid ELSE assigned_to END, status = CASE WHEN status = 'OPEN' THEN 'IN_REVIEW' ELSE status END WHERE id = $1`,
        [id, take, u.id],
      );
    }
    return { id: Number(m.id), createdAt: m.created_at, replay: false };
  });
  res.status(out.replay ? 200 : 201).json(out);
});

supportStaffRouter.post('/threads/:id/claim', async (req, res) => {
  const u = actorOf(req), id = ticketIdOf(req);
  await withTx(async (c) => {
    const t = (await c.query('SELECT id, customer_id, agent_id, assigned_to, status FROM support_threads WHERE id = $1 FOR UPDATE', [id])).rows[0] as R.Ticket | undefined;
    if (!t || !R.canView(u, t)) throw new HttpError(404, 'Ticket not found', 'not_found');
    if (!R.canClaim(u, t)) throw new HttpError(409, 'This ticket is already handled by someone else', 'already_taken');
    await c.query('UPDATE support_threads SET assigned_to = $2, updated_at = now() WHERE id = $1', [id, u.id]);
    await audit(c, u.id, 'support_claim', String(id), { from: t.assigned_to });
  });
  res.json({ ok: true });
});

const statusSchema = z.object({ status: z.enum(R.STATUSES), note: z.string().max(1000).optional() });
supportStaffRouter.patch('/threads/:id/status', async (req, res) => {
  const b = statusSchema.parse(req.body);
  const u = actorOf(req), id = ticketIdOf(req);
  const note = b.note ? Bot.cleanText(b.note, Bot.MAX_MESSAGE) : '';
  await withTx(async (c) => {
    const t = (await c.query('SELECT id, customer_id, agent_id, assigned_to, status FROM support_threads WHERE id = $1 FOR UPDATE', [id])).rows[0] as R.Ticket | undefined;
    if (!t || !R.canView(u, t)) throw new HttpError(404, 'Ticket not found', 'not_found');
    if (!R.canTransition(u, t, b.status)) throw new HttpError(403, 'You cannot move this ticket to that status', 'bad_transition');
    // An agent escalating hands the ticket to the support team: back to the queue, unassigned.
    const release = b.status === 'ESCALATED' && !R.isSupportLead(u.role);
    await c.query(
      `UPDATE support_threads SET status = $2, resolved_at = CASE WHEN $2 = 'RESOLVED' THEN now() ELSE NULL END, updated_at = now(), last_message_at = now(),
              assigned_to = CASE WHEN $3 THEN NULL ELSE assigned_to END WHERE id = $1`,
      [id, b.status, release],
    );
    await botMessage(c, id, Bot.statusLine(b.status), { status: b.status });
    if (note) await addMessage(c, id, { senderId: u.id, role: u.role, body: note, internal: true });
    await audit(c, u.id, 'support_status', String(id), { from: t.status, to: b.status });
  });
  res.json({ ok: true, status: b.status });
});

/** The Sub-Agent desk: who a ticket can be handed to (id and display name only). Read-only. */
supportStaffRouter.get('/assignees', async (_req, res) => {
  const { rows } = await pool.query(`SELECT id, coalesce(full_name, email, phone) AS name FROM users WHERE role = 'sub_admin' AND status::text <> 'frozen' ORDER BY name LIMIT 50`);
  res.json({ assignees: rows });
});

/** Hand a ticket to the Sub-Agent desk (a sub_admin). Tickets and audit rows only: no wallet, ledger or request table is touched. */
const assignSchema = z.object({ assigneeId: z.string().uuid().optional(), note: z.string().max(R.CHAT_MAX).optional() });
supportStaffRouter.patch('/threads/:id/assign', async (req, res) => {
  const b = assignSchema.parse(req.body ?? {});
  const u = actorOf(req), id = ticketIdOf(req);
  const note = b.note ? Bot.cleanText(b.note, Bot.MAX_MESSAGE) : '';
  const out = await withTx(async (c) => {
    const t = (await c.query('SELECT id, customer_id, agent_id, assigned_to, status FROM support_threads WHERE id = $1 FOR UPDATE', [id])).rows[0] as R.Ticket | undefined;
    if (!t || !R.canView(u, t)) throw new HttpError(404, 'Ticket not found', 'not_found');
    if (!R.canAssign(u, t)) throw new HttpError(403, 'You cannot hand over this ticket', 'cannot_assign');
    const target = b.assigneeId ?? (R.isAssignee(u.role) ? u.id : null);
    if (!target) throw new HttpError(400, 'Choose a Sub-Agent to hand this ticket to', 'assignee_required');
    const a = (await c.query('SELECT id, role FROM users WHERE id = $1', [target])).rows[0];
    if (!a || !R.isAssignee(String(a.role))) throw new HttpError(400, 'Tickets can only be handed to a Sub-Agent', 'bad_assignee');
    await c.query(
      `UPDATE support_threads SET assigned_to = $2, status = CASE WHEN status = 'OPEN' THEN 'IN_REVIEW' ELSE status END, updated_at = now(), last_message_at = now() WHERE id = $1`,
      [id, target],
    );
    await addMessage(c, id, { senderId: u.id, role: u.role, body: note || 'Handed to the Sub-Agent desk.', internal: true, meta: { assigned_to: target } });
    await audit(c, u.id, 'support_assign', String(id), { from: t.assigned_to, to: target });
    return { assignedTo: target as string };
  });
  res.json({ ok: true, ...out });
});
