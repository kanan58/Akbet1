// VIP engine: reads the player's confirmed deposits and wagered turnover from the ledger, works out the level, and pays each
// level's bonus ONCE. The server decides everything; the app only displays what GET /me/profile and GET /me/vip-levels return.
//
// Ledger safety
//  * deposits  = ledger rows type 'deposit' to the player (rows exist only after a deposit was approved), minus simulated test deposits
//  * turnover  = ledger rows type 'bet' from the player, minus voided-round refunds (the same definition the withdrawal rule uses)
//  * a level pays once: vip_level_claims has primary key (user_id, level), it is written BEFORE any money moves, and the ledger row
//    carries the unique key "vip:<user>:<level>", so even two racing requests (or a retry after a crash) cannot pay twice
//  * the bonus goes to wallets.bonus_balance with bonus_wagering_remaining += 3x bonus; withdrawals already refuse bonus coins until
//    that wagering is done (see createWithdrawal in pay/service.ts), and bonus rows are type 'bonus' so they never count as a deposit
//  * nothing is paid to a frozen/closed account, a wallet-locked account, a non-customer, or while the promotion is switched off
import type { PoolClient } from "pg";
import { pool, withTx, HttpError } from "../lib/db.js";
import { logAdminAudit } from "../audit.js";
import { MAX_LEVEL, buildVipView, computeLevel, levelBonusEtb, levelsToGrant, round2, wageringFor, type VipView } from "./levels.js";

type Q = Pick<PoolClient, "query">;
export const PROMO_KEY = "vip_promo_enabled";

export async function getTotals(db: Q, userId: string): Promise<{ deposit: number; turnover: number }> {
  const r = await db.query(
    `select
       coalesce((select sum(l.amount) from ledger l
                   left join deposit_requests d on d.id = l.ref_id
                  where l.type = 'deposit' and l.to_user = $1 and coalesce(d.is_simulated, false) = false), 0) as deps,
       coalesce((select sum(amount) from ledger where type = 'bet' and from_user = $1), 0)
       - coalesce((select sum(l.amount) from ledger l join game_rounds g on g.id = l.ref_id
                    where l.type = 'refund' and l.to_user = $1 and g.user_id = $1), 0) as bets`,
    [userId],
  );
  return { deposit: round2(Number(r.rows[0].deps)), turnover: Math.max(0, round2(Number(r.rows[0].bets))) };
}

export async function isPromoEnabled(db: Q): Promise<boolean> {
  const r = await db.query("select value from risk_limits where key = $1", [PROMO_KEY]);
  return r.rowCount ? Number(r.rows[0].value) !== 0 : true;
}

async function claimedLevels(db: Q, userId: string): Promise<number[]> {
  const r = await db.query("select level from vip_level_claims where user_id = $1 order by level", [userId]);
  return r.rows.map((x) => Number(x.level));
}

/** Pays the listed levels that have not been paid. Returns the levels that were paid by THIS call. */
export async function grantLevels(userId: string, levels: number[], totals: { deposit: number; turnover: number }): Promise<number[]> {
  if (!levels.length) return [];
  return withTx(async (c) => {
    const u = await c.query("select role, status, wallet_locked from users where id = $1 for update", [userId]);
    const row = u.rows[0];
    if (!row || row.role !== "customer" || row.status !== "active" || row.wallet_locked) return [];
    if (!(await isPromoEnabled(c))) return [];
    await c.query("insert into wallets(user_id) values ($1) on conflict do nothing", [userId]);
    await c.query("select balance from wallets where user_id = $1 for update", [userId]);
    const paid: number[] = [];
    for (const level of [...levels].sort((a, b) => a - b)) {
      if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) continue;
      const bonus = levelBonusEtb(level);
      const wager = wageringFor(bonus);
      const claim = await c.query(
        `insert into vip_level_claims (user_id, level, bonus_etb, wagering_required_etb, deposit_snapshot_etb, turnover_snapshot_etb)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (user_id, level) do nothing
         returning level`,
        [userId, level, bonus, wager, totals.deposit, totals.turnover],
      );
      if (!claim.rowCount) continue; // already paid (another request got there first)
      await c.query(
        `insert into ledger (from_user, to_user, amount, type, note, idempotency_key, created_by)
         values (null, $1, $2, 'bonus', $3, $4, $1)`,
        [userId, bonus, `VIP level ${level} bonus`, `vip:${userId}:${level}`],
      );
      await c.query(
        `update wallets
            set balance = balance + $2,
                bonus_balance = bonus_balance + $2,
                bonus_wagering_remaining = bonus_wagering_remaining + $3
          where user_id = $1`,
        [userId, bonus, wager],
      );
      await c.query("insert into audit_log (actor, action, details) values ($1, 'vip_bonus_granted', $2::jsonb)", [
        userId,
        JSON.stringify({ level, bonus, wageringRequired: wager, depositEtb: totals.deposit, turnoverEtb: totals.turnover }),
      ]);
      paid.push(level);
    }
    return paid;
  });
}

