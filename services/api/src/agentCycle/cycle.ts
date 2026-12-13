// Server-authoritative agent coin cycle: every completed customer deposit adds 5% to the agent's current 50,000-coin cycle.
//
// Everything that matters happens in the SAME database transaction as the wallet move (the caller passes its client):
//   1. the agent's active cycle row is locked (FOR UPDATE)       -> two deposits for one agent can never interleave
//   2. a locked cycle refuses the deposit (409 AGENT_CYCLE_LOCKED)
//   3. the 5% increment is inserted (append-only)
//   4. the 40,000 warning and the 50,000 lock are set in the same transaction as the deposit that crossed them
// The history log (agent_coin_cycle_events, migration 021) is written by database triggers on agent_coin_increments and
// agent_coin_cycles, inside that same transaction, so this code never writes events itself and a log row cannot be forgotten.
// Lock order in a deposit: deposit row -> agent cycle row -> customer user row -> wallets (sorted by id).
// Settling a cycle takes only the cycle row, and no other flow takes a wallet and then a cycle, so there is no cycle of waits.
import type { Pool, PoolClient } from "pg";
import { pool, withTx } from "../db.js";
import { HttpError } from "../lib/db.js";      // the class the central error handler understands (keeps the `code` in the response)
import { logAdminAudit } from "../audit.js";
import { COMMISSION_RATE, DEFAULT_CYCLE_TARGET, DEFAULT_WARNING_AT, computeIncrement, fromCents, stepCycle, toCents } from "./math.js";

type Db = Pick<Pool | PoolClient, "query">;
export type DepositSource = "deposit_requests" | "agent_deposits";

export const CYCLE_LOCKED_MESSAGE =
  "This agent has reached the 50,000-coin cycle limit and is locked. A Super Admin must settle the cycle before new deposits can be completed.";
export const agentCycleLockedError = () => new HttpError(409, CYCLE_LOCKED_MESSAGE, "AGENT_CYCLE_LOCKED");

interface CycleRow {
  id: string;
  agent_id: string;
  cycle_no: number;
  target: string;
  alert_threshold: string;
  status: "open" | "locked" | "settled";
  alert_on: boolean;
  alert_at: Date | null;
  locked_at: Date | null;
}

const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);
/** "0" / "50000" / "12.5" -> "0.00" / "50000.00" / "12.50": every amount the API returns has exactly 2 decimals */
const money = (v: string | null | undefined): string => fromCents(toCents(v ?? "0"));

// ---------------------------------------------------------------- locking helpers
const CYCLE_COLUMNS = "id, agent_id, cycle_no, target::text AS target, alert_threshold::text AS alert_threshold, status, alert_on, alert_at, locked_at";

async function selectActiveForUpdate(c: PoolClient, agentId: string): Promise<CycleRow | undefined> {
  const q = await c.query(
    `select ${CYCLE_COLUMNS} from agent_coin_cycles where agent_id = $1 and status in ('open','locked') for update`,
    [agentId],
  );
  return q.rows[0];
}

/** Locks the agent's active cycle. An agent with no cycle yet (new account) gets cycle 1 here. */
async function lockActiveCycle(c: PoolClient, agentId: string): Promise<CycleRow> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await selectActiveForUpdate(c, agentId);
    if (row) return row;
    const u = await c.query("select 1 from users where id = $1 and role = 'agent'", [agentId]);
    if (!u.rowCount) throw new HttpError(404, "Agent not found", "AGENT_NOT_FOUND");
    await c.query(
      `insert into agent_coin_cycles (agent_id, cycle_no, target, alert_threshold)
       select $1, coalesce(max(cycle_no), 0) + 1, $2::numeric, $3::numeric from agent_coin_cycles where agent_id = $1
       on conflict do nothing`,
      [agentId, DEFAULT_CYCLE_TARGET, DEFAULT_WARNING_AT],
    );
  }
  throw new HttpError(500, "Could not open an agent cycle", "AGENT_CYCLE_UNAVAILABLE");
}

