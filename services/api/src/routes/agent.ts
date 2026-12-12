import { Router } from 'express';
import { z } from 'zod';
import { pool, withTx, HttpError, audit } from '../lib/db.js';
import { requireRole } from '../auth/rbac.js';
import { adjustAgent, adjustCustomer, lockAgent, lockCustomer, record } from '../lib/ledger.js';
import { applyDepositIncrementInTx, assertAgentCycleOpenInTx } from '../agentCycle/cycle.js';

const idem = z.string().min(8).max(100);
const amount = z.number().int().positive().max(100_000_000);
const key = (req: any) => idem.parse(req.header('Idempotency-Key'));

/* ---------------- Agent (role: agent) ---------------- */
export const agentRouter = Router();
agentRouter.use(requireRole('agent'));

agentRouter.get('/me', async (req, res) => {
  const { rows } = await pool.query('SELECT balance::bigint FROM agent_wallets WHERE agent_id=$1', [req.user!.id]);
  res.json({ float: rows[0]?.balance ?? 0 });
});

agentRouter.get('/deposits', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT d.id, u.email AS customer, d.amount::bigint, d.method, d.reference, d.status, d.created_at
       FROM agent_deposits d JOIN users u ON u.id=d.customer_id
      WHERE d.agent_id=$1 ORDER BY (d.status='pending') DESC, d.created_at DESC LIMIT 100`,
    [req.user!.id]
  );
  res.json(rows);
});

agentRouter.get('/withdrawals', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT w.id, u.email AS customer, w.amount::bigint, w.method, w.payout_account, w.status, w.created_at
       FROM agent_withdrawals w JOIN users u ON u.id=w.customer_id
      WHERE w.agent_id=$1 ORDER BY (w.status='pending') DESC, w.created_at DESC LIMIT 100`,
    [req.user!.id]
  );
  res.json(rows);
});

// Approve deposit: agent float -> customer wallet, atomically
agentRouter.post('/deposits/:id/decision', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { decision } = z.object({ decision: z.enum(['approve', 'reject']) }).parse(req.body);
  await withTx(async (c) => {
    const d = (await c.query('SELECT * FROM agent_deposits WHERE id=$1 AND agent_id=$2 FOR UPDATE', [id, req.user!.id])).rows[0];
    if (!d) throw new HttpError(404, 'Deposit not found');
    if (d.status !== 'pending') throw new HttpError(409, `Already ${d.status}`);
    if (decision === 'approve') {
      await assertAgentCycleOpenInTx(c, req.user!.id);   // 50,000-coin cycle: a locked agent cannot complete deposits (409)
      const bal = await lockAgent(c, req.user!.id);
      if (bal < Number(d.amount)) {
        throw new HttpError(422, `Not enough coins. You have ${bal}, need ${d.amount}. Request more coins from the Super Admin.`);
      }
      await lockCustomer(c, d.customer_id);
      await adjustAgent(c, req.user!.id, -Number(d.amount));
      await adjustCustomer(c, d.customer_id, Number(d.amount));
      await record(c, {
        kind: 'deposit',
        from: `agent:${req.user!.id}`,
        to: `customer:${d.customer_id}`,
        amount: Number(d.amount),
        refType: 'agent_deposit',
        refId: id,
        actor: req.user!.id,
        key: `deposit:${id}`,
      });
      await applyDepositIncrementInTx(c, {
        agentId: req.user!.id,
        customerId: d.customer_id,
        source: 'agent_deposits',
        depositId: id,
        depositAmount: String(d.amount),
        actorId: req.user!.id,
      });
    }
    await c.query(`UPDATE agent_deposits SET status=$2, decided_at=now() WHERE id=$1`, [
      id,
      decision === 'approve' ? 'approved' : 'rejected',
    ]);
    await audit(c, req.user!.id, `deposit.${decision}`, id, { amount: Number(d.amount) });
  });
  res.json({ ok: true });
});

