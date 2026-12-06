import type { PoolClient } from "pg";
import { HttpError, pool, withTx } from "../db.js";
import { logAdminAudit } from "../audit.js";

// One canonical lowercase code per payment method. Same codes as BANK_CODES in verifier.ts (Verify.ET).
export const METHOD_KINDS = ["telebirr", "cbe", "awash", "dashen", "boa", "siinqee", "mpesa"] as const;
export type MethodKind = (typeof METHOD_KINDS)[number];

const ALIASES: Record<string, MethodKind> = {
  telebirr: "telebirr",
  "tele birr": "telebirr",
  cbe: "cbe",
  "commercial bank of ethiopia": "cbe",
  "commercial bank": "cbe",
  awash: "awash",
  "awash bank": "awash",
  dashen: "dashen",
  "dashen bank": "dashen",
  boa: "boa",
  abyssinia: "boa",
  "bank of abyssinia": "boa",
  siinqee: "siinqee",
  "siinqee bank": "siinqee",
  mpesa: "mpesa",
  "m-pesa": "mpesa",
  "m pesa": "mpesa",
};

export function normalizeMethodKind(raw: unknown): MethodKind | null {
  const k = String(raw ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  return ALIASES[k] ?? ALIASES[k.replace(/[^a-z]/g, "")] ?? null;
}

export const accountDigits = (a: unknown): string => String(a ?? "").replace(/\D/g, "");

export function accountLast4(a: unknown): string | null {
  const d = accountDigits(a);
  return d.length >= 4 ? d.slice(-4) : null;
}

// Trims, strips spaces/dashes/brackets, and rejects numbers that cannot be matched against a receipt.
export function cleanAccountNumber(kind: string, raw: unknown): string {
  const stripped = String(raw ?? "").trim().replace(/[\s\-().]/g, "");
  if (!/^\+?\d{4,20}$/.test(stripped)) {
    throw new HttpError(400, "Account number must contain digits only (4 to 20 digits)", "BAD_ACCOUNT_NUMBER");
  }
  const digits = stripped.replace(/\D/g, "");
  if (kind === "telebirr" && !/^(?:\+?251|0)?[79]\d{8}$/.test(stripped)) {
    throw new HttpError(400, "Telebirr account must be a valid phone number, for example 0912345678", "BAD_TELEBIRR_NUMBER");
  }
  if (kind === "cbe" && (digits.length < 10 || digits.length > 16)) {
    throw new HttpError(400, "CBE account number must be 10 to 16 digits", "BAD_CBE_NUMBER");
  }
  return stripped;
}

export function cleanAccountName(raw: unknown): string {
  const n = String(raw ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().replace(/\s+/g, " ");
  if (n.length < 2 || n.length > 60) {
    throw new HttpError(400, "Account holder name is required (2 to 60 characters)", "BAD_ACCOUNT_NAME");
  }
  return n;
}

export interface MethodInput {
  kind: string;
  account_name: string;
  account_number: string;
  active?: boolean;
}

export function cleanMethod(m: MethodInput) {
  const kind = normalizeMethodKind(m.kind);
  if (!kind) {
    throw new HttpError(400, `Unsupported payment method "${m.kind}". Use: ${METHOD_KINDS.join(", ")}`, "UNSUPPORTED_METHOD");
  }
  return {
    kind,
    account_name: cleanAccountName(m.account_name),
    account_number: cleanAccountNumber(kind, m.account_number),
    active: m.active !== false,
  };
}

type Actor = { id: string; role: string };
const MAX_METHODS = 6;
const DUP_MESSAGE = "This account is already saved for this agent (it may be switched off). Edit it instead.";

const toRow = (r: any) => ({
  id: Number(r.id),
  kind: String(r.kind),
  account_name: String(r.account_name),
  account_number: String(r.account_number),
  last4: accountLast4(r.account_number),
  active: !!r.active,
});

// Agents may only change their own accounts and only while active. Super admin may fix any agent.
async function assertCanManage(c: PoolClient, actor: Actor, agentId: string) {
  const a = await c.query(
    "select status, coalesce(disabled, false) as disabled from users where id = $1 and role = 'agent' for update",
    [agentId],
  );
  if (!a.rowCount) throw new HttpError(404, "Agent not found");
  if (actor.role === "agent") {
    if (actor.id !== agentId) throw new HttpError(403, "Not allowed");
    if (a.rows[0].status !== "active" || a.rows[0].disabled) {
      throw new HttpError(403, "Your agent account is not active", "AGENT_INACTIVE");
    }
  }
}

export async function listAgentMethods(agentId: string) {
  const q = await pool.query(
    "select id, kind, account_name, account_number, active from agent_methods where agent_id = $1 order by id",
    [agentId],
  );
  return q.rows.map(toRow);
}

export async function addAgentMethod(actor: Actor, agentId: string, input: MethodInput) {
  const m = cleanMethod(input);
  return withTx(async (c) => {
    await assertCanManage(c, actor, agentId);
    const n = await c.query("select count(*)::int n from agent_methods where agent_id = $1", [agentId]);
    if (n.rows[0].n >= MAX_METHODS) {
      throw new HttpError(400, `Maximum ${MAX_METHODS} payment accounts per agent`, "TOO_MANY_METHODS");
    }
    const ins = await c.query(
      `insert into agent_methods(agent_id, kind, account_name, account_number, active)
       values ($1,$2,$3,$4,$5) returning id, kind, account_name, account_number, active`,
      [agentId, m.kind, m.account_name, m.account_number, m.active],
    );
    const row = toRow(ins.rows[0]);
    await logAdminAudit(c, {
      actorId: actor.id,
      actorRole: actor.role,
      action: "agent_method_added",
      targetId: agentId,
      beforeState: {},
      afterState: row,
    });
    return row;
  }, { duplicateMessage: DUP_MESSAGE });
}

export async function updateAgentMethod(
  actor: Actor,
  agentId: string,
  methodId: number,
  patch: { account_name?: string; account_number?: string; active?: boolean },
) {
  return withTx(async (c) => {
    await assertCanManage(c, actor, agentId);
    const q = await c.query(
      "select id, kind, account_name, account_number, active from agent_methods where id = $1 and agent_id = $2 for update",
      [methodId, agentId],
    );
    if (!q.rowCount) throw new HttpError(404, "Payment account not found");
    const cur = q.rows[0];
    const next = {
      account_name: patch.account_name !== undefined ? cleanAccountName(patch.account_name) : String(cur.account_name),
      account_number: patch.account_number !== undefined ? cleanAccountNumber(String(cur.kind), patch.account_number) : String(cur.account_number),
      active: patch.active ?? !!cur.active,
    };
    const up = await c.query(
      `update agent_methods set account_name = $3, account_number = $4, active = $5, updated_at = now()
       where id = $1 and agent_id = $2 returning id, kind, account_name, account_number, active`,
      [methodId, agentId, next.account_name, next.account_number, next.active],
    );
    const row = toRow(up.rows[0]);
    await logAdminAudit(c, {
      actorId: actor.id,
      actorRole: actor.role,
      action: next.active !== !!cur.active && patch.account_name === undefined && patch.account_number === undefined
        ? (next.active ? "agent_method_enabled" : "agent_method_disabled")
        : "agent_method_updated",
      targetId: agentId,
      beforeState: toRow(cur),
      afterState: row,
    });
    return row;
  }, { duplicateMessage: DUP_MESSAGE });
}

// Replaces ALL of an agent's accounts at once (kept for the existing PUT /methods screen).
export async function replaceAgentMethods(actor: Actor, agentId: string, list: MethodInput[]) {
  const seen = new Set<string>();
  const clean = list.map((m) => {
    const c = cleanMethod(m);
    const key = `${c.kind}:${accountDigits(c.account_number)}`;
    if (seen.has(key)) throw new HttpError(400, "The same account is listed twice", "DUPLICATE_ACCOUNT");
    seen.add(key);
    return c;
  });
  await withTx(async (c) => {
    await assertCanManage(c, actor, agentId);
    const prev = await c.query("select kind, account_name, account_number, active from agent_methods where agent_id = $1", [agentId]);
    await c.query("delete from agent_methods where agent_id = $1", [agentId]);
    for (const m of clean) {
      await c.query(
        "insert into agent_methods(agent_id, kind, account_name, account_number, active) values ($1,$2,$3,$4,$5)",
        [agentId, m.kind, m.account_name, m.account_number, m.active],
      );
    }
    await logAdminAudit(c, {
      actorId: actor.id,
      actorRole: actor.role,
      action: "agent_methods_updated",
      targetId: agentId,
      beforeState: prev.rows,
      afterState: clean,
    });
  });
  return clean.map((m) => ({ ...m, last4: accountLast4(m.account_number) }));
}

// Customer deposit guardrail: the agent must be active and hold an active account of this method.
export async function requireAgentMethod(agentId: string, rawMethod: string): Promise<MethodKind> {
  const kind = normalizeMethodKind(rawMethod);
  if (!kind) {
    throw new HttpError(400, `Unsupported payment method "${rawMethod}". Use: ${METHOD_KINDS.join(", ")}`, "UNSUPPORTED_METHOD");
  }
  const q = await pool.query(
    `select 1 from users u
       join agent_methods m on m.agent_id = u.id and m.active and m.kind = $2
      where u.id = $1 and u.role = 'agent' and u.status = 'active' and not coalesce(u.disabled, false)
      limit 1`,
    [agentId, kind],
  );
  if (!q.rowCount) {
    throw new HttpError(400, "This agent does not accept that payment method right now", "AGENT_METHOD_UNAVAILABLE");
  }
  return kind;
}
