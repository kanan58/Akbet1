import { Router } from 'express';
import { pool } from '../lib/db.js';
import { getWalletSummary } from '../pay/service.js';

// Drop-in replacement for GET /wallet. Never 500s on a missing wallet row.
export const walletRouter = Router();

walletRouter.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `INSERT INTO wallets(user_id) VALUES ($1)
     ON CONFLICT (user_id) DO UPDATE SET user_id = EXCLUDED.user_id
     RETURNING balance::numeric AS balance`,
    [req.user!.id]
  );
  const summary = await getWalletSummary(req.user!.id);
  res.json({
    ...summary,
    balance: Number(rows[0].balance),
  });
});