// Withdrawal: customer coins were already held at request time. 'paid' -> agent float is credited; 'reject' -> customer refunded.
agentRouter.post('/withdrawals/:id/decision', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { decision } = z.object({ decision: z.enum(['paid', 'reject']) }).parse(req.body);
  await withTx(async (c) => {
    const w = (await c.query('SELECT * FROM agent_withdrawals WHERE id=$1 AND agent_id=$2 FOR UPDATE', [id, req.user!.id])).rows[0];
    if (!w) throw new HttpError(404, 'Withdrawal not found');
    if (w.status !== 'pending') throw new HttpError(409, `Already ${w.status}`);
    const amt = Number(w.amount);
    if (decision === 'paid') {
      await lockAgent(c, req.user!.id);
      await adjustAgent(c, req.user!.id, amt);
      await record(c, {
        kind: 'withdrawal_payout',
        from: `customer:${w.customer_id}`,
        to: `agent:${req.user!.id}`,
        amount: amt,
        refType: 'agent_withdrawal',
        refId: id,
        actor: req.user!.id,
        key: `wd_paid:${id}`,
      });
    } else {
      await lockCustomer(c, w.customer_id);
      await adjustCustomer(c, w.customer_id, amt);
      await record(c, {
        kind: 'withdrawal_refund',
        from: 'hold',
        to: `customer:${w.customer_id}`,
        amount: amt,
        refType: 'agent_withdrawal',
        refId: id,
        actor: req.user!.id,
        key: `wd_refund:${id}`,
      });
    }
    await c.query(`UPDATE agent_withdrawals SET status=$2, decided_at=now() WHERE id=$1`, [
      id,
      decision === 'paid' ? 'paid' : 'rejected',
    ]);
    await audit(c, req.user!.id, `withdrawal.${decision}`, id, { amount: amt });
  });
  res.json({ ok: true });
});

// Agent asks Super Admin for coins (idempotent)
agentRouter.post('/coin-requests', async (req, res) => {
  const body = z.object({ amount, note: z.string().max(300).optional() }).parse(req.body);
  const r = await pool.query(
    `INSERT INTO coin_requests(agent_id, amount, note, idempotency_key) VALUES ($1,$2,$3,$4)
     ON CONFLICT (agent_id, idempotency_key) DO NOTHING RETURNING id`,
    [req.user!.id, body.amount, body.note ?? null, key(req)]
  );
  res.status(r.rowCount ? 201 : 200).json({ ok: true, duplicate: !r.rowCount });
});

agentRouter.get('/coin-requests', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT id, amount::bigint, note, status, created_at FROM coin_requests WHERE agent_id=$1 ORDER BY created_at DESC LIMIT 50',
    [req.user!.id]
  );
  res.json(rows);
});

/* ---------------- Customer (role: customer) ---------------- */
export const customerRouter = Router();
customerRouter.use(requireRole('customer'));

customerRouter.get('/agents', async (_req, res) => {
  const { rows } = await pool.query(`SELECT u.id, u.email FROM users u WHERE u.role='agent' AND NOT u.disabled ORDER BY u.email`);
  res.json(rows);
});

customerRouter.post('/deposits', async (req, res) => {
  const b = z
    .object({ agentId: z.string().uuid(), amount, method: z.string().min(2).max(30), reference: z.string().min(4).max(60) })
    .parse(req.body);
  try {
    const r = await pool.query(
      `INSERT INTO agent_deposits(customer_id, agent_id, amount, method, reference, idempotency_key)
       SELECT $1,$2,$3,$4,$5,$6 WHERE EXISTS (SELECT 1 FROM users WHERE id=$2 AND role='agent' AND NOT disabled)
       ON CONFLICT (customer_id, idempotency_key) DO NOTHING RETURNING id`,
      [req.user!.id, b.agentId, b.amount, b.method, b.reference, key(req)]
    );
    res.status(r.rowCount ? 201 : 200).json({ ok: true });
  } catch (e: any) {
    if (e.code === '23505') throw new HttpError(409, 'This payment reference was already used');
    throw e;
  }
});

// Withdrawal: hold the coins immediately so they cannot be bet or withdrawn twice
customerRouter.post('/withdrawals', async (req, res) => {
  const b = z
    .object({ agentId: z.string().uuid(), amount, method: z.string().min(2).max(30), payoutAccount: z.string().min(4).max(60) })
    .parse(req.body);
  const k = key(req);
  await withTx(async (c) => {
    const dup = await c.query('SELECT 1 FROM agent_withdrawals WHERE customer_id=$1 AND idempotency_key=$2', [req.user!.id, k]);
    if (dup.rowCount) return;
    const ok = await c.query(`SELECT 1 FROM users WHERE id=$1 AND role='agent' AND NOT disabled`, [b.agentId]);
    if (!ok.rowCount) throw new HttpError(400, 'Unknown agent');
    const bal = await lockCustomer(c, req.user!.id);
    if (bal < b.amount) throw new HttpError(422, 'Not enough balance');
    await adjustCustomer(c, req.user!.id, -b.amount);
    const w = await c.query(
      `INSERT INTO agent_withdrawals(customer_id, agent_id, amount, method, payout_account, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [req.user!.id, b.agentId, b.amount, b.method, b.payoutAccount, k]
    );
    await record(c, {
      kind: 'withdrawal_hold',
      from: `customer:${req.user!.id}`,
      to: 'hold',
      amount: b.amount,
      refType: 'agent_withdrawal',
      refId: w.rows[0].id,
      actor: req.user!.id,
      key: `wd_hold:${w.rows[0].id}`,
    });
  });
  res.status(201).json({ ok: true });
});