/** Locks the active cycle and refuses (409) when it is locked. Call this BEFORE any wallet is touched. */
export async function assertAgentCycleOpenInTx(c: PoolClient, agentId: string): Promise<CycleRow> {
  const cyc = await lockActiveCycle(c, agentId);
  if (cyc.status === "locked") throw agentCycleLockedError();
  return cyc;
}

/** Cheap read, no lock: is this agent locked right now? (early rejection; the locked check inside the deposit is the real one) */
export async function isAgentCycleLocked(db: Db, agentId: string): Promise<boolean> {
  const q = await db.query("select 1 from agent_coin_cycles where agent_id = $1 and status = 'locked'", [agentId]);
  return (q.rowCount ?? 0) > 0;
}

// ---------------------------------------------------------------- the engine
export interface CycleApplyResult {
  duplicate: boolean;
  cycleId: string;
  cycleNo: number;
  depositAmount: string;
  incrementAmount: string;
  cycleBefore: string;
  cycleAfter: string;
  remainingTo50k: string;
  overflow: string;
  alert40kTriggered: boolean;
  alert40kTriggeredAt: string | null;
  alert40kJustTriggered: boolean;
  isLocked50k: boolean;
  locked50kAt: string | null;
  lockedJustNow: boolean;
}

/**
 * Adds 5% of a completed deposit to the agent's current cycle. Call it inside the deposit transaction, after the wallet
 * move. depositAmount is the exact value from the database (a numeric string such as "1500.00").
 * Idempotent: the same deposit is only ever counted once (key 'dep:<source>:<deposit id>').
 */
export async function applyDepositIncrementInTx(
  c: PoolClient,
  p: { agentId: string; customerId: string; source: DepositSource; depositId: string; depositAmount: string | number; actorId: string },
): Promise<CycleApplyResult> {
  const key = `dep:${p.source}:${p.depositId}`;
  const cyc = await lockActiveCycle(c, p.agentId);

  // already counted? (exactly-once is also enforced by UNIQUE (deposit_source, deposit_id) on agent_coin_increments)
  const dup = await c.query(
    `select i.cycle_id, i.deposit_amount::text as deposit_amount, i.increment_amount::text as increment_amount,
            e.total_before::text as cycle_before, e.total_after::text as cycle_after,
            k.cycle_no, k.target::text as target, k.alert_on, k.alert_at, k.status, k.locked_at
       from agent_coin_increments i
       join agent_coin_cycles k on k.id = i.cycle_id
       left join agent_coin_cycle_events e on e.increment_id = i.id and e.event_type = 'commission_increment'
      where i.deposit_source = $1 and i.deposit_id = $2`,
    [p.source, p.depositId],
  );
  if (dup.rowCount) {
    const r = dup.rows[0];
    const tgt = toCents(r.target);
    const aft = toCents(r.cycle_after ?? "0");
    return {
      duplicate: true, cycleId: r.cycle_id, cycleNo: Number(r.cycle_no),
      depositAmount: r.deposit_amount, incrementAmount: r.increment_amount,
      cycleBefore: money(r.cycle_before), cycleAfter: money(r.cycle_after),
      remainingTo50k: fromCents(aft >= tgt ? 0n : tgt - aft), overflow: fromCents(aft > tgt ? aft - tgt : 0n),
      alert40kTriggered: !!r.alert_on, alert40kTriggeredAt: iso(r.alert_at), alert40kJustTriggered: false,
      isLocked50k: r.status === "locked", locked50kAt: iso(r.locked_at), lockedJustNow: false,
    };
  }

  if (cyc.status === "locked") throw agentCycleLockedError();
  return cyc;
}

/** Cheap read, no lock: is this agent locked right now? (early rejection; the locked check inside the deposit is the real one) */
export async function isAgentCycleLocked(db: Db, agentId: string): Promise<boolean> {
  const q = await db.query("select 1 from agent_coin_cycles where agent_id = $1 and status = 'locked'", [agentId]);
  return (q.rowCount ?? 0) > 0;
}

