import { Router } from "express";
import { z } from "zod";
import { pool, HttpError } from "../db.js";

const NO_LIMIT = 1e12;

// Called at the start of every bet and deposit.
export async function assertCanPlay(c: any, userId: string) {
  const u = await c.query("select status, wallet_locked from users where id = $1", [userId]);
  if (!u.rowCount || u.rows[0].status !== "active") {
    throw new HttpError(403, "Your account is not active", "ACCOUNT_INACTIVE");
  }
  if (u.rows[0].wallet_locked) {
    throw new HttpError(403, "Your wallet is locked for security review. Contact support.", "WALLET_LOCKED");
  }
  const r = await c.query("select age_confirmed_at, excluded_until from player_limits where user_id = $1", [userId]);
  const row = r.rows[0];
  if (!row?.age_confirmed_at) throw new HttpError(403, "Please confirm you are 18 or older first");
  if (row.excluded_until && new Date(row.excluded_until) > new Date())
    throw new HttpError(403, "Your account is on a break until " + new Date(row.excluded_until).toDateString());
}

function effectiveLimit(row: any): number | null {
  if (!row) return null;
  const useNew = row.pending_effective_at && new Date(row.pending_effective_at) <= new Date();
  const v = useNew ? row.pending_deposit_limit : row.daily_deposit_limit;
  return v === null || v === undefined || Number(v) >= NO_LIMIT ? null : Number(v);
}

export async function assertDepositAllowed(c: any, userId: string, amount: number) {
  const r = await c.query("select * from player_limits where user_id = $1", [userId]);
  const limit = effectiveLimit(r.rows[0]);
  if (limit === null) return;
  const t = await c.query(
    `select coalesce(sum(amount),0) s from deposit_requests
     where customer_id = $1 and status in ('pending','approved')
       and (created_at at time zone 'Africa/Addis_Ababa')::date = (now() at time zone 'Africa/Addis_Ababa')::date`, [userId]);
  if (Number(t.rows[0].s) + amount > limit)
    throw new HttpError(400, `Your daily deposit limit is ${limit}. You can change it under Responsible play.`);
}

export const rgRouter = Router(); // customers only

rgRouter.get("/status", async (req, res) => {
  const r = await pool.query("select * from player_limits where user_id = $1", [req.user!.id]);
  const row = r.rows[0];
  res.json({
    ageConfirmed: !!row?.age_confirmed_at,
    excludedUntil: row?.excluded_until && new Date(row.excluded_until) > new Date() ? row.excluded_until : null,
    depositLimit: effectiveLimit(row),
    pendingDepositLimit: row?.pending_effective_at && new Date(row.pending_effective_at) > new Date()
      ? { value: Number(row.pending_deposit_limit) >= NO_LIMIT ? null : Number(row.pending_deposit_limit), at: row.pending_effective_at } : null,
  });
});

rgRouter.post("/confirm-age", async (req, res) => {
  z.object({ confirm: z.literal(true) }).parse(req.body);
  await pool.query(
    `insert into player_limits(user_id, age_confirmed_at) values ($1, now())
     on conflict (user_id) do update set age_confirmed_at = coalesce(player_limits.age_confirmed_at, now())`, [req.user!.id]);
  res.json({ ok: true });
});

// A break can be made longer, never shorter.
rgRouter.post("/self-exclude", async (req, res) => {
  const { days } = z.object({ days: z.number().int().refine((d) => [1, 7, 30, 90, 180, 365].includes(d)) }).parse(req.body);
  const r = await pool.query(
    `insert into player_limits(user_id, excluded_until) values ($1, now() + make_interval(days => $2))
     on conflict (user_id) do update set updated_at = now(),
       excluded_until = greatest(coalesce(player_limits.excluded_until, now()), now() + make_interval(days => $2))
     returning excluded_until`, [req.user!.id, days]);
  await pool.query("insert into audit_log(actor, action, details) values ($1,'self_exclude',$2)",
    [req.user!.id, JSON.stringify({ days })]);
  res.json({ excludedUntil: r.rows[0].excluded_until });
});

// Lowering a limit applies at once. Raising or removing it applies after 24 hours.
rgRouter.put("/deposit-limit", async (req, res) => {
  const { limit } = z.object({ limit: z.number().positive().max(10_000_000).nullable() }).parse(req.body);
  const wanted = limit ?? NO_LIMIT;
  const cur = await pool.query("select * from player_limits where user_id = $1", [req.user!.id]);
  const current = effectiveLimit(cur.rows[0]) ?? NO_LIMIT;
  if (wanted < current) {
    await pool.query(
      `insert into player_limits(user_id, daily_deposit_limit) values ($1,$2)
       on conflict (user_id) do update set daily_deposit_limit=$2, pending_deposit_limit=null, pending_effective_at=null, updated_at=now()`,
      [req.user!.id, wanted]);
    return res.json({ applied: true });
  }
  await pool.query(
    `insert into player_limits(user_id, daily_deposit_limit, pending_deposit_limit, pending_effective_at)
     values ($1, $3, $2, now() + interval '24 hours')
     on conflict (user_id) do update set daily_deposit_limit = $3, pending_deposit_limit=$2,
       pending_effective_at = now() + interval '24 hours', updated_at = now()`,
    [req.user!.id, wanted, current]);
  res.json({ applied: false, note: "The new limit starts in 24 hours" });
});
