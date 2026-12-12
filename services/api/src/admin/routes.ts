import { Router } from "express";
import { z } from "zod";
import { pool, withTx, HttpError } from "../db.js";
import { normalizeEmail } from "../authGate.js";
import { logAdminAudit } from "../audit.js";
import { issueCoins } from "../ledger.js";
import { refreshOdds, settleResults } from "../sports/service.js";
import { reconciliation } from "../pay/service.js";

const uid = (req: any): string => req.user.id;
const audit = (c: any, actor: string, action: string, details: object) =>
  c.query("insert into audit_log(actor, action, details) values ($1,$2,$3)", [actor, action, JSON.stringify(details)]);

// ---------- super admin only ----------
export const adminExtraRouter = Router();

const emailField = z.string().trim().email().max(120).transform(normalizeEmail);

// Creates the account row for an agent or sub-admin. The person then registers in the app with
// exactly this email, verifies it, and is linked to this row (role and wallet stay as set here).
export async function createStaffAccount(actor: string,
  b: { email: string; phone?: string; fullName: string; role: "agent" | "sub_admin" },
  actorRole = "super_admin") {
  try {
    return await withTx(async (c) => {
      const q = await c.query(
        "insert into users(email, phone, full_name, role) values ($1,$2,$3,$4) returning id",
        [b.email, b.phone ?? null, b.fullName, b.role]);
      const id = q.rows[0].id as string;
      await c.query("insert into wallets(user_id) values ($1) on conflict do nothing", [id]);
      await audit(c, actor, "create_" + b.role, { id, email: b.email });
      await logAdminAudit(c, {
        actorId: actor,
        actorRole,
        action: "create_" + b.role,
        targetId: id,
        beforeState: null,
        afterState: { id, email: b.email, fullName: b.fullName, role: b.role },
      });
      return id;
    });
  } catch (e: any) {
    if (e instanceof HttpError && e.status === 409) throw new HttpError(409, "That email or phone is already registered");
    if (e?.code === "23505") throw new HttpError(409, "That email or phone is already registered");
    throw e;
  }
}

adminExtraRouter.post("/staff", async (req, res) => {
  const b = z.object({
    email: emailField,
    phone: z.string().regex(/^\+251\d{9}$/).optional(),
    fullName: z.string().min(2).max(80),
    role: z.enum(["agent", "sub_admin"]),
  }).parse(req.body);
  res.status(201).json({ id: await createStaffAccount(uid(req), b, req.user!.role) });
});

adminExtraRouter.get("/users", async (req, res) => {
  const term = z.string().max(60).parse(req.query.q ?? "").trim();
  const roleFilter = z.enum(["", "customer", "agent", "sub_admin", "super_admin"]).parse(req.query.role ?? "");
  const like = "%" + term.replace(/[\\%_]/g, "\\$&") + "%";
  const q = await pool.query(
    `select u.id, u.full_name, u.email, u.phone, u.role, u.status, u.agent_id, coalesce(w.balance, 0) as balance, u.created_at
     from users u left join wallets w on w.user_id = u.id
     where ($1 = '' or u.role = $1)
       and ($2 = '' or coalesce(u.email,'') ilike $3 escape '\\' or coalesce(u.phone,'') like $3 escape '\\' or coalesce(u.full_name,'') ilike $3 escape '\\')
     order by u.created_at desc limit 50`,
    [roleFilter, term, like]);
  res.json(q.rows);
});

adminExtraRouter.put("/users/:id/role", async (req, res) => {
  const targetId = z.string().uuid().parse(req.params.id);
  const b = z.object({
    role: z.enum(["customer", "agent", "sub_admin", "super_admin"]),
    reason: z.string().min(3).max(200).optional(),
  }).parse(req.body);
  if (targetId === uid(req)) throw new HttpError(400, "You cannot change your own role");

  await withTx(async (c) => {
    const prev = await c.query("select id, role, email, full_name from users where id = $1 for update", [targetId]);
    if (!prev.rowCount) throw new HttpError(404, "User not found");
    const oldRole = prev.rows[0].role;
    await c.query("update users set role = $2 where id = $1", [targetId, b.role]);
    await audit(c, uid(req), "set_role", { userId: targetId, from: oldRole, to: b.role, reason: b.reason });
    await logAdminAudit(c, {
      actorId: uid(req),
      actorRole: req.user!.role,
      action: "change_user_role",
      targetId,
      beforeState: { role: oldRole },
      afterState: { role: b.role, reason: b.reason ?? null },
    });
  });
  res.json({ ok: true, role: b.role });
});

