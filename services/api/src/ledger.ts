import { withTx, HttpError } from "./db.js";
import { logAdminAudit } from "./audit.js";

// Issues coins to an agent inside a single DB transaction: ledger row + wallet + audit.
// The agent row is locked FIRST, so a double-tap on a phone waits for the first request,
// then sees the saved idempotency key and returns the same result instead of issuing twice.
export async function issueCoins(p: {
  actorId: string;
  actorRole?: string;
  agentId: string;
  amount: number;
  idempotencyKey: string;
  note?: string;
}) {
  if (!(p.amount > 0)) throw new HttpError(400, "Amount must be greater than zero");

  return withTx(async (c) => {
    const lim = await c.query("select value from risk_limits where key = 'max_issue_per_tx'");
    const cap = Number(lim.rows[0]?.value);
    if (Number.isFinite(cap) && p.amount > cap) throw new HttpError(400, "Amount above the per-issue limit");

    const agent = await c.query(
      "select id from users where id = $1 and role = 'agent' and status = 'active' for update",
      [p.agentId]);
    if (!agent.rowCount) throw new HttpError(404, "Agent not found or not active");

    const dup = await c.query("select id, to_user, amount from ledger where idempotency_key = $1", [p.idempotencyKey]);
    if (dup.rowCount) {
      const d = dup.rows[0];
      if (d.to_user !== p.agentId || Number(d.amount) !== Number(p.amount)) {
        throw new HttpError(409, "This request key was already used for a different issue", "IDEMPOTENCY_CONFLICT");
      }
      const cur = await c.query("select balance from wallets where user_id = $1", [p.agentId]);
      return { duplicate: true, ledgerId: d.id, agentBalance: cur.rows[0]?.balance ?? "0.00" };
    }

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
