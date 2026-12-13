// 5% commission ledger: one row per completed customer deposit (an agent_coin_increments row), the running cycle total
// from the event log, the current cycle total and the lifetime total. Read only; no new table is needed because every
// increment is already stored append-only with the deposit amount, the rate and the increment.
import type { Pool, PoolClient } from "pg";
import { pool } from "../db.js";
import { COMMISSION_RATE, fromCents, toCents } from "./math.js";
import { getAgentCycleState, type AgentCycleState } from "./cycle.js";

type Db = Pick<Pool | PoolClient, "query">;

const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);
const money = (v: string | null | undefined): string => fromCents(toCents(v ?? "0"));

// $1 agent id, $2 cursor (increment id, newest first) or null, $3 cycle number or null, $4 row limit
export const LEDGER_SQL_AGENT = `
select i.id::text as id, i.cycle_id, k.cycle_no, i.deposit_source, i.deposit_id,
       i.deposit_amount::text as deposit_amount, i.rate::text as rate, i.increment_amount::text as increment_amount,
       e.total_before::text as cycle_before, e.total_after::text as cycle_after, i.created_at
  from agent_coin_increments i
  join agent_coin_cycles k on k.id = i.cycle_id
  left join agent_coin_cycle_events e on e.increment_id = i.id and e.event_type = 'commission_increment'
 where i.agent_id = $1
   and ($2::bigint is null or i.id < $2::bigint)
   and ($3::int is null or k.cycle_no = $3::int)
 order by i.id desc
 limit $4`;

// same rows for staff, plus the customer and the deposit reference
export const LEDGER_SQL_STAFF = `
select i.id::text as id, i.cycle_id, k.cycle_no, i.deposit_source, i.deposit_id,
       i.deposit_amount::text as deposit_amount, i.rate::text as rate, i.increment_amount::text as increment_amount,
       e.total_before::text as cycle_before, e.total_after::text as cycle_after, i.created_at,
       coalesce(d.customer_id, ad.customer_id) as customer_id, d.reference as deposit_reference
  from agent_coin_increments i
  join agent_coin_cycles k on k.id = i.cycle_id
  left join agent_coin_cycle_events e on e.increment_id = i.id and e.event_type = 'commission_increment'
  left join deposit_requests d on i.deposit_source = 'deposit_requests' and d.id = i.deposit_id
  left join agent_deposits ad on i.deposit_source = 'agent_deposits' and ad.id = i.deposit_id
 where i.agent_id = $1
   and ($2::bigint is null or i.id < $2::bigint)
   and ($3::int is null or k.cycle_no = $3::int)
 order by i.id desc
 limit $4`;

export const LIFETIME_SQL = `select cycles::int as cycles, lifetime_increment_count::int as increments from agent_coin_agent_totals where agent_id = $1`;

export const TOTALS_SQL = `
select u.id as agent_id, u.full_name, u.email, u.phone,
       coalesce(t.cycles, 0)::int as cycles, coalesce(t.lifetime_increment_count, 0)::int as increments,
       coalesce(t.lifetime_increment_coins, 0)::numeric(14,2)::text as lifetime_commission,
       s.cycle_no, coalesce(s.cycle_accumulated, 0)::numeric(14,2)::text as cycle_accumulated,
       coalesce(s.remaining_to_50k, 50000)::numeric(14,2)::text as remaining_to_50k,
       coalesce(s.alert_40k_triggered, false) as alert_40k_triggered, coalesce(s.is_locked_50k, false) as is_locked_50k
  from users u
  left join agent_coin_agent_totals t on t.agent_id = u.id
  left join agent_coin_cycle_state s on s.agent_id = u.id
 where u.role = 'agent'
 order by t.lifetime_increment_coins desc nulls last, u.full_name`;

export interface CommissionRow {
  id: string;
  cycleId: string;
  cycleNo: number;
  depositSource: string;
  depositId: string;
  depositAmount: string;
  rate: string;
  commissionAmount: string;      // 5% of the deposit
  cycleBefore: string | null;
  cycleAfter: string | null;     // running cycle total after this deposit
  createdAt: string | null;
  customerId?: string | null;    // staff only
  depositReference?: string | null;
}

