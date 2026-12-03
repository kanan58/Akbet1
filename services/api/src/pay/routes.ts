import { Router } from "express";
import { z } from "zod";
import { HttpError, pool, withTx } from "../db.js";
import * as P from "./service.js";
import { verifySmsWebhookAuth } from "./sms.js";
import { requireRole } from "../auth.js";
import { logAdminAudit } from "../audit.js";

const amount = z.number().positive().multipleOf(0.01);
const idem = z.string().min(8).max(64).optional();
const reason = z.object({ reason: z.string().min(2).max(200), reasonCode: z.string().max(40).optional() });
const uuidParam = z.string().uuid();
const id = (req: any): string => uuidParam.parse(req.params.id);
const actorOf = (req: any): P.PayActor => ({ id: req.user!.id, role: req.user!.role, authTime: req.user!.authTime });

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

payRouter.get("/agents", requireRole("customer"), async (_req, res) => {
  const q = await pool.query(
    `select u.id, u.full_name,
       coalesce(json_agg(json_build_object('kind', m.kind, 'name', m.account_name, 'number', m.account_number))
         filter (where m.id is not null), '[]') methods
     from users u left join agent_methods m on m.agent_id = u.id and m.active
     where u.role = 'agent' and u.status = 'active' group by u.id order by u.full_name`);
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
  res.status(201).json(await P.createDeposit({ id: req.user!.id, uid: req.user!.uid }, b));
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
  res.status(201).json(await P.createWithdrawal(req.user!.id, b));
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

agentRouter.get("/methods", async (req, res) => {
  const q = await pool.query("select kind, account_name, account_number from agent_methods where agent_id = $1 and active order by id", [req.user!.id]);
  res.json(q.rows);
});
agentRouter.put("/methods", async (req, res) => {
  const list = z.array(z.object({ kind: z.string().min(2).max(30), account_name: z.string().min(2).max(60),
    account_number: z.string().min(3).max(40) })).max(6).parse(req.body);
  await withTx(async (c) => {
    const prev = await c.query("select kind, account_name, account_number from agent_methods where agent_id = $1", [req.user!.id]);
    await c.query("delete from agent_methods where agent_id = $1", [req.user!.id]);
    for (const m of list)
      await c.query("insert into agent_methods(agent_id, kind, account_name, account_number) values ($1,$2,$3,$4)",
        [req.user!.id, m.kind, m.account_name, m.account_number]);
    await logAdminAudit(c, {
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: "agent_methods_updated",
      targetId: req.user!.id,
      beforeState: prev.rows,
      afterState: list,
    });
  });
  res.json({ ok: true });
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
