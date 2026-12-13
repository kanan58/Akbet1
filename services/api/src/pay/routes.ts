import { Router } from "express";
import { z } from "zod";
import { HttpError, pool, withTx } from "../db.js";
import * as P from "./service.js";
import { verifySmsWebhookAuth } from "./sms.js";
import { requireRole } from "../auth.js";
import { logAdminAudit } from "../audit.js";
import { issueCoins } from "../ledger.js";
import { getAgentCycleState } from "../agentCycle/cycle.js";
import {
  METHOD_KINDS,
  addAgentMethod,
  listAgentMethods,
  normalizeMethodKind,
  replaceAgentMethods,
  requireAgentMethod,
  updateAgentMethod,
} from "./methods.js";
import { getAgentReadiness, getAgentToday, getAgentsOverview } from "./readiness.js";

const amount = z.number().positive().multipleOf(0.01);
const idem = z.string().min(8).max(64).optional();
const reason = z.object({ reason: z.string().min(2).max(200), reasonCode: z.string().max(40).optional() });
const uuidParam = z.string().uuid();
const id = (req: any): string => uuidParam.parse(req.params.id);
const methodId = (req: any): number => z.coerce.number().int().positive().parse(req.params.mid);
const actorOf = (req: any): P.PayActor => ({ id: req.user!.id, role: req.user!.role, authTime: req.user!.authTime });

const methodFields = {
  kind: z.string().min(2).max(30),
  account_name: z.string().min(2).max(60),
  account_number: z.string().min(3).max(40),
};
const methodsSchema = z.array(z.object(methodFields)).max(6);
const newMethodSchema = z.object({ ...methodFields, active: z.boolean().optional() });
const methodPatchSchema = z
  .object({
    account_name: z.string().min(2).max(60).optional(),
    account_number: z.string().min(3).max(40).optional(),
    active: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: "Nothing to update" });

// ---------- public/HMAC-protected bank SMS webhook (mounted before Firebase authenticate) ----------
export const payWebhookRouter = Router();

payWebhookRouter.post("/bank-sms", async (req, res) => {
  const secret = process.env.SMS_WEBHOOK_SECRET || process.env.JOB_SECRET;
  const rawBody = (req as any).rawBody ?? JSON.stringify(req.body ?? {});
  const auth = verifySmsWebhookAuth({
    rawBody,
    signatureHeader: req.header("x-sms-signature") ?? undefined,
    secretHeader: req.header("x-webhook-secret") ?? req.header("x-job-secret") ?? undefined,
    secret,
  });
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

  const b = z.object({
    rawText: z.string().min(4).max(1000),
    bankName: z.string().max(40).optional(),
    txRef: z.string().max(60).optional(),
    amount: z.number().positive().multipleOf(0.01).optional(),
    receiverAccount: z.string().max(40).optional(),
    agentId: z.string().uuid().optional(),
  }).parse(req.body);

  res.status(200).json(await P.ingestBankSmsWebhook(b));
});

// ---------- /pay routes (customer + staff approve/reject with strict per-route RBAC) ----------
export const payRouter = Router();

// GET /agents?method=telebirr -> only active agents that hold an active account of that method,
// with exactly those accounts (the ones Verify.ET will check). has_float is yes/no; the amount is never sent.
payRouter.get("/agents", requireRole("customer"), async (req, res) => {
  const raw = typeof req.query.method === "string" && req.query.method.trim() ? req.query.method : null;
  const kind = raw ? normalizeMethodKind(raw) : null;
  if (raw && !kind) throw new HttpError(400, `Unsupported payment method. Use: ${METHOD_KINDS.join(", ")}`, "UNSUPPORTED_METHOD");

  const q = await pool.query(
    `select u.id, u.full_name, (coalesce(w.balance, 0) > 0) as has_float,
       exists (select 1 from agent_coin_cycles k where k.agent_id = u.id and k.status = 'locked') as cycle_locked,
       coalesce(json_agg(json_build_object('kind', m.kind, 'name', m.account_name, 'number', m.account_number,
                                           'last4', right(regexp_replace(m.account_number, '\\D', '', 'g'), 4))
                         order by m.id) filter (where m.id is not null), '[]') methods
     from users u
     left join wallets w on w.user_id = u.id
     left join agent_methods m on m.agent_id = u.id and m.active and ($1::text is null or m.kind = $1)
     where u.role = 'agent' and u.status = 'active' and not coalesce(u.disabled, false)
       and ($1::text is null or exists (
             select 1 from agent_methods x where x.agent_id = u.id and x.active and x.kind = $1))
     group by u.id, w.balance order by u.full_name`,
    [kind]);
  res.json(q.rows);
});