/**
 * The player's VIP view. With grant = true (the default) any unlocked level that has not been paid yet is paid first, so the
 * answer always shows the real, current state. Admin screens pass grant = false: looking never pays.
 */
export async function getVipView(userId: string, opts: { grant?: boolean } = {}): Promise<VipView> {
  const grant = opts.grant !== false;
  const [totals, enabled] = await Promise.all([getTotals(pool, userId), isPromoEnabled(pool)]);
  let claimed = await claimedLevels(pool, userId);
  const level = computeLevel(totals.deposit, totals.turnover);
  if (grant && enabled) {
    const missing = levelsToGrant(level, claimed);
    if (missing.length && (await grantLevels(userId, missing, totals)).length) claimed = await claimedLevels(pool, userId);
  }
  return buildVipView({ deposit: totals.deposit, turnover: totals.turnover, claimed, promoEnabled: enabled });
}

// ---------------------------------------------------------------- Super Admin
export async function vipStats() {
  const [levels, tops, totals, customers, liability, enabled] = await Promise.all([
    pool.query("select level, count(*)::int as claims, coalesce(sum(bonus_etb), 0) as bonus_etb from vip_level_claims group by level order by level"),
    pool.query("select top as level, count(*)::int as players from (select user_id, max(level) as top from vip_level_claims group by user_id) t group by top order by top"),
    pool.query("select count(distinct user_id)::int as players, coalesce(sum(bonus_etb), 0) as bonus_etb, coalesce(sum(wagering_required_etb), 0) as wagering_etb, count(*)::int as claims from vip_level_claims"),
    pool.query("select count(*)::int as n from users where role = 'customer'"),
    pool.query("select coalesce(sum(bonus_balance), 0) as bonus_balance, coalesce(sum(bonus_wagering_remaining), 0) as wagering_remaining from wallets"),
    isPromoEnabled(pool),
  ]);
  return {
    promoEnabled: enabled,
    customers: customers.rows[0].n as number,
    playersWithBonus: totals.rows[0].players as number,
    claims: totals.rows[0].claims as number,
    bonusGrantedEtb: round2(Number(totals.rows[0].bonus_etb)),
    wageringRequiredEtb: round2(Number(totals.rows[0].wagering_etb)),
    bonusBalanceOutstandingEtb: round2(Number(liability.rows[0].bonus_balance)),
    wageringRemainingEtb: round2(Number(liability.rows[0].wagering_remaining)),
    claimsByLevel: levels.rows.map((r) => ({ level: Number(r.level), claims: r.claims as number, bonusEtb: round2(Number(r.bonus_etb)) })),
    playersByTopLevel: tops.rows.map((r) => ({ level: Number(r.level), players: r.players as number })),
  };
}

export async function setPromoEnabled(actor: { id: string; role: string }, enabled: boolean) {
  return withTx(async (c) => {
    const before = await isPromoEnabled(c);
    await c.query(
      `insert into risk_limits (key, value, updated_by, updated_at) values ($1, $2, $3, now())
       on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
      [PROMO_KEY, enabled ? 1 : 0, actor.id],
    );
    await logAdminAudit(c as any, { actorId: actor.id, actorRole: actor.role, action: "vip_promo_toggle", targetId: PROMO_KEY, beforeState: { enabled: before }, afterState: { enabled } });
    return { enabled, previous: before };
  });
}

export async function assertCustomer(userId: string) {
  const r = await pool.query("select role from users where id = $1", [userId]);
  if (!r.rowCount) throw new HttpError(404, "User not found");
  if (r.rows[0].role !== "customer") throw new HttpError(400, "VIP levels apply to customer accounts only");
}