export interface CommissionLedger {
  agentId: string;
  commissionRate: string;
  currentCycle: {
    cycleNo: number; status: AgentCycleState["status"]; commissionTotal: string; remainingTo50k: string; incrementCount: number;
    alert40kTriggered: boolean; alert40kTriggeredAt: string | null; isLocked50k: boolean; locked50kAt: string | null;
  };
  lifetime: { commissionTotal: string; incrementCount: number; cycles: number };
  rows: CommissionRow[];
  nextCursor: string | null;     // pass as ?before= to get the next (older) page
}

export async function getAgentCommissionLedger(
  db: Db,
  agentId: string,
  opts: { limit?: number; before?: string | null; cycleNo?: number | null; forStaff?: boolean } = {},
): Promise<CommissionLedger> {
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 50) || 50, 1), 100);
  const [state, life, rowsQ] = await Promise.all([
    getAgentCycleState(db, agentId),
    db.query(LIFETIME_SQL, [agentId]),
    db.query(opts.forStaff ? LEDGER_SQL_STAFF : LEDGER_SQL_AGENT, [agentId, opts.before ?? null, opts.cycleNo ?? null, limit + 1]),
  ]);
  const more = rowsQ.rows.length > limit;
  const page = more ? rowsQ.rows.slice(0, limit) : rowsQ.rows;
  const rows: CommissionRow[] = page.map((r: any) => ({
    id: r.id,
    cycleId: r.cycle_id,
    cycleNo: Number(r.cycle_no),
    depositSource: r.deposit_source,
    depositId: r.deposit_id,
    depositAmount: money(r.deposit_amount),
    rate: r.rate,
    commissionAmount: money(r.increment_amount),
    cycleBefore: r.cycle_before === null ? null : money(r.cycle_before),
    cycleAfter: r.cycle_after === null ? null : money(r.cycle_after),
    createdAt: iso(r.created_at),
    ...(opts.forStaff ? { customerId: r.customer_id ?? null, depositReference: r.deposit_reference ?? null } : {}),
  }));
  return {
    agentId,
    commissionRate: COMMISSION_RATE,
    currentCycle: {
      cycleNo: state.cycleNo, status: state.status, commissionTotal: state.cycleAccumulated, remainingTo50k: state.remainingTo50k,
      incrementCount: state.incrementCount, alert40kTriggered: state.alert40kTriggered, alert40kTriggeredAt: state.alert40kTriggeredAt,
      isLocked50k: state.isLocked50k, locked50kAt: state.locked50kAt,
    },
    lifetime: {
      commissionTotal: state.lifetimeCommissionTotal,
      incrementCount: Number(life.rows[0]?.increments ?? 0),
      cycles: Number(life.rows[0]?.cycles ?? 0),
    },
    rows,
    nextCursor: more ? rows[rows.length - 1].id : null,
  };
}

/** Admin / Super Admin: every agent's commission totals plus the grand totals (summed in whole cents, no drift). */
export async function getCommissionTotals(db: Db = pool) {
  const q = await db.query(TOTALS_SQL);
  let lifetime = 0n, current = 0n, locked = 0, alert = 0;
  const agents = q.rows.map((r: any) => {
    lifetime += toCents(r.lifetime_commission);
    current += toCents(r.cycle_accumulated);
    if (r.is_locked_50k) locked++;
    else if (r.alert_40k_triggered) alert++;
    return {
      agentId: r.agent_id, fullName: r.full_name, email: r.email, phone: r.phone,
      currentCycleNo: r.cycle_no === null ? 1 : Number(r.cycle_no),
      currentCycleCommission: money(r.cycle_accumulated), remainingTo50k: money(r.remaining_to_50k),
      alert40kTriggered: !!r.alert_40k_triggered, isLocked50k: !!r.is_locked_50k,
      lifetimeCommission: money(r.lifetime_commission), cycles: Number(r.cycles), incrementCount: Number(r.increments),
    };
  });
  return {
    commissionRate: COMMISSION_RATE,
    totals: { agents: agents.length, currentCycleCommission: fromCents(current), lifetimeCommission: fromCents(lifetime), locked50k: locked, alert40k: alert },
    agents,
  };
}