const depositBodySchema = z.object({
  agentId: z.string().uuid(),
  amount,
  method: z.string().min(2).max(30),
  reference: z.string().min(4).max(40),
  slipPath: z.string().max(200).optional(),
  idempotencyKey: idem,
  simulated: z.boolean().optional(),
});

payRouter.post("/deposits", requireRole("customer"), async (req, res) => {
  const b = depositBodySchema.parse(req.body);
  // The agent must be active and hold an active account of this method; the canonical code is stored.
  const method = await requireAgentMethod(b.agentId, b.method);
  try {
    res.status(201).json(await P.createDeposit({ id: req.user!.id, uid: req.user!.uid }, { ...b, method }));
  } catch (e: any) {
    // A raw Postgres error (schema mismatch, missing column, constraint) would otherwise be a silent 500.
    // Log exactly what failed so it is visible in the Render logs, and give the customer a clear message.
    if (!(e instanceof HttpError) && typeof e?.code === "string" && /^[0-9A-Z]{5}$/.test(e.code)) {
      console.error(JSON.stringify({
        severity: "ERROR",
        message: "POST /pay/deposits database error",
        pgCode: e.code,
        table: e.table,
        column: e.column,
        constraint: e.constraint,
        detail: String(e.detail ?? e.message).slice(0, 300),
      }));
      throw new HttpError(500, "Deposit could not be saved. Please try again or contact support.", "DEPOSIT_DB_ERROR");
    }
    throw e;
  }
});

payRouter.post("/deposits/simulate", requireRole("customer"), async (req, res) => {
  const b = depositBodySchema.parse({ ...(req.body ?? {}), simulated: true });
  res.status(201).json(await P.createDeposit({ id: req.user!.id, uid: req.user!.uid }, b));
});

payRouter.get("/deposits", requireRole("customer"), async (req, res) => {
  const q = await pool.query(
    `select id, amount, method, reference, bank_tx_ref, status,
            coalesce(rejection_reason, reject_reason) as reject_reason,
            verification_method, verification_status, auto_verified_at, is_simulated, created_at
     from deposit_requests
     where customer_id = $1 order by created_at desc limit 50`, [req.user!.id]);
  res.json(q.rows);
});

payRouter.post("/deposits/:id/approve", requireRole("agent", "sub_admin", "super_admin"), async (req, res) => {
  res.json(await P.approveDeposit(actorOf(req), id(req)));
});
payRouter.post("/deposits/:id/reject", requireRole("agent", "sub_admin", "super_admin"), async (req, res) => {
  const b = reason.parse(req.body);
  res.json(await P.rejectDeposit(actorOf(req), id(req), b.reason, b.reasonCode));
});

payRouter.post("/withdrawals", requireRole("customer"), async (req, res) => {
  const b = z.object({
    agentId: z.string().uuid(),
    amount,
    method: z.string().min(2).max(30),
    accountNumber: z.string().min(4).max(40),
    idempotencyKey: idem,
  }).parse(req.body);
  res.status(201).json(await P.createWithdrawal(req.user!.id, { ...b, method: normalizeMethodKind(b.method) ?? b.method }));
});
payRouter.get("/withdrawals", requireRole("customer"), async (req, res) => {
  const q = await pool.query(
    `select id, amount, method, account_number, status, reject_reason, payout_ref, payout_verification, created_at
     from withdraw_requests
     where customer_id = $1 order by created_at desc limit 50`, [req.user!.id]);
  res.json(q.rows);
});
payRouter.post("/withdrawals/:id/cancel", requireRole("customer"), async (req, res) => {
  res.json(await P.cancelWithdrawal(req.user!.id, id(req)));
});

