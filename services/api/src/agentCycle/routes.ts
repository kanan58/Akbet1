import { Router, type Request } from "express";
import { z } from "zod";
import { pool } from "../db.js";
import { HttpError } from "../lib/db.js";
import { getAgentCycleHistory, getAgentCycleState, listAgentCycleStates, settleAgentCycle } from "./cycle.js";
import { getAgentCommissionLedger, getCommissionTotals } from "./ledger.js";

const uuid = z.string().uuid();
const idemKey = z.string().min(8).max(64);
const ledgerQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: z.string().regex(/^\d{1,18}$/).optional(),          // cursor: the nextCursor of the previous page
  cycleNo: z.coerce.number().int().min(1).max(100000).optional(),
});

/** Defence in depth: the mount in index.ts already requires the role, and the write routes check it again here. */
export function assertSuperAdmin(req: Pick<Request, "user">): void {
  if (req.user?.role !== "super_admin") throw new HttpError(403, "Only a Super Admin can settle an agent cycle", "SUPER_ADMIN_ONLY");
}

// ---- the agent's own cycle (mounted at /agent/cycle, role agent) ----
export const agentCycleRouter = Router();

agentCycleRouter.get("/", async (req, res) => {
  const agentId = req.user!.id;
  const [cycle, history] = await Promise.all([getAgentCycleState(pool, agentId), getAgentCycleHistory(pool, agentId, 25)]);
  res.json({ cycle, history });
});

// The agent's own 5% commission ledger: one row per completed deposit, current cycle total, lifetime total.
agentCycleRouter.get("/commission", async (req, res) => {
  const q = ledgerQuery.parse(req.query);
  res.json(await getAgentCommissionLedger(pool, req.user!.id, { limit: q.limit, before: q.before ?? null, cycleNo: q.cycleNo ?? null, forStaff: false }));
});

// ---- staff (mounted at /admin/agent-cycles, /super-admin/agent-cycles and read-only at /sub-admin/agent-cycles) ----
export const adminCycleRouter = Router();

// every agent, locked and warned agents first
adminCycleRouter.get("/", async (_req, res) => {
  const agents = await listAgentCycleStates(pool);
  res.json({
    summary: {
      agents: agents.length,
      locked50k: agents.filter((a) => a.cycle.isLocked50k).length,
      alert40k: agents.filter((a) => a.cycle.alert40kTriggered && !a.cycle.isLocked50k).length,
    },
    agents,
  });
});

// commission totals of every agent (declared before /:agentId so "commission" is not read as an id)
adminCycleRouter.get("/commission", async (_req, res) => {
  res.json(await getCommissionTotals(pool));
});

adminCycleRouter.get("/:agentId/commission", async (req, res) => {
  const agentId = uuid.parse(req.params.agentId);
  const q = ledgerQuery.parse(req.query);
  const u = await pool.query("select 1 from users where id = $1 and role = 'agent'", [agentId]);
  if (!u.rowCount) throw new HttpError(404, "Agent not found", "AGENT_NOT_FOUND");
  res.json(await getAgentCommissionLedger(pool, agentId, { limit: q.limit, before: q.before ?? null, cycleNo: q.cycleNo ?? null, forStaff: true }));
});

adminCycleRouter.get("/:agentId", async (req, res) => {
  const agentId = uuid.parse(req.params.agentId);
  const [cycle, history] = await Promise.all([getAgentCycleState(pool, agentId), getAgentCycleHistory(pool, agentId, 100)]);
  res.json({ cycle, history });
});

// Super Admin settles / resets the cycle: closes it, opens the next one at 0, clears the 40,000 and 50,000 flags, unlocks the agent.
// Idempotent: send idempotencyKey in the body or an Idempotency-Key header; the same key never settles twice.
adminCycleRouter.post("/:agentId/settle", async (req, res) => {
  assertSuperAdmin(req);
  const agentId = uuid.parse(req.params.agentId);
  const b = z.object({ idempotencyKey: idemKey.optional(), note: z.string().trim().max(300).optional() }).parse(req.body ?? {});
  const idempotencyKey = idemKey.parse(b.idempotencyKey ?? req.header("Idempotency-Key"));
  res.json(await settleAgentCycle({
    agentId,
    actorId: req.user!.id,
    actorRole: req.user!.role,
    idempotencyKey,
    note: b.note || null,
  }));
});
