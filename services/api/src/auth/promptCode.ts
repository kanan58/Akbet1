import crypto from "node:crypto";

// AK Prompt / Invite Code rules. Server-authoritative: the web app only displays and sends codes, it never decides anything.
// Self-contained on purpose (no project imports) so the rules can be unit-tested without a database or Firebase.
//   Format   "AK" + 7 digits, /^AK\d{7}$/ (example AK1243575). "Unique" = no two accounts share a code; digits may repeat inside one.
//   Storage  users.prompt_code (UNIQUE index + CHECK + immutable trigger, migration 026), users.referred_by_user_id.
//   Assigned to every role when the account is created (database trigger) and, as a safety net, by ensurePromptCode().
//   Gate     public registration needs the code of an existing, active account, except the exempt emails below.

export const PROMPT_CODE_RE = /^AK\d{7}$/;
const SPACE = 10_000_000;                      // 0000000 .. 9999999

export class PromptCodeError extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }>;
}

// ---------------------------------------------------------------- format
/** What the person typed -> canonical form: upper case, no spaces or hyphens ("ak-124 3575" -> "AK1243575"). */
export const normalizePromptCode = (raw: unknown): string =>
  typeof raw === "string" ? raw.replace(/[\s-]+/g, "").toUpperCase() : "";

export const isPromptCodeFormat = (code: string): boolean => PROMPT_CODE_RE.test(code);

/** One random code from a CSPRNG. `rand` is injectable for tests. Clashes are judged by the unique index, not here. */
export const generatePromptCode = (rand: (maxExclusive: number) => number = (n) => crypto.randomInt(0, n)): string =>
  "AK" + String(rand(SPACE)).padStart(7, "0");

// ---------------------------------------------------------------- who is exempt from the registration gate
const DEFAULT_EXEMPT = "dadekoof@gmail.com";

/** Emails that may register without a code: the server-side Super Admin (SUPER_ADMIN_EMAIL) and PROMPT_CODE_EXEMPT_EMAILS
 *  (comma separated; default dadekoof@gmail.com). Being exempt never grants a role: public sign-up always makes a customer,
 *  and only SUPER_ADMIN_EMAIL is promoted to super_admin by the server (auth/rbac.ts). */
