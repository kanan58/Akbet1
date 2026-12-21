// Read-only: the biggest REAL win per game in the last 24 hours, for the "Today's Big Winner" badge on the lobby tiles.
// Aggregates only (game id + amount): no user ids, no names. Nothing here writes to wallets, the ledger or game_rounds.
import { Router } from 'express';
import { pool } from '../lib/db.js';

export const bigWinnersRouter = Router();
let cache: { at: number; body: object } | null = null;      // one query a minute, however many phones ask

bigWinnersRouter.get('/', async (_req, res) => {
  if (!cache || Date.now() - cache.at > 60_000) {
    const { rows } = await pool.query(
      `SELECT game_id, max(payout)::float8 AS amount FROM game_rounds
       WHERE status = 'won' AND payout > 0 AND created_at > now() - interval '24 hours' GROUP BY game_id`,
    );
    const winners: Record<string, number> = {};
    for (const r of rows) winners[String(r.game_id)] = Number(r.amount);
    cache = { at: Date.now(), body: { winners, windowHours: 24, asOf: new Date().toISOString() } };
  }
  res.set('Cache-Control', 'private, max-age=60').json(cache.body);
});
