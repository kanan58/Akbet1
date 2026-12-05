import { Router } from 'express';
import { pool } from '../lib/db.js';
import { requireRole } from '../auth/rbac.js';

// Read-only (GET only). Sub-admins and super admin.
export const monitorRouter = Router();
monitorRouter.use(requireRole('sub_admin', 'super_admin'));

monitorRouter.get('/health', async (_req, res) => {
  const t = Date.now();
  let db = true;
  await pool.query('SELECT 1').catch(() => { db = false; });
  const e = await pool
    .query(
      `SELECT count(*) FILTER (WHERE created_at > now() - interval '1 hour')::int AS errors_1h,
              count(*) FILTER (WHERE created_at > now() - interval '24 hours')::int AS errors_24h
         FROM api_error_log`
    )
    .catch(() => ({ rows: [{ errors_1h: -1, errors_24h: -1 }] }));
  res.json({ api: 'ok', db: db ? 'ok' : 'down', dbLatencyMs: Date.now() - t, ...e.rows[0], at: new Date().toISOString() });
});

monitorRouter.get('/errors', async (_req, res) => {
  const { rows } = await pool.query(
    'SELECT id, method, path, status, message, created_at FROM api_error_log ORDER BY created_at DESC LIMIT 100'
  );
  res.json(rows);
});

monitorRouter.get('/customers', async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT u.email, COALESCE(w.balance,0)::bigint AS balance, u.disabled
       FROM users u LEFT JOIN wallets w ON w.user_id=u.id
      WHERE u.role='customer' ORDER BY u.id DESC LIMIT 100`
  );
  res.json(rows);
});

monitorRouter.get('/agents', async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT u.email, COALESCE(a.balance,0)::bigint AS float,
            (SELECT count(*) FROM agent_deposits d WHERE d.agent_id=u.id AND d.status='pending')::int AS pending_deposits,
            (SELECT count(*) FROM agent_withdrawals x WHERE x.agent_id=u.id AND x.status='pending')::int AS pending_withdrawals
       FROM users u LEFT JOIN agent_wallets a ON a.agent_id=u.id
      WHERE u.role='agent' ORDER BY u.email`
  );
  res.json(rows);
});