// ---------------------------------------------------------------- the engine
export interface CycleApplyResult {
  duplicate: boolean;
  cycleId: string;
  cycleNo: number;
  depositAmount: string;
  incrementAmount: string;
  cycleBefore: string;
  cycleAfter: string;
  remainingTo50k: string;
  overflow: string;
  alert40kTriggered: boolean;
  alert40kTriggeredAt: string | null;
  alert40kJustTriggered: boolean;
  isLocked50k: boolean;
  locked50kAt: string | null;
  lockedJustNow: boolean;
}

/**
 * Adds 5% of a completed deposit to the agent's current cycle. Call it inside the deposit transaction, after the wallet
 * move. depositAmount is the exact value from the database (a numeric string such as "1500.00").
 * Idempotent: the same deposit is only ever counted once (key 'dep:<source>:<deposit id>').
 */
export async function applyDepositIncrementInTx(
  c: PoolClient,
  p: { agentId: string; customerId: string; source: DepositSource; depositId: string; depositAmount: string | number; actorId: string },
): Promise<CycleApplyResult> {
  const key = `dep:${p.source}:${p.depositId}`;
  const cyc = await lockActiveCycle(c, p.agentId);

  const dup = await c.query(
    `select e.cycle_id, e.deposit_amount::text as deposit_amount, e.increment_amount::text as increment_amount,
            e.cycle_before::text as cycle_before, e.cycle_after::text as cycle_after,
            k.cycle_no, k.target::text as target, k.alert_on, k.alert_at, k.status, k.locked_at
       from agent_coin_cycle_events e join agent_coin_cycles k on k.id = e.cycle_id
      where e.idempotency_key = $1 and e.event_type = 'increment'`,
    [key],
  );
  if (dup.rowCount) {
    const r = dup.rows[0];
    const tgt = toCents(r.target), aft = toCents(r.cycle_after);
    return {
      duplicate: true, cycleId: r.cycle_id, cycleNo: Number(r.cycle_no),
      depositAmount: r.deposit_amount, incrementAmount: r.increment_amount, cycleBefore: r.cycle_before, cycleAfter: r.cycle_after,
      remainingTo50k: fromCents(aft >= tgt ? 0n : tgt - aft), overflow: fromCents(aft > tgt ? aft - tgt : 0n),
      alert40kTriggered: !!r.alert_on, alert40kTriggeredAt: iso(r.alert_at), alert40kJustTriggered: false,
      isLocked50k: r.status === "locked", locked50kAt: iso(r.locked_at), lockedJustNow: false,
    };
  }

  if (cyc.status === "locked") throw agentCycleLockedError();

  const deposit = fromCents(toCents(p.depositAmount));   // exact, at most 2 decimals, otherwise this throws
  const beforeQ = await c.query("select coalesce(sum(increment_amount), 0)::text as s from agent_coin_increments where cycle_id = $1", [cyc.id]);
  const before: string = beforeQ.rows[0].s;

  // The database does the multiplication with numeric: round(deposit * 0.0500, 2). The JS value is only a cross-check.
  const ins = await c.query(
    `insert into agent_coin_increments (cycle_id, agent_id, deposit_source, deposit_id, deposit_amount, rate, increment_amount)
     values ($1, $2, $3, $4, $5::numeric, $6::numeric, round($5::numeric * $6::numeric, 2))
     returning increment_amount::text as inc`,
    [cyc.id, p.agentId, p.source, p.depositId, deposit, COMMISSION_RATE],
  );
  const increment: string = ins.rows[0].inc;
  if (increment !== computeIncrement(deposit)) {
    throw new Error(`Cycle increment mismatch for deposit ${p.depositId}: database ${increment}, expected ${computeIncrement(deposit)}`);
  }

  const step = stepCycle({
    before, increment, target: cyc.target, warningAt: cyc.alert_threshold,
    alertAlreadyOn: cyc.alert_on, alreadyLocked: false,
  });

  let alertAt: Date | null = cyc.alert_at;
  let lockedAt: Date | null = cyc.locked_at;
  if (step.alertNow || step.lockNow) {
    const up = await c.query(
      `update agent_coin_cycles
          set alert_on   = alert_on or $2::boolean,
              alert_at   = case when not alert_on and $2::boolean then now() else alert_at end,
              status     = case when $3::boolean then 'locked' else status end,
              locked_at  = case when $3::boolean then now() else locked_at end
        where id = $1
        returning alert_at, locked_at`,
      [cyc.id, step.alertNow, step.lockNow],
    );
    alertAt = up.rows[0].alert_at;
    lockedAt = up.rows[0].locked_at;
  }

  if (step.alertNow) {
    await logAdminAudit(c, {
      actorId: p.actorId, actorRole: "system_cycle_engine", action: "agent_cycle_alert_40k", targetId: p.agentId,
      beforeState: { cycleId: cyc.id, cycleNo: cyc.cycle_no, cycleAccumulated: step.before },
      afterState: { cycleAccumulated: step.after, remainingTo50k: step.remaining, depositId: p.depositId },
    });
  }
  if (step.lockNow) {
    await logAdminAudit(c, {
      actorId: p.actorId, actorRole: "system_cycle_engine", action: "agent_cycle_locked_50k", targetId: p.agentId,
      beforeState: { cycleId: cyc.id, cycleNo: cyc.cycle_no, cycleAccumulated: step.before },
      afterState: { cycleAccumulated: step.after, overflow: step.overflow, depositId: p.depositId },
    });
  }

  return {
    duplicate: false, cycleId: cyc.id, cycleNo: Number(cyc.cycle_no),
    depositAmount: deposit, incrementAmount: increment, cycleBefore: step.before, cycleAfter: step.after,
    remainingTo50k: step.remaining, overflow: step.overflow,
    alert40kTriggered: cyc.alert_on || step.alertNow, alert40kTriggeredAt: iso(alertAt), alert40kJustTriggered: step.alertNow,
    isLocked50k: step.lockNow, locked50kAt: iso(lockedAt), lockedJustNow: step.lockNow,
  };
}

