import { withTx, HttpError } from "./db.js";
import { logAdminAudit } from "./audit.js";

// Issues coins to an agent inside a single DB transaction: ledger row + wallet + audit.
// idempotencyKey makes a retried request safe (no double issue).
export async function issueCoins(p: {
  actorId: string;
  actorRole?: string;
  agentId: string;
  amount: number;
  idempotencyKey: string;
  note?: string;
}) {
  return withTx(async (c) => {
    const lim = await c.query("select value from risk_limits where key = 'max_issue_per_tx'");
    if (p.amount > Number(lim.rows[0].value))
      throw new HttpError(400, "Amount above the per-issue limit");

    const dup = await c.query("select id from ledger where idempotency_key = $1", [p.idempotencyKey]);
    if (dup.rowCount) {
      return { duplicate: true, ledgerId: dup.rows[0].id };
    }

    const agent = await c.query(
      "select id from users where id = $1 and role = 'agent' and status = 'active' for update",
      [p.agentId]);
    if (!agent.rowCount) throw new HttpError(404, "Agent not found or not active");

    const prevWallet = await c.query("select balance from wallets where user_id = $1 for update", [p.agentId]);
    const beforeBalance = Number(prevWallet.rows[0]?.balance ?? 0);

    const led = await c.query(
      `insert into ledger(from_user, to_user, amount, type, note, idempotency_key, created_by)
       values (null, $1, $2, 'issue', $3, $4, $5) returning id`,
      [p.agentId, p.amount, p.note ?? null, p.idempotencyKey, p.actorId]);

    const w = await c.query(
      `insert into wallets(user_id, balance) values ($1, $2)
       on conflict (user_id) do update set balance = wallets.balance + excluded.balance
       returning balance`, [p.agentId, p.amount]);

    await c.query(
      "insert into audit_log(actor, action, details) values ($1, 'issue_coins', $2)",
      [p.actorId, JSON.stringify({ agentId: p.agentId, amount: p.amount, ledgerId: led.rows[0].id })]);

    await logAdminAudit(c, {
      actorId: p.actorId,
      actorRole: p.actorRole ?? "super_admin",
      action: "issue_coins",
      targetId: p.agentId,
      beforeState: { balance: beforeBalance },
      afterState: { balance: Number(w.rows[0].balance), amount: p.amount, note: p.note ?? null, ledgerId: led.rows[0].id },
    });

    return { duplicate: false, ledgerId: led.rows[0].id, agentBalance: w.rows[0].balance };
  });
}
