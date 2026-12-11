import type { PoolClient } from 'pg';

/**
 * The ONLY place that touches the existing ETB wallet. Implementations must:
 * - run on the supplied client (same DB transaction as the round),
 * - lock the wallet row (SELECT ... FOR UPDATE) before changing it,
 * - be idempotent on `key` (same key => no second ledger entry),
 * - throw InsufficientFundsError when balance < amount.
 * Amounts are positive integer minor units.
 */
export class InsufficientFundsError extends Error {
  constructor() { super('Insufficient balance'); }
}

export interface WalletAdapter {
  debit(c: PoolClient, p: { userId: string; amount: number; key: string; reason: string }): Promise<void>;
  credit(c: PoolClient, p: { userId: string; amount: number; key: string; reason: string }): Promise<void>;
}