const withdrawApproveBody = z.object({
  payoutRef: z.string().max(60).optional(),
  pin: z.string().regex(/^\d{4,8}$/).optional(),
});

payRouter.post("/withdrawals/:id/approve", requireRole("agent", "sub_admin", "super_admin"), async (req, res) => {
  const b = withdrawApproveBody.parse(req.body ?? {});
  res.json(await P.payWithdrawal(actorOf(req), id(req), b));
});
payRouter.post("/withdrawals/:id/reject", requireRole("agent", "sub_admin", "super_admin"), async (req, res) => {
  const b = reason.parse(req.body);
  res.json(await P.rejectWithdrawal(actorOf(req), id(req), b.reason));
});

// ---------- agents ----------
export const agentRouter = Router();

agentRouter.get("/queue", async (req, res) => res.json(await P.agentQueue(req.user!.id)));
agentRouter.get("/players", async (req, res) => {
  const q = z.string().max(60).parse(req.query.q ?? "");
  res.json(await P.agentPlayers(req.user!.id, q));
});
agentRouter.get("/history", async (req, res) => res.json(await P.agentHistory(req.user!.id)));
agentRouter.put("/pin", async (req, res) => {
  const b = z.object({ pin: z.string().regex(/^\d{4,8}$/, "PIN must be 4 to 8 digits") }).parse(req.body);
  res.json(await P.setAgentPin(req.user!.id, b.pin));
});
agentRouter.post("/deposits/:id/approve", async (req, res) => res.json(await P.approveDeposit(actorOf(req), id(req))));
agentRouter.post("/deposits/:id/reject", async (req, res) => {
  const b = reason.parse(req.body);
  res.json(await P.rejectDeposit(actorOf(req), id(req), b.reason, b.reasonCode));
});
agentRouter.post("/withdrawals/:id/paid", async (req, res) => {
  const b = withdrawApproveBody.parse(req.body ?? {});
  res.json(await P.payWithdrawal(actorOf(req), id(req), b));
});
agentRouter.post("/withdrawals/:id/reject", async (req, res) => {
  const b = reason.parse(req.body);
  res.json(await P.rejectWithdrawal(actorOf(req), id(req), b.reason));
});

// Existing screens: active accounts only, and replace-all save (now validated and normalized).
agentRouter.get("/methods", async (req, res) => {
  const q = await pool.query("select kind, account_name, account_number from agent_methods where agent_id = $1 and active order by id", [req.user!.id]);
  res.json(q.rows);
});
agentRouter.put("/methods", async (req, res) => {
  const list = methodsSchema.parse(req.body);
  const methods = await replaceAgentMethods(actorOf(req), req.user!.id, list);
  res.json({ ok: true, methods });
});

// Self-service account management (add / edit name+number / switch on or off).
agentRouter.get("/methods/manage", async (req, res) => res.json(await listAgentMethods(req.user!.id)));
agentRouter.post("/methods/manage", async (req, res) => {
  const b = newMethodSchema.parse(req.body);
  res.status(201).json(await addAgentMethod(actorOf(req), req.user!.id, b));
});
agentRouter.patch("/methods/manage/:mid", async (req, res) => {
  const b = methodPatchSchema.parse(req.body);
  res.json(await updateAgentMethod(actorOf(req), req.user!.id, methodId(req), b));
});

// Is this agent ready for live deposits / withdrawals / receipt verification?
agentRouter.get("/readiness", async (req, res) => {
  const [r] = await getAgentReadiness(req.user!.id);
  res.json(r ?? null);
});

// One light request for the agent dashboard card (float, today totals, accounts, readiness).
agentRouter.get("/coins", async (req, res) => {
  const uid = req.user!.id;
  const [ready, today, methods, cycle] = await Promise.all([getAgentReadiness(uid), getAgentToday(uid), listAgentMethods(uid), getAgentCycleState(pool, uid)]);
  res.json({ readiness: ready[0] ?? null, today, methods, cycle });
});