// Set or change the login email of an existing account (for example an old phone-only agent).
// The old login is detached; the person registers with the new email and verifies it.
adminExtraRouter.put("/users/:id/email", async (req, res) => {
  const targetId = z.string().uuid().parse(req.params.id);
  const { email } = z.object({ email: emailField }).parse(req.body);
  if (targetId === uid(req)) throw new HttpError(400, "You cannot change your own email here");
  try {
    await withTx(async (c) => {
      const prev = await c.query("select id, email, role from users where id = $1 and role <> 'super_admin' for update", [targetId]);
      if (!prev.rowCount) throw new HttpError(404, "User not found");
      await c.query("update users set email = $2, firebase_uid = null where id = $1", [targetId, email]);
      await audit(c, uid(req), "set_email", { userId: targetId, email });
      await logAdminAudit(c, {
        actorId: uid(req),
        actorRole: req.user!.role,
        action: "set_user_email",
        targetId,
        beforeState: { email: prev.rows[0].email },
        afterState: { email },
      });
    });
  } catch (e: any) {
    if (e instanceof HttpError && e.status === 409) throw new HttpError(409, "That email is already used by another account");
    if (e?.code === "23505") throw new HttpError(409, "That email is already used by another account");
    throw e;
  }
  res.json({ ok: true });
});

adminExtraRouter.get("/risk", async (_req, res) => {
  res.json((await pool.query("select key, value, updated_at from risk_limits order by key")).rows);
});
adminExtraRouter.put("/risk", async (req, res) => {
  const b = z.object({ key: z.string(), value: z.number().min(0), reason: z.string().min(3).max(200) }).parse(req.body);
  await withTx(async (c) => {
    const prev = await c.query("select key, value from risk_limits where key = $1 for update", [b.key]);
    if (!prev.rowCount) throw new HttpError(404, "Unknown limit");
    await c.query("update risk_limits set value=$2, updated_by=$3, updated_at=now() where key=$1", [b.key, b.value, uid(req)]);
    await audit(c, uid(req), "risk_limit", b);
    await logAdminAudit(c, {
      actorId: uid(req),
      actorRole: req.user!.role,
      action: "update_risk_limit",
      targetId: b.key,
      beforeState: { value: Number(prev.rows[0].value) },
      afterState: { value: b.value, reason: b.reason },
    });
  });
  res.json({ ok: true });
});

adminExtraRouter.post("/sports/sync", async (req, res) => {
  const result = await refreshOdds();
  await logAdminAudit(pool, {
    actorId: uid(req),
    actorRole: req.user!.role,
    action: "manual_sports_sync",
    targetId: "sports_odds",
    afterState: result,
  });
  res.json(result);
});

adminExtraRouter.post("/sports/settle", async (req, res) => {
  const result = await settleResults();
  await logAdminAudit(pool, {
    actorId: uid(req),
    actorRole: req.user!.role,
    action: "manual_sports_settle",
    targetId: "sports_bets",
    afterState: result,
  });
  res.json(result);
});

adminExtraRouter.get("/reconciliation", async (req, res) => {
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.query.day ?? new Date().toISOString().slice(0, 10));
  const [mismatches, byType, balances, agents] = await Promise.all([
    pool.query(
      `select w.user_id, w.balance, coalesce(i.s,0) - coalesce(o.s,0) as ledger_balance
       from wallets w
       left join (select to_user u, sum(amount) s from ledger where to_user is not null group by 1) i on i.u = w.user_id
       left join (select from_user u, sum(amount) s from ledger where from_user is not null group by 1) o on o.u = w.user_id
       where w.balance <> coalesce(i.s,0) - coalesce(o.s,0)`),
    pool.query(
      `select type, count(*)::int as count, coalesce(sum(amount),0) as total
       from ledger group by type order by type`),
    pool.query(
      `select
         coalesce((select sum(w.balance) from wallets w join users u on u.id=w.user_id where u.role='customer'),0) as customer_balance,
         coalesce((select sum(w.balance) from wallets w join users u on u.id=w.user_id where u.role='agent'),0) as agent_balance,
         coalesce((select sum(w.balance) from wallets w),0) as total_wallet_balance,
         coalesce((select sum(bet) - sum(payout) from game_rounds where status <> 'open'),0) as casino_ggr,
         coalesce((select sum(stake) - sum(payout) from sports_bets where status <> 'open'),0) as sports_ggr`),
    reconciliation(day),
  ]);
  res.json({
    day,
    integrityOk: mismatches.rowCount === 0,
    mismatches: mismatches.rows,
    summary: balances.rows[0],
    ledgerByType: byType.rows,
    agents,
  });
});