// ---------------------------------------------------------------- Super Admin settlement / reset
export interface SettleResult {
  duplicate: boolean;
  settledCycle: { cycleId: string; cycleNo: number; accumulated: string; wasLocked: boolean; alertWasOn: boolean } | null;
  newCycle: AgentCycleState | null;
  agentUnlocked: boolean;
}

/**
 * Settles the agent's current cycle (locked or still open) and opens the next one: the counter starts again at 0 toward
 * 50,000, the 40,000 and 50,000 flags and timestamps are clear, and the agent is unlocked. Idempotent per idempotencyKey.
 */
export async function settleAgentCycle(p: {
  agentId: string; actorId: string; actorRole: string; idempotencyKey: string; note?: string | null;
}): Promise<SettleResult> {
  return withTx(async (c) => {
    const cyc = await selectActiveForUpdate(c, p.agentId);

    // checked AFTER the row lock: a concurrent request with the same key waits here, then sees the first one's marker
    const key = `settle:${p.idempotencyKey}`;
    const dup = await c.query("select agent_id from agent_coin_cycle_events where idempotency_key = $1", [key]);
    if (dup.rowCount) {
      if (dup.rows[0].agent_id !== p.agentId) {
        throw new HttpError(409, "This request key was already used for a different settlement", "IDEMPOTENCY_CONFLICT");
      }
      return { duplicate: true, settledCycle: null, newCycle: await getAgentCycleState(c, p.agentId), agentUnlocked: true };
    }
    if (!cyc) throw new HttpError(404, "This agent has no open or locked cycle to settle", "NO_ACTIVE_CYCLE");

    // the request marker: an append-only 'admin_action' row carrying the idempotency key (live function from migration 021)
    await c.query(
      "select log_agent_coin_cycle_action($1::uuid, $2::uuid, 'admin_action', $3, $4::jsonb, $5)",
      [cyc.id, p.actorId, p.note ?? "settlement requested", JSON.stringify({ action: "settle", idempotencyKey: p.idempotencyKey }), key],
    );

    const totalQ = await c.query("select coalesce(sum(increment_amount), 0)::text as s from agent_coin_increments where cycle_id = $1", [cyc.id]);
    const total: string = totalQ.rows[0].s;

    await c.query(
      "update agent_coin_cycles set status = 'settled', settled_at = now(), settled_by = $2, settle_note = $3 where id = $1",
      [cyc.id, p.actorId, p.note ?? null],
    );
    const nxt = await c.query(
      `insert into agent_coin_cycles (agent_id, cycle_no, target, alert_threshold)
       values ($1, $2, $3::numeric, $4::numeric) returning id, cycle_no`,
      [p.agentId, Number(cyc.cycle_no) + 1, cyc.target, cyc.alert_threshold],
    );

    // the triggers on agent_coin_cycles log 'cycle_settled' for the old cycle and 'cycle_opened' for the new one
    await logAdminAudit(c, {
      actorId: p.actorId, actorRole: p.actorRole, action: "agent_cycle_settled", targetId: p.agentId,
      beforeState: { cycleId: cyc.id, cycleNo: cyc.cycle_no, status: cyc.status, cycleAccumulated: total, alert40k: cyc.alert_on, locked50k: cyc.status === "locked" },
      afterState: { newCycleId: nxt.rows[0].id, newCycleNo: nxt.rows[0].cycle_no, cycleAccumulated: "0.00", unlocked: true, note: p.note ?? null },
    });

    return {
      duplicate: false,
      settledCycle: { cycleId: cyc.id, cycleNo: Number(cyc.cycle_no), accumulated: total, wasLocked: cyc.status === "locked", alertWasOn: cyc.alert_on },
      newCycle: await getAgentCycleState(c, p.agentId),
      agentUnlocked: true,
    };
  });
}

