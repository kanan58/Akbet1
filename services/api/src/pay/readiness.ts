import { pool } from "../db.js";
import { emptyCycleState, getAgentCycleStatesMap } from "../agentCycle/cycle.js";
import { getAutoReleaseMaxEtb } from "./sms.js";
import { isVerifierEnabled } from "./verifier.js";
import { METHOD_KINDS, accountLast4, normalizeMethodKind } from "./methods.js";

export interface ReadinessIssue {
  code: string;
  severity: "blocker" | "warning";
  message: string;
}

export interface AgentReadiness {
  agentId: string;
  email: string | null;
  fullName: string | null;
  status: string;
  float: number;
  minFloat: number;
  methods: Array<{ kind: string; name: string; last4: string | null; usable: boolean }>;
  hasPin: boolean;
  verifierEnabled: boolean;
  issues: ReadinessIssue[];
  level: "ready" | "warning" | "blocked";
}

const minFloat = () => {
  const n = Number(process.env.AGENT_MIN_FLOAT_ETB);
  return Number.isFinite(n) && n > 0 ? n : getAutoReleaseMaxEtb();
};

// Float is read from wallets.balance, the same balance releaseDepositCoinsInTx uses.
// Pass an agentId for one agent, or nothing for every agent.
export async function getAgentReadiness(agentId?: string): Promise<AgentReadiness[]> {
  const q = await pool.query(
    `select u.id, u.email, u.full_name, u.status, coalesce(u.disabled, false) as disabled,
            coalesce(w.balance, 0) as float,
            (u.agent_pin_hash is not null) as has_pin,
            coalesce(json_agg(json_build_object('kind', m.kind, 'name', m.account_name, 'number', m.account_number)
                              order by m.id) filter (where m.id is not null), '[]') as methods
       from users u
       left join wallets w on w.user_id = u.id
       left join agent_methods m on m.agent_id = u.id and m.active
      where u.role = 'agent' and ($1::uuid is null or u.id = $1)
      group by u.id, w.balance
      order by u.email nulls last`,
    [agentId ?? null],
  );

  const verifierEnabled = isVerifierEnabled();
  const floor = minFloat();

  return q.rows.map((r): AgentReadiness => {
    const float = Number(r.float);
    const methods = (r.methods as Array<{ kind: string; name: string; number: string }>).map((m) => {
      const kindOk = normalizeMethodKind(m.kind) !== null;
      const last4 = accountLast4(m.number);
      return { kind: String(m.kind), name: String(m.name), last4, usable: kindOk && !!last4 };
    });

    const issues: ReadinessIssue[] = [];
    const add = (severity: ReadinessIssue["severity"], code: string, message: string) =>
      issues.push({ severity, code, message });

    const inactive = r.status !== "active" || r.disabled;
    if (inactive) add("blocker", "ACCOUNT_INACTIVE", "Account disabled");
    if (!methods.length) add("blocker", "NO_METHODS", "No active Telebirr/CBE method");
    else if (!methods.some((m) => m.usable)) {
      add("blocker", "NO_USABLE_METHOD", `No account with a supported method and 4+ digits. Supported: ${METHOD_KINDS.join(", ")}`);
    } else if (methods.some((m) => !m.usable)) {
      add("warning", "METHOD_UNUSABLE", "Some accounts have an unsupported method or short number");
    }
    if (float <= 0) add("blocker", "NO_FLOAT", "Zero coin float");
    else if (float < floor) add("warning", "LOW_FLOAT", `Low float (below ${floor}). Larger deposits need manual approval.`);
    if (!r.has_pin) add("warning", "NO_PIN", "No payout PIN set");
    if (!verifierEnabled) add("warning", "VERIFIER_OFF", "Receipt verifier is not configured on the server");

    const level = issues.some((i) => i.severity === "blocker") ? "blocked" : issues.length ? "warning" : "ready";

    return {
      agentId: r.id,
      email: r.email ?? null,
      fullName: r.full_name ?? null,
      status: r.disabled ? "disabled" : String(r.status),
      float,
      minFloat: floor,
      methods,
      hasPin: !!r.has_pin,
      verifierEnabled,
      issues,
      level,
    };
  });
}