adminExtraRouter.get("/audit-logs", async (req, res) => {
  const limit = z.coerce.number().int().min(1).max(200).default(100).parse(req.query.limit ?? 100);
  const action = z.string().max(60).parse(req.query.action ?? "").trim();
  const actorRole = z.string().max(30).parse(req.query.actorRole ?? "").trim();
  const q = await pool.query(
    `select l.id, l.actor_id, coalesce(u.email, u.full_name, u.phone, l.actor_id::text) as actor_label,
            l.actor_role, l.action, l.target_id, l.before_state, l.after_state, l.created_at
     from admin_audit_logs l
     left join users u on u.id = l.actor_id
     where ($1 = '' or l.action = $1)
       and ($2 = '' or l.actor_role = $2)
     order by l.created_at desc
     limit $3`,
    [action, actorRole, limit],
  );
  res.json(q.rows);
});

// ---------- sub-admins and super admin (read + freeze + agent assignment/topup) ----------
export const opsExtraRouter = Router();

opsExtraRouter.get("/overview", async (_req, res) => {
  const day = (n: number) => pool.query(
    `select game_id, count(*)::int rounds, sum(bet) staked, sum(payout) paid, sum(bet) - sum(payout) house_profit
     from game_rounds where status <> 'open'
     and (created_at at time zone 'Africa/Addis_Ababa')::date >= (now() at time zone 'Africa/Addis_Ababa')::date - $1::int
     group by game_id order by game_id`, [n]);
  const s = await pool.query(
    `select
      (select count(*)::int from users where role='customer') customers,
      (select count(*)::int from users where role='agent' and status='active') agents,
      (select coalesce(sum(w.balance),0) from wallets w join users u on u.id=w.user_id where u.role='customer') customer_coins,
      (select coalesce(sum(w.balance),0) from wallets w join users u on u.id=w.user_id where u.role='agent') agent_coins,
      (select coalesce(sum(amount),0) from ledger where type='issue') total_issued,
      (select count(*)::int from deposit_requests where status='pending') pending_deposits,
      (select count(*)::int from withdraw_requests where status='pending') pending_withdrawals,
      (select count(*)::int from fraud_alerts where not resolved) open_alerts,
      (select coalesce(sum(bet),0) from game_rounds where status='open') open_bets,
      (select count(*)::int from game_rounds where status='open') open_game_rounds,
      (select coalesce(sum(stake),0) from sports_bets where (created_at at time zone 'Africa/Addis_Ababa')::date = (now() at time zone 'Africa/Addis_Ababa')::date) sports_today_staked,
      (select coalesce(sum(payout),0) from sports_bets where status <> 'open' and (created_at at time zone 'Africa/Addis_Ababa')::date = (now() at time zone 'Africa/Addis_Ababa')::date) sports_today_paid,
      (select coalesce(sum(stake),0) from sports_bets where (created_at at time zone 'Africa/Addis_Ababa')::date >= (now() at time zone 'Africa/Addis_Ababa')::date - 6) sports_week_staked,
      (select coalesce(sum(payout),0) from sports_bets where status <> 'open' and (created_at at time zone 'Africa/Addis_Ababa')::date >= (now() at time zone 'Africa/Addis_Ababa')::date - 6) sports_week_paid`);
  res.json({ ...s.rows[0], today: (await day(0)).rows, week: (await day(6)).rows });
});

opsExtraRouter.get("/games/active", async (_req, res) => {
  const q = await pool.query(
    `select g.id, g.game_id, g.bet, g.rtp_used, g.created_at, coalesce(u.email, u.phone, u.full_name) as player
     from game_rounds g join users u on u.id = g.user_id
     where g.status = 'open'
     order by g.created_at desc limit 50`);
  res.json(q.rows);
});

opsExtraRouter.get("/agents", async (_req, res) => {
  const q = await pool.query(
    `select u.id, u.full_name, u.email, u.phone, u.status, w.balance,
       (select count(*)::int from deposit_requests d where d.agent_id=u.id and d.status='pending') pending_deposits,
       (select count(*)::int from withdraw_requests x where x.agent_id=u.id and x.status='pending') pending_withdrawals,
       (select count(*)::int from users c where c.agent_id=u.id and c.role='customer') assigned_players,
       cs.cycle_no, cs.cycle_accumulated::text as cycle_accumulated, cs.remaining_to_50k::text as remaining_to_50k,
       coalesce(cs.alert_40k_triggered, false) as alert_40k_triggered, cs.alert_40k_triggered_at,
       coalesce(cs.is_locked_50k, false) as is_locked_50k, cs.locked_50k_at
     from users u left join wallets w on w.user_id=u.id
     left join agent_coin_cycle_state cs on cs.agent_id = u.id
     where u.role='agent' order by u.full_name`);
  res.json(q.rows);
});