// ---------------------------------------------------------------- reading state (agent and Super Admin responses)
export interface AgentCycleState {
  agentId: string;
  cycleId: string | null;
  cycleNo: number;
  status: "open" | "locked";
  cycleAccumulated: string;
  cycleTarget: string;
  remainingTo50k: string;
  overflow: string;
  commissionRate: string;
  alert40kThreshold: string;
  alert40kTriggered: boolean;
  alert40kTriggeredAt: string | null;
  isLocked50k: boolean;
  locked50kAt: string | null;
  incrementCount: number;
  cycleOpenedAt: string | null;
  lifetimeCommissionTotal: string;
}

const STATE_COLUMNS = `s.agent_id, s.cycle_id, s.cycle_no, s.status,
  s.cycle_accumulated::text AS cycle_accumulated, s.cycle_target::text AS cycle_target,
  s.remaining_to_50k::text AS remaining_to_50k, s.overflow::text AS overflow,
  s.alert_40k_threshold::text AS alert_40k_threshold, s.alert_40k_triggered, s.alert_40k_triggered_at,
  s.is_locked_50k, s.locked_50k_at, s.increment_count, s.opened_at,
  s.lifetime_commission_total::text AS lifetime_commission_total`;

function mapState(r: any): AgentCycleState {
  return {
    agentId: r.agent_id,
    cycleId: r.cycle_id,
    cycleNo: Number(r.cycle_no),
    status: r.status,
    cycleAccumulated: money(r.cycle_accumulated),
    cycleTarget: money(r.cycle_target),
    remainingTo50k: money(r.remaining_to_50k),
    overflow: money(r.overflow),
    commissionRate: COMMISSION_RATE,
    alert40kThreshold: money(r.alert_40k_threshold),
    alert40kTriggered: !!r.alert_40k_triggered,
    alert40kTriggeredAt: iso(r.alert_40k_triggered_at),
    isLocked50k: !!r.is_locked_50k,
    locked50kAt: iso(r.locked_50k_at),
    incrementCount: Number(r.increment_count),
    cycleOpenedAt: iso(r.opened_at),
    lifetimeCommissionTotal: money(r.lifetime_commission_total),
  };
}

