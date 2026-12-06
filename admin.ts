import { Router } from 'express';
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
const SLOT_MAX = { sub_admin: 5, agent: 15 } as const;

// The password is validated here and then used ONLY for the Firebase call.
// It is never stored, returned, or written to audit_log.
// Make sure your request logger does not print request bodies (e.g. pino-http / morgan custom tokens).
const provisionSchema = z.object({
  slot: z.number().int().min(1).max(15),
  email: z.string().max(254),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

const superAdminEmail = () => (process.env.SUPER_ADMIN_EMAIL || 'keolkanan@gmail.com').toLowerCase();

// Turns a Firebase Admin error into an HttpError without leaking details.
const mapFirebaseError = (e: any): never => {
  const code = e?.code;
  if (code === 'auth/email-already-exists') throw new HttpError(409, 'Email already registered');
  if (code === 'auth/invalid-password') throw new HttpError(400, 'Password is not acceptable');
  if (code === 'auth/invalid-email') throw new HttpError(400, 'Invalid email address');
  throw new HttpError(500, 'Could not save the login account');
};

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

// Empty slot -> create the Firebase user (email verified, so they can log in at once) and the Postgres rows.
async function createStaff(actorId: string, role: 'sub_admin' | 'agent', slot: number, mail: string, password: string): Promise<string> {
  const fb = await firebaseAuth()
    .createUser({ email: mail, password, emailVerified: true })
    .catch(mapFirebaseError);

  try {
    let userId = '';
    await withTx(async (c) => {
      const s = await c.query('SELECT user_id FROM staff_slots WHERE role=$1 AND slot=$2 FOR UPDATE', [role, slot]);
      if (!s.rows[0]) throw new HttpError(400, 'Invalid slot');
      if (s.rows[0].user_id) throw new HttpError(409, 'Slot already taken');
      const u = await c.query(
        `INSERT INTO users(email, firebase_uid, role) VALUES ($1,$2,$3) RETURNING id`,
        [mail, fb.uid, role]
      );
      userId = u.rows[0].id;
      await c.query('UPDATE staff_slots SET user_id=$3 WHERE role=$1 AND slot=$2', [role, slot, userId]);
      await c.query('INSERT INTO wallets(user_id) VALUES ($1) ON CONFLICT DO NOTHING', [userId]);
      if (role === 'agent') {
        await c.query('INSERT INTO agent_wallets(agent_id) VALUES ($1) ON CONFLICT DO NOTHING', [userId]);
      }
      await audit(c, actorId, 'staff.create', `${role}:${slot}`, { email: mail });
    });
    return userId;
  } catch (e) {
    await firebaseAuth().deleteUser(fb.uid).catch(() => {}); // don't leave orphan Firebase accounts
    throw e;
  }
}

// Filled slot -> change the email and/or password of the person already in it.
async function updateStaff(actorId: string, role: 'sub_admin' | 'agent', slot: number, mail: string, password: string): Promise<string> {
  let userId = '';
  let uid = '';
  await withTx(async (c) => {
    const s = await c.query('SELECT user_id FROM staff_slots WHERE role=$1 AND slot=$2 FOR UPDATE', [role, slot]);
    if (!s.rows[0]?.user_id) throw new HttpError(409, 'Slot changed. Reload and try again');
    const u = await c.query('SELECT id, email, firebase_uid FROM users WHERE id=$1 AND role=$2 FOR UPDATE', [s.rows[0].user_id, role]);
    if (!u.rows[0]) throw new HttpError(404, 'Staff member not found');
    if (!u.rows[0].firebase_uid) throw new HttpError(409, 'This account has no login linked');
    userId = u.rows[0].id;
    uid = u.rows[0].firebase_uid;

    const previous = String(u.rows[0].email ?? '').toLowerCase();
    if (mail !== previous) {
      const dup = await c.query('SELECT 1 FROM users WHERE lower(email)=$1 AND id<>$2', [mail, userId]);
      if (dup.rows[0]) throw new HttpError(409, 'Email already used by another account');
      await c.query('UPDATE users SET email=$2 WHERE id=$1', [userId, mail]);
    }
    await audit(c, actorId, 'staff.credentials_update', `${role}:${slot}`, {
      email: mail,
      previousEmail: previous,
      passwordChanged: true, // never the password itself
    });
    // Firebase last: if it fails, the transaction rolls back and Postgres stays unchanged.
    await firebaseAuth().updateUser(uid, { email: mail, password, emailVerified: true }).catch(mapFirebaseError);
  });
  // Sign the person out everywhere so an old session cannot outlive the credential change.
  await firebaseAuth().revokeRefreshTokens(uid);
  return userId;
}

// POST /admin/staff/:role {slot,email,password} (super_admin only)
//  - empty slot  -> creates the account (201)
//  - filled slot -> updates email/password of that account (200)
// Response never contains the password or a reset link.
adminRouter.post('/staff/:role', async (req, res) => {
  const role = roleSchema.parse(req.params.role);
  const { slot, email, password } = provisionSchema.parse(req.body);
  const max = SLOT_MAX[role];
  if (slot > max) throw new HttpError(400, `Slot must be 1-${max}`);

  const mail = email.trim().toLowerCase();
  if (!z.string().email().safeParse(mail).success) throw new HttpError(400, 'Invalid email address');
  if (mail === superAdminEmail()) throw new HttpError(400, 'Cannot assign the super admin email');

  const current = await pool.query('SELECT user_id FROM staff_slots WHERE role=$1 AND slot=$2', [role, slot]);
  if (!current.rows[0]) throw new HttpError(400, 'Invalid slot');

  const created = !current.rows[0].user_id;
  const userId = created
    ? await createStaff(req.user!.id, role, slot, mail, password)
    : await updateStaff(req.user!.id, role, slot, mail, password);

  res.status(created ? 201 : 200).json({ ok: true, slot, userId, email: mail });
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
