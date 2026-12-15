import { Router } from "express";
import { z } from "zod";
import { getAuth } from "firebase-admin/auth";
import type { PoolClient } from "pg";
import { pool, withTx, HttpError } from "../lib/db.js";
import { withDbRetry } from "../db.js";
import { ensureFirebaseAdmin } from "../firebaseAdmin.js";
import { normalizeEmail } from "../authGate.js";
import { PASSWORD_MESSAGE, isPhoneLoginEmail, passwordOk, phoneLoginEmail, toE164 } from "../auth/identity.js";
import { logAdminAudit } from "../audit.js";
import { getVipView } from "../vip/service.js";
import { PromptCodeError, ensurePromptCode } from "../auth/promptCode.js";

ensureFirebaseAdmin();

// Own-account profile for every role (customer, agent, sub_admin, super_admin). Mounted in index.ts as /me, behind
// authenticate. The target is ALWAYS req.user (the verified token); no id is ever read from the request.
//   GET   /me/profile
//   PATCH /me/profile          full_name, username, email, phone, preferred_language (+ current_password for email / phone)
//   POST  /me/change-password  current_password, new_password
export const profileRouter = Router();

const SUPER_ADMIN_EMAIL = (process.env.SUPER_ADMIN_EMAIL || "keolkanan@gmail.com").toLowerCase();
const COLS = "id, role, email, phone, phone_e164, phone_verified, full_name, username, preferred_language, created_at, prompt_code";

// ------------------------------------------------------------------ input
// Both spellings are accepted (the API uses snake_case in the task, the web app camelCase).
const ALIASES: Record<string, string> = {
  full_name: "fullName",
  preferred_language: "preferredLanguage",
  current_password: "currentPassword",
  new_password: "newPassword",
};
const PROFILE_FIELDS = ["fullName", "username", "email", "phone", "preferredLanguage"] as const;
type ProfileField = (typeof PROFILE_FIELDS)[number];

// Anything that touches money, rank or the agent hierarchy gets a clear refusal instead of being ignored silently.
const FORBIDDEN = new Set([
  "role", "roles", "balance", "wallet", "coins", "status", "disabled", "frozen", "wallet_locked", "walletlocked",
  "agent_id", "agentid", "agent", "parent_id", "parentid", "parent", "sub_admin_id", "subadminid", "super_admin",
  "superadmin", "permissions", "slot", "fraud_strikes", "firebase_uid", "firebaseuid", "uid", "id", "user_id", "userid",
  "created_at", "createdat", "prompt_code", "promptcode", "referred_by_user_id", "referredbyuserid", "phone_verified", "phoneverified", "phone_e164", "telegram_user_id", "telegram_chat_id",
]);

function normalizeBody(body: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Send a JSON object.", "INVALID_BODY");
  const src = body as Record<string, unknown>;
  const refused = Object.keys(src).filter((k) => FORBIDDEN.has(k.toLowerCase()));
  if (refused.length) throw new HttpError(400, `These fields cannot be changed here: ${refused.join(", ")}`, "FIELD_NOT_ALLOWED");
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    const key = ALIASES[k] ?? k;
    if (!allowed.includes(key)) throw new HttpError(400, `Unknown field: ${k}`, "FIELD_NOT_ALLOWED");
    if (key in out) throw new HttpError(400, `Send ${key} only once.`, "DUPLICATE_FIELD");
    out[key] = v;
  }
  return out;
}

const RESERVED_USERNAMES = new Set([
  "admin", "administrator", "root", "system", "support", "help", "akbet", "official", "staff", "moderator", "mod",
  "agent", "subadmin", "sub_admin", "superadmin", "super_admin", "owner", "null", "undefined", "me", "api",
]);