opsExtraRouter.post("/assign-agent", async (req, res) => {
  const b = z.object({
    customerId: z.string().uuid(),
    agentId: z.string().uuid().nullable(),
  }).parse(req.body);
  await withTx(async (c) => {
    const cust = await c.query("select id, agent_id from users where id = $1 and role = 'customer' for update", [b.customerId]);
    if (!cust.rowCount) throw new HttpError(404, "Customer not found");
    if (b.agentId) {
      const ag = await c.query("select 1 from users where id = $1 and role = 'agent' and status = 'active'", [b.agentId]);
      if (!ag.rowCount) throw new HttpError(404, "Agent not found or not active");
    }
    await c.query("update users set agent_id = $2 where id = $1", [b.customerId, b.agentId]);
    await audit(c, uid(req), "assign_agent", { customerId: b.customerId, agentId: b.agentId });
    await logAdminAudit(c, {
      actorId: uid(req),
      actorRole: req.user!.role,
      action: "assign_agent",
      targetId: b.customerId,
      beforeState: { agentId: cust.rows[0].agent_id },
      afterState: { agentId: b.agentId },
    });
  });
  res.json({ ok: true });
});

opsExtraRouter.post("/agents/:id/top-up", async (req, res) => {
  const agentId = z.string().uuid().parse(req.params.id);
  const b = z.object({
    amount: z.number().positive().multipleOf(0.01),
    idempotencyKey: z.string().min(8).max(64),
    note: z.string().max(200).optional(),
  }).parse(req.body);
  res.json(await issueCoins({
    actorId: uid(req),
    actorRole: req.user!.role,
    agentId,
    amount: b.amount,
    idempotencyKey: b.idempotencyKey,
    note: b.note,
  }));
});

opsExtraRouter.get("/users", async (req, res) => {
  const term = z.string().max(60).parse(req.query.q ?? "").trim();
  const like = "%" + term.replace(/[\\%_]/g, "\\$&") + "%";   // search text is never treated as a pattern
  const q = await pool.query(
    `select u.id, u.full_name, u.email, u.phone, u.role, u.status, u.agent_id,
            coalesce(a.full_name, a.email) as agent_name, coalesce(w.balance, 0) as balance
     from users u
     left join wallets w on w.user_id=u.id
     left join users a on a.id=u.agent_id
     where u.role = 'customer' and (coalesce(u.email,'') ilike $1 escape '\\' or coalesce(u.phone,'') like $1 escape '\\' or coalesce(u.full_name,'') ilike $1 escape '\\')
     order by u.created_at desc limit 30`, [like]);
  res.json(q.rows);
});

for (const [path, status] of [["freeze", "frozen"], ["unfreeze", "active"]] as const) {
  opsExtraRouter.post(`/users/:id/${path}`, async (req, res) => {
    const targetId = z.string().uuid().parse(req.params.id);
    const b = z.object({ reason: z.string().min(3).max(200) }).parse(req.body);
    await withTx(async (c) => {
      const prev = await c.query("select id, status, role from users where id=$1 and role in ('agent','customer') for update", [targetId]);
      if (!prev.rowCount) throw new HttpError(404, "User not found");
      await c.query("update users set status=$2 where id=$1", [targetId, status]);
      await audit(c, uid(req), path, { userId: targetId, reason: b.reason });
      await logAdminAudit(c, {
        actorId: uid(req),
        actorRole: req.user!.role,
        action: path + "_user",
        targetId,
        beforeState: { status: prev.rows[0].status, role: prev.rows[0].role },
        afterState: { status, reason: b.reason },
      });
    });
    res.json({ ok: true });
  });
}

// Every wallet must equal (coins received - coins sent) in the ledger. Any row here is a problem.
opsExtraRouter.get("/integrity", async (_req, res) => {
  const q = await pool.query(
    `select w.user_id, w.balance, coalesce(i.s,0) - coalesce(o.s,0) as ledger_balance
     from wallets w
     left join (select to_user u, sum(amount) s from ledger where to_user is not null group by 1) i on i.u = w.user_id
     left join (select from_user u, sum(amount) s from ledger where from_user is not null group by 1) o on o.u = w.user_id
     where w.balance <> coalesce(i.s,0) - coalesce(o.s,0)`);
  res.json({ ok: q.rowCount === 0, mismatches: q.rows });
});

// ---------- customers ----------
export const historyRouter = Router();
historyRouter.get("/", async (req, res) => {
  const me = uid(req);
  const rounds = await pool.query(
    `select id, game_id, bet, payout, multiplier, status, result, rtp_used, round_proof, created_at from game_rounds
     where user_id=$1 and status <> 'open' order by created_at desc limit 50`, [me]);
  const tx = await pool.query(
    `select type, amount, (from_user = $1) as outgoing, created_at from ledger
     where (to_user=$1 or from_user=$1) and type in ('deposit','withdraw','refund') order by created_at desc limit 50`, [me]);
  res.json({ rounds: rounds.rows, transactions: tx.rows });
});