/** What an agent with no cycle row yet looks like (the row is created on the agent's first completed deposit). */
export function emptyCycleState(agentId: string): AgentCycleState {
  return {
    agentId, cycleId: null, cycleNo: 1, status: "open",
    cycleAccumulated: "0.00", cycleTarget: DEFAULT_CYCLE_TARGET, remainingTo50k: DEFAULT_CYCLE_TARGET, overflow: "0.00",
    commissionRate: COMMISSION_RATE, alert40kThreshold: DEFAULT_WARNING_AT, alert40kTriggered: false, alert40kTriggeredAt: null,
    isLocked50k: false, locked50kAt: null, incrementCount: 0, cycleOpenedAt: null, lifetimeCommissionTotal: "0.00",
  };
}

export async function getAgentCycleState(db: Db, agentId: string): Promise<AgentCycleState> {
  const q = await db.query(`select ${STATE_COLUMNS} from agent_coin_cycle_state s where s.agent_id = $1`, [agentId]);
  return q.rows[0] ? mapState(q.rows[0]) : emptyCycleState(agentId);
}

/** Current cycle of every agent, keyed by agent id (agents with no row yet are not in the map). */
export async function getAgentCycleStatesMap(db: Db = pool): Promise<Map<string, AgentCycleState>> {
  const q = await db.query(`select ${STATE_COLUMNS} from agent_coin_cycle_state s`);
  return new Map(q.rows.map((r: any) => [r.agent_id as string, mapState(r)]));
}

/** Super Admin list: every agent with the cycle state, warned and locked agents first. */
export async function listAgentCycleStates(db: Db = pool) {
  const q = await db.query(
    `select u.id as user_id, u.full_name, u.email, u.phone, u.status as user_status, ${STATE_COLUMNS}
       from users u left join agent_coin_cycle_state s on s.agent_id = u.id
      where u.role = 'agent'
      order by coalesce(s.is_locked_50k, false) desc, coalesce(s.alert_40k_triggered, false) desc,
               s.cycle_accumulated desc nulls last, u.full_name`,
  );
  return q.rows.map((r: any) => ({
    agentId: r.user_id,
    fullName: r.full_name,
    email: r.email,
    phone: r.phone,
    userStatus: r.user_status,
    cycle: r.cycle_id ? mapState(r) : emptyCycleState(r.user_id),
  }));
}

export async function getAgentCycleHistory(db: Db, agentId: string, limit = 50) {
  const n = Math.min(Math.max(Math.trunc(limit) || 50, 1), 200);
  const q = await db.query(
    `select id::text as id, cycle_id, cycle_no, event_type, actor_type, actor_id, increment_id::text as increment_id,
            deposit_source, deposit_id, deposit_amount::text as deposit_amount, rate::text as rate,
            increment_amount::text as increment_amount, total_before::text as total_before, total_after::text as total_after,
            left_to_fill::text as left_to_fill, status_before, status_after, note, metadata, idempotency_key, created_at
       from agent_coin_cycle_events where agent_id = $1 order by id desc limit $2`,
    [agentId, n],
  );
  return q.rows.map((r: any) => ({
    id: r.id, cycleId: r.cycle_id, cycleNo: Number(r.cycle_no), eventType: r.event_type, actorType: r.actor_type, actorId: r.actor_id,
    incrementId: r.increment_id, depositSource: r.deposit_source, referenceId: r.deposit_id,
    depositAmount: r.deposit_amount, rate: r.rate, incrementAmount: r.increment_amount,
    cycleBefore: r.total_before, cycleAfter: r.total_after, leftToFill: r.left_to_fill,
    statusBefore: r.status_before, statusAfter: r.status_after, note: r.note, metadata: r.metadata,
    idempotencyKey: r.idempotency_key, createdAt: iso(r.created_at),
  }));
}