const nameField = z.string().trim().transform((s) => s.replace(/\s+/g, " "))
  .pipe(z.string().min(2, "Name is too short").max(80, "Name is too long")
    .regex(/^[\p{L}\p{M}][\p{L}\p{M}\p{N} .'\-]*$/u, "Name has characters that are not allowed"));
const usernameField = z.string().trim().toLowerCase()
  .regex(/^[a-z0-9][a-z0-9_.]{2,23}$/, "Username: 3-24 characters, letters, numbers, _ or .")
  .refine((u) => !RESERVED_USERNAMES.has(u), "That username is reserved");
const emailField = z.string().trim().email("Enter a valid email").max(120).transform(normalizeEmail);
const phoneField = z.string().trim().max(30).transform((raw, ctx) => {
  const p = toE164(raw);
  if (!p) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter a valid Ethiopian mobile number." });
    return z.NEVER;
  }
  return p;
});
const passwordInput = z.string().min(1).max(128);

const patchSchema = z.object({
  fullName: nameField.optional(),
  username: usernameField.optional(),
  email: emailField.optional(),
  phone: phoneField.optional(),
  preferredLanguage: z.enum(["en", "am"]).optional(),
  currentPassword: passwordInput.optional(),
}).strict();

const changePasswordSchema = z.object({
  currentPassword: passwordInput,
  newPassword: z.string().max(128).refine(passwordOk, { message: PASSWORD_MESSAGE }),
}).strict();

// ------------------------------------------------------------------ current password check
// Firebase Admin cannot check a password, so the current password is verified with Firebase's own sign-in endpoint
// (accounts:signInWithPassword, no session is created). Needs the Web API key: FIREBASE_WEB_API_KEY (falls back to
// NEXT_PUBLIC_FIREBASE_API_KEY). If that key is restricted to your website, also set FIREBASE_AUTH_REFERER to its origin.
// Wrong guesses are limited per account on top of Firebase's own throttling.
const MAX_WRONG = 6;
const WRONG_WINDOW_MS = 15 * 60_000;
const wrong = new Map<string, { n: number; until: number }>();

function assertNotLocked(userId: string) {
  const f = wrong.get(userId);
  if (f && f.until > Date.now() && f.n >= MAX_WRONG)
    throw new HttpError(429, "Too many wrong passwords. Try again in a few minutes.", "TOO_MANY_ATTEMPTS");
}
function noteWrong(userId: string) {
  const now = Date.now();
  const f = wrong.get(userId);
  wrong.set(userId, f && f.until > now ? { n: f.n + 1, until: f.until } : { n: 1, until: now + WRONG_WINDOW_MS });
  if (wrong.size > 5000) for (const [k, v] of wrong) if (v.until < now) wrong.delete(k);
}

async function verifyCurrentPassword(userId: string, firebaseUid: string, password: string): Promise<void> {
  assertNotLocked(userId);
  const unavailable = () => new HttpError(503, "The password check is temporarily unavailable. Try again later.", "PASSWORD_CHECK_UNAVAILABLE");
  const key = (process.env.FIREBASE_WEB_API_KEY || process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "").trim();
  if (!key) {
    console.error(JSON.stringify({ severity: "ERROR", message: "FIREBASE_WEB_API_KEY is not set: cannot verify the current password" }));
    throw unavailable();
  }
  let loginEmail: string | undefined;
  try {
    loginEmail = (await getAuth().getUser(firebaseUid)).email ?? undefined;   // the real sign-in email (phone accounts use a placeholder)
  } catch {
    throw unavailable();
  }
  if (!loginEmail) throw unavailable();

  const referer = process.env.FIREBASE_AUTH_REFERER?.trim();
  let resp: Awaited<ReturnType<typeof fetch>>;
  try {
    resp = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(referer ? { referer } : {}) },
      body: JSON.stringify({ email: loginEmail, password, returnSecureToken: false }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw unavailable();
  }
  if (resp.ok) { wrong.delete(userId); return; }

  const code = String(((await resp.json().catch(() => null)) as any)?.error?.message ?? "");
  if (/^(INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS|EMAIL_NOT_FOUND)/.test(code)) {
    noteWrong(userId);
    throw new HttpError(403, "Your current password is wrong.", "CURRENT_PASSWORD_WRONG");
  }
  if (/^TOO_MANY_ATTEMPTS/.test(code)) throw new HttpError(429, "Too many wrong passwords. Try again in a few minutes.", "TOO_MANY_ATTEMPTS");
  if (/^USER_DISABLED/.test(code)) throw new HttpError(403, "Account disabled", "ACCOUNT_DISABLED");
  console.warn(JSON.stringify({ severity: "WARNING", message: "signInWithPassword unexpected answer", status: resp.status, code: code.slice(0, 80) }));
  throw unavailable();
}

// ------------------------------------------------------------------ shape
const phoneOf = (r: any): string | null => r.phone_e164 ?? r.phone ?? null;

function toProfile(r: any, emailVerified: boolean | undefined, phoneOnly: boolean) {
  return {
    id: r.id,
    role: r.role,
    fullName: r.full_name ?? null,
    username: r.username ?? null,
    email: r.email ?? null,
    emailVerified: !phoneOnly && !!r.email && emailVerified === true,
    phone: phoneOf(r),
    phoneVerified: r.phone_verified === true,
    preferredLanguage: r.preferred_language ?? "en",
    loginMethod: phoneOnly ? "phone" : "email",
    createdAt: r.created_at,
    promptCode: r.prompt_code ?? null,        // AK + 7 digits, every role; read-only
    editable: [...PROFILE_FIELDS],
    emailEditable: r.role !== "super_admin",   // the Super Admin email is fixed by SUPER_ADMIN_EMAIL on the server
  };
}

const isPhoneOnly = (req: { user?: { email: string | null } }) => !req.user?.email;

const loadRow = async (c: Pick<PoolClient, "query">, id: string, lock = false) =>
  (await c.query(`select ${COLS} from users where id = $1${lock ? " for update" : ""}`, [id])).rows[0];

async function audit(c: Pick<PoolClient, "query">, actor: string, role: string, action: string, details: Record<string, unknown>) {
  await c.query("insert into audit_log (actor, action, details) values ($1, $2, $3::jsonb)", [actor, action, JSON.stringify(details)]);
  // Staff actions also go to the immutable staff trail.
  if (role !== "customer") {
    await logAdminAudit(c as any, { actorId: actor, actorRole: role, action, targetId: actor, afterState: details });
  }
}

// ------------------------------------------------------------------ routes
profileRouter.get("/profile", async (req, res) => {
  let row = await withDbRetry(() => loadRow(pool, req.user!.id));
  if (!row) throw new HttpError(404, "Account not found", "ACCOUNT_NOT_FOUND");
  // Viewing the profile assigns the AK code if the account somehow has none (idempotent; never fails the profile).
  if (!row.prompt_code) {
    await ensurePromptCode(pool, req.user!.id).then(() => withDbRetry(() => loadRow(pool, req.user!.id)))
      .then((r) => { if (r) row = r; }).catch(() => {});
  }
  // VIP level, progress and the 30-level ladder (customers only). It must never break the profile: if it fails the field is null.
  const vip = row.role === "customer"
    ? await getVipView(req.user!.id).catch((e: any) => {
        console.warn(JSON.stringify({ severity: "WARNING", message: "vip view failed: " + String(e?.message ?? e).slice(0, 160) }));
        return null;
      })
    : null;
  res.json({ ...toProfile(row, req.user!.emailVerified, isPhoneOnly(req)), vip });
});

// AK Prompt / Invite Code of the signed-in account, any role. The body is ignored: nobody can choose or change a code.
const promptCodeReply = async (userId: string) => {
  try {
    const { code, created } = await ensurePromptCode(pool, userId);
    return { promptCode: code, created };
  } catch (e) {
    if (e instanceof PromptCodeError) throw new HttpError(e.status, e.message, e.code);
    throw e;
  }
};
profileRouter.get("/prompt-code", async (req, res) => {
  const r = await withDbRetry(() => pool.query("select prompt_code from users where id = $1", [req.user!.id]));
  if (!r.rows.length) throw new HttpError(404, "Account not found", "ACCOUNT_NOT_FOUND");
  res.json({ promptCode: r.rows[0].prompt_code ?? null });
});
profileRouter.post("/prompt-code", async (req, res) => {
  res.json(await promptCodeReply(req.user!.id));
});

profileRouter.patch("/profile", async (req, res) => {
  const user = req.user!;
  const phoneOnly = isPhoneOnly(req);
  const b = patchSchema.parse(normalizeBody(req.body, [...PROFILE_FIELDS, "currentPassword"]));
  const wanted = PROFILE_FIELDS.filter((f) => b[f] !== undefined);
  if (!wanted.length) throw new HttpError(400, "Nothing to change. Send at least one profile field.", "NO_CHANGES");

  // 1. What would actually change? (values equal to the current ones are ignored)
  const before = await withDbRetry(() => loadRow(pool, user.id));
  if (!before) throw new HttpError(404, "Account not found", "ACCOUNT_NOT_FOUND");
  const current: Record<ProfileField, string | null> = {
    fullName: before.full_name ?? null, username: before.username ?? null, email: before.email ?? null,
    phone: phoneOf(before), preferredLanguage: before.preferred_language ?? "en",
  };
  const changed = wanted.filter((f) => b[f] !== current[f]);
  if (!changed.length) {
    res.json({ ...toProfile(before, user.emailVerified, phoneOnly), changed: [], reauthRequired: false });
    return;
  }

  // 2. Rules that do not need the database
  if (changed.includes("email")) {
    const email = b.email as string;
    if (user.role === "super_admin")
      throw new HttpError(403, "The Super Admin email cannot be changed here.", "EMAIL_LOCKED");
    if (email === SUPER_ADMIN_EMAIL) throw new HttpError(403, "That email address is reserved.", "EMAIL_RESERVED");
    if (isPhoneLoginEmail(email)) throw new HttpError(400, "Enter a valid email", "INVALID_EMAIL");
  }
  // Email and phone are how a person signs in and gets reached: the current password is required for both.
  const sensitive = changed.includes("email") || changed.includes("phone");
  if (sensitive) {
    if (!b.currentPassword) throw new HttpError(400, "Enter your current password to change your email or phone.", "CURRENT_PASSWORD_REQUIRED");
    await verifyCurrentPassword(user.id, user.uid, b.currentPassword);
  }

  // 3. One transaction: lock the row, check uniqueness, change the sign-in identity in Firebase if needed, update, audit.
  const newLoginEmail =
    phoneOnly && changed.includes("phone") ? phoneLoginEmail(b.phone as string)       // phone accounts sign in with a phone-based placeholder email
    : !phoneOnly && changed.includes("email") ? (b.email as string)
    : null;
  let revert: (() => Promise<void>) | null = null;
  let after: any;
  try {
    after = await withTx(async (c) => {
      const row = await loadRow(c, user.id, true);
      if (!row) throw new HttpError(404, "Account not found", "ACCOUNT_NOT_FOUND");

      const taken = async (sql: string, v: string) => (await c.query(sql, [v, user.id])).rowCount! > 0;
      if (changed.includes("username") && (await taken("select 1 from users where username = $1 and id <> $2", b.username as string)))
        throw new HttpError(409, "That username is already taken.", "USERNAME_TAKEN");
      if (changed.includes("email") && (await taken("select 1 from users where lower(email) = $1 and id <> $2", b.email as string)))
        throw new HttpError(409, "That email is already in use.", "EMAIL_TAKEN");
      if (changed.includes("phone") && (await taken("select 1 from users where (phone = $1 or phone_e164 = $1) and id <> $2", b.phone as string)))
        throw new HttpError(409, "That phone number is already in use.", "PHONE_TAKEN");

      if (newLoginEmail) {
        const fb = getAuth();
        const prior = (await fb.getUser(user.uid)).email;
        try {
          await fb.updateUser(user.uid, phoneOnly ? { email: newLoginEmail } : { email: newLoginEmail, emailVerified: false });
        } catch (e: any) {
          if (e?.code === "auth/email-already-exists")
            throw phoneOnly ? new HttpError(409, "That phone number is already in use.", "PHONE_TAKEN") : new HttpError(409, "That email is already in use.", "EMAIL_TAKEN");
          throw e;
        }
        revert = async () => { if (prior) await fb.updateUser(user.uid, { email: prior }); };
      }

      const sets: string[] = [];
      const vals: unknown[] = [user.id];
      const put = (col: string, v: unknown, extra?: string) => { vals.push(v); sets.push(`${col} = $${vals.length}`); if (extra) sets.push(extra); };
      if (changed.includes("fullName")) put("full_name", b.fullName);
      if (changed.includes("username")) put("username", b.username);
      if (changed.includes("email")) put("email", b.email);
      if (changed.includes("phone")) put("phone", b.phone, "phone_verified = false");   // the phone_e164 column follows through its trigger
      if (changed.includes("preferredLanguage")) put("preferred_language", b.preferredLanguage);

      let updated;
      try {
        updated = (await c.query(`update users set ${sets.join(", ")} where id = $1 returning ${COLS}`, vals)).rows[0];
      } catch (e: any) {
        if (e?.code === "23505") {
          const k = String(e.constraint ?? "");
          if (/username/.test(k)) throw new HttpError(409, "That username is already taken.", "USERNAME_TAKEN");
          if (/email/.test(k)) throw new HttpError(409, "That email is already in use.", "EMAIL_TAKEN");
          if (/phone/.test(k)) throw new HttpError(409, "That phone number is already in use.", "PHONE_TAKEN");
          throw new HttpError(409, "Those details are already in use.", "DUPLICATE");
        }
        throw e;
      }

      const snap = (r: any) => Object.fromEntries(changed.map((f) => [f, f === "phone" ? phoneOf(r) : (r as any)[({ fullName: "full_name", username: "username", email: "email", preferredLanguage: "preferred_language" } as any)[f]]]));
      await audit(c, user.id, user.role, "profile_update", { changed, before: snap(row), after: snap(updated) });
      return updated;
    });
  } catch (e) {
    if (revert) await (revert as () => Promise<void>)().catch((x) => console.error(JSON.stringify({ severity: "ERROR", message: "profile: could not restore the Firebase login email", detail: String(x?.message ?? x) })));
    throw e;
  }

  // The sign-in identity changed: end every session so the next sign-in uses it (the old tokens stop working).
  let reauthRequired = false;
  if (newLoginEmail) {
    await getAuth().revokeRefreshTokens(user.uid).catch((x) => console.error(JSON.stringify({ severity: "ERROR", message: "profile: revokeRefreshTokens failed", detail: String(x?.message ?? x) })));
    reauthRequired = true;
  }
  res.json({
    ...toProfile(after, user.emailVerified, phoneOnly),
    ...(changed.includes("email") && !phoneOnly ? { emailVerified: false } : {}),
    changed,
    reauthRequired,
    emailVerificationRequired: changed.includes("email"),
  });
});

profileRouter.post("/change-password", async (req, res) => {
  const user = req.user!;
  const b = changePasswordSchema.parse(normalizeBody(req.body, ["currentPassword", "newPassword"]));
  if (b.newPassword === b.currentPassword)
    throw new HttpError(400, "Choose a new password that is different from the current one.", "SAME_PASSWORD");

  await verifyCurrentPassword(user.id, user.uid, b.currentPassword);
  try {
    await getAuth().updateUser(user.uid, { password: b.newPassword });
    await getAuth().revokeRefreshTokens(user.uid);           // signs the account out everywhere, like the reset flow
  } catch (e: any) {
    if (e?.code === "auth/invalid-password" || e?.code === "auth/weak-password") throw new HttpError(400, PASSWORD_MESSAGE, "WEAK_PASSWORD");
    throw e;
  }
  try {
    await audit(pool, user.id, user.role, "password_change", { role: user.role });
  } catch (e: any) {
    console.error(JSON.stringify({ severity: "ERROR", message: "password_change audit entry failed", detail: String(e?.message ?? e) }));
  }
  res.json({ ok: true, reauthRequired: true, message: "Your password was changed. Sign in again with your new password." });
});
