import { Router, type Request } from "express";
import { z } from "zod";
import { pool } from "../db.js";
import { HttpError } from "../lib/db.js";
import { getAgentCycleHistory, getAgentCycleState, listAgentCycleStates, settleAgentCycle } from "./cycle.js";

const uuid = z.string().uuid();
const idemKey = z.string().min(8).max(64);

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