export function exemptEmails(env: Record<string, string | undefined> = process.env): Set<string> {
  const raw = env.PROMPT_CODE_EXEMPT_EMAILS === undefined ? DEFAULT_EXEMPT : env.PROMPT_CODE_EXEMPT_EMAILS;
  const out = new Set(raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
  out.add((env.SUPER_ADMIN_EMAIL || "keolkanan@gmail.com").trim().toLowerCase());
  return out;
}

export const isPromptCodeExempt = (email: string | null | undefined, env: Record<string, string | undefined> = process.env): boolean =>
  !!email && exemptEmails(env).has(email.trim().toLowerCase());

// ---------------------------------------------------------------- public sign-up must not carry privileges
const PRIVILEGED_KEYS = new Set([
  "role", "roles", "status", "disabled", "balance", "wallet", "coins", "agent_id", "agentid", "agent", "parent_id", "parentid",
  "sub_admin_id", "subadminid", "super_admin", "superadmin", "is_admin", "isadmin", "permissions", "firebase_uid", "firebaseuid",
  "uid", "id", "user_id", "userid", "referred_by_user_id", "referredbyuserid", "referred_by", "referredby", "referrer", "referrer_id",
  "inviter_id", "inviterid",
]);

/** Public sign-up always creates a plain customer. A body that tries to set rank, wallet or the inviter is refused loudly. */
export function rejectPrivilegedFields(body: unknown): void {
  if (!body || typeof body !== "object" || Array.isArray(body)) return;     // the schema reports the shape problem
  const refused = Object.keys(body as Record<string, unknown>).filter((k) => PRIVILEGED_KEYS.has(k.toLowerCase()));
  if (refused.length) throw new PromptCodeError(400, `These fields cannot be set when signing up: ${refused.join(", ")}`, "FIELD_NOT_ALLOWED");
}

/** Both spellings are accepted from clients: promptCode and prompt_code. */
export const promptCodeFromBody = (body: unknown): unknown => {
  if (!body || typeof body !== "object") return undefined;
  const b = body as Record<string, unknown>;
  return b.promptCode ?? b.prompt_code;
};

// ---------------------------------------------------------------- registration gate
export const PROMPT_CODE_REQUIRED_MSG = "Enter an AK invite code to sign up. Ask an existing customer or your inviter for theirs (it looks like AK1234567).";
export const PROMPT_CODE_INVALID_MSG = "That invite code is not valid. Check it and try again (it looks like AK1234567).";

/** The id of the active account that owns `code`, or null. Frozen, closed and disabled accounts cannot invite. */
export async function findInviterByCode(db: Queryable, code: string): Promise<string | null> {
  if (!isPromptCodeFormat(code)) return null;
  const r = await db.query(
    "select id from users where prompt_code = $1 and status = 'active' and coalesce(disabled, false) = false limit 1", [code]);
  return r.rows[0]?.id ?? null;
}

export interface Referral { promptCode: string | null; referredByUserId: string | null }

/** Decides whether a sign-up may go ahead. Returns who invited the person (null for exempt sign-ups without a valid code), or
 *  throws PromptCodeError(400, PROMPT_CODE_REQUIRED | PROMPT_CODE_INVALID). Exempt emails are never blocked by this check. */
export async function resolveRegistrationReferral(
  db: Queryable,
  input: { rawCode: unknown; email?: string | null },
  env: Record<string, string | undefined> = process.env,
): Promise<Referral> {
  const exempt = isPromptCodeExempt(input.email, env);
  const code = normalizePromptCode(input.rawCode);
  const none: Referral = { promptCode: null, referredByUserId: null };

  if (!code) {
    if (exempt) return none;
    throw new PromptCodeError(400, PROMPT_CODE_REQUIRED_MSG, "PROMPT_CODE_REQUIRED");
  }
  const inviter = await findInviterByCode(db, code);
  if (!inviter) {
    if (exempt) return none;
    throw new PromptCodeError(400, PROMPT_CODE_INVALID_MSG, "PROMPT_CODE_INVALID");
  }
  return { promptCode: code, referredByUserId: inviter };
}

// ---------------------------------------------------------------- generation (idempotent, collision-safe)
/** Returns the account's code, assigning one first if it has none. Calling it again never changes the code.
 *  Collisions on the unique index are retried with a new random code. Pass `inTransaction: true` when `db` is a client inside
 *  BEGIN so a clash rolls back only to a savepoint instead of aborting the whole transaction. */
export async function ensurePromptCode(
  db: Queryable,
  userId: string,
  opts: { gen?: () => string; maxAttempts?: number; inTransaction?: boolean } = {},
): Promise<{ code: string; created: boolean }> {
  const gen = opts.gen ?? (() => generatePromptCode());
  const max = opts.maxAttempts ?? 20;
  const current = async (): Promise<string | null | undefined> =>
    (await db.query("select prompt_code from users where id = $1", [userId])).rows[0]?.prompt_code;

  const have = await current();
  if (have === undefined) throw new PromptCodeError(404, "Account not found", "ACCOUNT_NOT_FOUND");
  if (have) return { code: have, created: false };

  for (let i = 0; i < max; i++) {
    const candidate = gen();
    if (!isPromptCodeFormat(candidate)) throw new Error("generator produced a malformed code");
    if (opts.inTransaction) await db.query("savepoint prompt_code_try");
    try {
      const up = await db.query("update users set prompt_code = $2 where id = $1 and prompt_code is null returning prompt_code", [userId, candidate]);
      if (opts.inTransaction) await db.query("release savepoint prompt_code_try");
      if (up.rows[0]?.prompt_code) return { code: up.rows[0].prompt_code, created: true };
      const again = await current();                       // another request assigned it first
      if (again) return { code: again, created: false };
    } catch (e: any) {
      if (opts.inTransaction) await db.query("rollback to savepoint prompt_code_try");
      if (e?.code === "23505") continue;                   // someone else holds this code: draw another
      throw e;
    }
  }
  throw new PromptCodeError(503, "Could not create your code right now. Try again in a moment.", "PROMPT_CODE_UNAVAILABLE");
}
