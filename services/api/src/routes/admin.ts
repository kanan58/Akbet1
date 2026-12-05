import { Router } from 'express';
import crypto from 'crypto';
import { getAuth } from 'firebase-admin/auth';
import { z } from 'zod';
import { ensureFirebaseAdmin } from '../firebaseAdmin.js';
import { pool, withTx, HttpError, audit } from '../lib/db.js';
import { requireRole } from '../auth/rbac.js';
import { adjustAgent, lockAgent, record } from '../lib/ledger.js';

export const adminRouter = Router();
adminRouter.use(requireRole('super_admin'));

const firebaseAuth = () => {
  ensureFirebaseAdmin();
  return getAuth();
};

const roleSchema = z.enum(['sub_admin', 'agent']);
const createSchema = z.object({ slot: z.number().int().min(1).max(15), email: z.string().email().max(254) });

// GET /admin/staff?role=sub_admin|agent -> all slots (filled + empty)
adminRouter.get('/staff', async (req, res) => {
  const role = roleSchema.parse(req.query.role);
  const { rows } = await pool.query(
    `SELECT s.slot, u.id AS user_id, u.email, u.disabled, u.id IS NOT NULL AS assigned,
            s.created_at, COALESCE(a.balance,0)::bigint AS float
       FROM staff_slots s
       LEFT JOIN users u ON u.id = s.user_id
       LEFT JOIN agent_wallets a ON a.agent_id = u.id
      WHERE s.role = $1 ORDER BY s.slot`,
    [role]
  );
  res.json(rows);
});

// POST /admin/staff/:role {slot,email} -> creates Firebase user (random unused password), returns one-time set-password link
adminRouter.post('/staff/:role', async (req, res) => {
  const role = roleSchema.parse(req.params.role);
  const { slot, email } = createSchema.parse(req.body);
  const max = role === 'sub_admin' ? 5 : 15;
  if (slot > max) throw new HttpError(400, `Slot must be 1-${max}`);
  const mail = email.toLowerCase();
  if (mail === (process.env.SUPER_ADMIN_EMAIL || 'keolkanan@gmail.com').toLowerCase()) {
    throw new HttpError(400, 'Cannot assign the super admin email');
  }

  const fb = await firebaseAuth()
    .createUser({
      email: mail,
      emailVerified: true,
      password: crypto.randomBytes(24).toString('base64url'),
    })
    .catch((e: any) => {
      throw new HttpError(409, e?.code === 'auth/email-already-exists' ? 'Email already registered' : 'Could not create account');
    });

  try {
    await withTx(async (c) => {
      const s = await c.query('SELECT user_id FROM staff_slots WHERE role=$1 AND slot=$2 FOR UPDATE', [role, slot]);
      if (!s.rows[0]) throw new HttpError(400, 'Invalid slot');
      if (s.rows[0].user_id) throw new HttpError(409, 'Slot already taken');
      const u = await c.query(
        `INSERT INTO users(email, firebase_uid, role) VALUES ($1,$2,$3) RETURNING id`,
        [mail, fb.uid, role]
      );
      await c.query('UPDATE staff_slots SET user_id=$3 WHERE role=$1 AND slot=$2', [role, slot, u.rows[0].id]);
      await c.query('INSERT INTO wallets(user_id) VALUES ($1) ON CONFLICT DO NOTHING', [u.rows[0].id]);
      if (role === 'agent') {
        await c.query('INSERT INTO agent_wallets(agent_id) VALUES ($1) ON CONFLICT DO NOTHING', [u.rows[0].id]);
      }
      await audit(c, req.user!.id, 'staff.create', `${role}:${slot}`, { email: mail });
    });
  } catch (e) {
    await firebaseAuth().deleteUser(fb.uid).catch(() => {}); // don't leave orphan Firebase accounts
    throw e;
  }
  const link = await firebaseAuth().generatePasswordResetLink(mail);
  res.status(201).json({ resetLink: link }); // shown once, never stored
});

// POST /admin/staff/:userId/reset-link -> new password-reset link (no plaintext passwords anywhere)
adminRouter.post('/staff/:userId/reset-link', async (req, res) => {
  const id = z.string().uuid().parse(req.params.userId);
  const { rows } = await pool.query(
    `SELECT email, role FROM users WHERE id=$1 AND role IN ('sub_admin','agent')`,
    [id]
  );
  if (!rows[0] || !rows[0].email) throw new HttpError(404, 'Staff member not found');
  const link = await firebaseAuth().generatePasswordResetLink(rows[0].email);
  await audit(pool, req.user!.id, 'staff.reset_link', id);
  res.json({ resetLink: link });
});

// POST /admin/staff/:userId/disable {disabled:boolean} -> block/unblock (also revokes sessions)
adminRouter.post('/staff/:userId/disable', async (req, res) => {
  const id = z.string().uuid().parse(req.params.userId);
  const { disabled } = z.object({ disabled: z.boolean() }).parse(req.body);
  const { rows } = await pool.query(
    `UPDATE users
        SET disabled = $2,
            status = CASE WHEN $2 THEN 'frozen' ELSE 'active' END
      WHERE id = $1 AND role IN ('sub_admin','agent')
      RETURNING firebase_uid`,
    [id, disabled]
  );
  if (!rows[0]) throw new HttpError(404, 'Staff member not found');
  if (rows[0].firebase_uid) {
    await firebaseAuth().updateUser(rows[0].firebase_uid, { disabled });
    if (disabled) await firebaseAuth().revokeRefreshTokens(rows[0].firebase_uid);
  }
  await audit(pool, req.user!.id, disabled ? 'staff.disable' : 'staff.enable', id);
  res.json({ ok: true });
});

// GET /admin/coin-requests?status=pending
adminRouter.get('/coin-requests', async (req, res) => {
  const status = z.enum(['pending', 'approved', 'rejected']).optional().parse(req.query.status);
  const { rows } = await pool.query(
    `SELECT r.id, u.email AS agent_email, r.amount::bigint, r.note, r.status, r.created_at, r.decided_at
       FROM coin_requests r JOIN users u ON u.id = r.agent_id
      WHERE ($1::text IS NULL OR r.status = $1) ORDER BY r.created_at DESC LIMIT 200`,
    [status ?? null]
  );
  res.json(rows);
});

// POST /admin/coin-requests/:id/decision {decision:'approve'|'reject'}
adminRouter.post('/coin-requests/:id/decision', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { decision } = z.object({ decision: z.enum(['approve', 'reject']) }).parse(req.body);
  await withTx(async (c) => {
    const r = (await c.query('SELECT * FROM coin_requests WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!r) throw new HttpError(404, 'Request not found');
    if (r.status !== 'pending') throw new HttpError(409, `Already ${r.status}`);
    if (decision === 'approve') {
      await lockAgent(c, r.agent_id);
      await adjustAgent(c, r.agent_id, Number(r.amount));
      await record(c, {
        kind: 'agent_topup',
        from: 'treasury',
        to: `agent:${r.agent_id}`,
        amount: Number(r.amount),
        refType: 'coin_request',
        refId: id,
        actor: req.user!.id,
        key: `coin_request:${id}`,
      });
    }
    await c.query(`UPDATE coin_requests SET status=$2, decided_by=$3, decided_at=now() WHERE id=$1`, [
      id,
      decision === 'approve' ? 'approved' : 'rejected',
      req.user!.id,
    ]);
    await audit(c, req.user!.id, `coin_request.${decision}`, id, { amount: Number(r.amount), agent: r.agent_id });
  });
  res.json({ ok: true });
});