// Light summary for the agent dashboard (one cheap query, no signed URLs).
export async function getAgentToday(agentId: string) {
  const q = await pool.query(
    `select
       coalesce((select sum(amount) from deposit_requests where agent_id = $1 and status = 'approved'
         and (decided_at at time zone 'Africa/Addis_Ababa')::date = (now() at time zone 'Africa/Addis_Ababa')::date), 0) as deposits,
       coalesce((select sum(amount) from withdraw_requests where agent_id = $1 and status = 'paid'
         and (decided_at at time zone 'Africa/Addis_Ababa')::date = (now() at time zone 'Africa/Addis_Ababa')::date), 0) as withdrawals`,
    [agentId],
  );
  return { deposits: Number(q.rows[0].deposits), withdrawals: Number(q.rows[0].withdrawals) };
}

// Super admin payload: every agent with float, pending load, accounts and readiness.
export async function getAgentsOverview() {
  const [readiness, pend, meth, cycles] = await Promise.all([
    getAgentReadiness(),
    pool.query(
      `select u.id,
              coalesce((select sum(amount) from deposit_requests d where d.agent_id = u.id and d.status = 'pending'), 0) as pd,
              coalesce((select sum(amount) from withdraw_requests w where w.agent_id = u.id and w.status = 'pending'), 0) as pw
         from users u where u.role = 'agent'`,
    ),
    pool.query("select id, agent_id, kind, account_name, account_number, active from agent_methods order by id"),
    getAgentCycleStatesMap(pool),
  ]);

  const pendBy = new Map<string, { d: number; w: number }>(
    pend.rows.map((r) => [r.id as string, { d: Number(r.pd), w: Number(r.pw) }]),
  );
  const methBy = new Map<string, any[]>();
  for (const m of meth.rows) {
    const arr = methBy.get(m.agent_id) ?? [];
    arr.push({
      id: Number(m.id),
      kind: String(m.kind),
      account_name: String(m.account_name),
      account_number: String(m.account_number),
      last4: accountLast4(m.account_number),
      active: !!m.active,
    });
    methBy.set(m.agent_id, arr);
  }

  const agents = readiness.map((r) => {
    const methods = methBy.get(r.agentId) ?? [];
    const p = pendBy.get(r.agentId) ?? { d: 0, w: 0 };
    return {
      id: r.agentId,
      full_name: r.fullName,
      email: r.email,
      status: r.status,
      balance: r.float,
      min_float: r.minFloat,
      pending_deposits_amount: p.d,
      pending_withdrawals_amount: p.w,
      methods,
      active_methods: methods.filter((m) => m.active),
      level: r.level,
      ready_for_auto_verify: r.level !== "blocked" && r.verifierEnabled,
      warnings: r.issues.map((i) => i.message),
      issues: r.issues,
      cycle: cycles.get(r.agentId) ?? emptyCycleState(r.agentId),
    };
  });

  const ready = agents.filter((a) => a.ready_for_auto_verify).length;
  return {
    summary: {
      total_float: agents.reduce((s, a) => s + a.balance, 0),
      agents: agents.length,
      ready,
      needs_setup: agents.length - ready,
      pending_deposits_amount: agents.reduce((s, a) => s + a.pending_deposits_amount, 0),
      pending_withdrawals_amount: agents.reduce((s, a) => s + a.pending_withdrawals_amount, 0),
      verifier_enabled: isVerifierEnabled(),
      agents_alert_40k: agents.filter((a) => a.cycle.alert40kTriggered && !a.cycle.isLocked50k).length,
      agents_locked_50k: agents.filter((a) => a.cycle.isLocked50k).length,
    },
    agents,
  };
}