// ---------- sub-admins and super admin: monitoring ----------
export const opsRouter = Router();

opsRouter.get("/alerts", async (_req, res) => {
  const q = await pool.query("select * from fraud_alerts where not resolved order by created_at desc limit 100");
  res.json(q.rows);
});
opsRouter.post("/alerts/:id/resolve", async (req, res) => {
  const parsed = z.coerce.number().int().positive().safeParse(req.params.id);
  if (!parsed.success) throw new HttpError(400, "Invalid alert ID");
  const alertId = parsed.data;
  await withTx(async (c) => {
    const prev = await c.query("select id, type, resolved from fraud_alerts where id = $1 for update", [alertId]);
    if (!prev.rowCount) throw new HttpError(404, "Alert not found");
    await c.query("update fraud_alerts set resolved = true where id = $1", [alertId]);
    await logAdminAudit(c, {
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: "resolve_alert",
      targetId: String(alertId),
      beforeState: prev.rows[0],
      afterState: { ...prev.rows[0], resolved: true },
    });
  });
  res.json({ ok: true });
});
opsRouter.get("/reconciliation", async (req, res) => {
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.query.day ?? new Date().toISOString().slice(0, 10));
  res.json(await P.reconciliation(day));
});

// Readiness of every agent (account numbers are never returned here, only the last 4 digits).
opsRouter.get("/agents-readiness", async (_req, res) => {
  res.json(await getAgentReadiness());
});

// ----- super admin only -----

// Everything the Coins / Agent Readiness screen needs in one request.
opsRouter.get("/agents-overview", requireRole("super_admin"), async (_req, res) => {
  res.json(await getAgentsOverview());
});

// Replace all of an agent's accounts (kept from before, now validated).
opsRouter.put("/agents/:id/methods", requireRole("super_admin"), async (req, res) => {
  const list = methodsSchema.parse(req.body);
  const methods = await replaceAgentMethods(actorOf(req), id(req), list);
  res.json({ ok: true, methods });
});

// Add / edit / switch on or off an agent's account on their behalf (audited).
opsRouter.get("/agents/:id/methods/manage", requireRole("super_admin"), async (req, res) => {
  res.json(await listAgentMethods(id(req)));
});
opsRouter.post("/agents/:id/methods/manage", requireRole("super_admin"), async (req, res) => {
  const b = newMethodSchema.parse(req.body);
  res.status(201).json(await addAgentMethod(actorOf(req), id(req), b));
});
opsRouter.patch("/agents/:id/methods/manage/:mid", requireRole("super_admin"), async (req, res) => {
  const b = methodPatchSchema.parse(req.body);
  res.json(await updateAgentMethod(actorOf(req), id(req), methodId(req), b));
});

// Issue coins to an agent. Idempotent: the same idempotencyKey can never issue twice.
opsRouter.post("/issue-coins", requireRole("super_admin"), async (req, res) => {
  const b = z.object({
    agentId: z.string().uuid(),
    amount: z.number().positive().multipleOf(0.01),
    note: z.string().trim().max(200).optional(),
    idempotencyKey: z.string().min(8).max(64),
  }).parse(req.body);
  res.json(await issueCoins({
    actorId: req.user!.id,
    actorRole: req.user!.role,
    agentId: b.agentId,
    amount: b.amount,
    idempotencyKey: b.idempotencyKey,
    note: b.note || undefined,
  }));
});

// Recent coin issuance ledger.
opsRouter.get("/coin-ledger", requireRole("super_admin"), async (_req, res) => {
  const q = await pool.query(
    `select l.id, l.created_at, l.amount, l.note,
            a.email as agent_email, a.full_name as agent_name, c.email as admin_email
       from ledger l
       join users a on a.id = l.to_user
       left join users c on c.id = l.created_by
      where l.type = 'issue'
      order by l.id desc limit 50`);
  res.json(q.rows);
});
