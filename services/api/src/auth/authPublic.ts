import crypto from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { getAuth } from "firebase-admin/auth";
import { pool, withTx, HttpError } from "../lib/db.js";
import { withDbRetry } from "../db.js";
import { normalizeEmail } from "../authGate.js";
import { ensureFirebaseAdmin, hasFirebaseCredentials } from "../firebaseAdmin.js";
import { PASSWORD_MESSAGE, passwordOk, phoneLoginEmail, toE164 } from "../auth/identity.js";
import {
  LINK_TTL_MS, MAX_CHALLENGES_PER_TARGET_HOUR, OTP_TTL_MS,
  closeChallenge, createChallenge, newOtp, recentChallengeCount, reopenChallenge, supersedeOpen, verifyOtp,
  type Challenge,
} from "../auth/otp.js";
import { deepLink, otpText, telegramConfigured, tgSend } from "../auth/telegram.js";
import { sendOtpEmail } from "../auth/mailer.js";
import { PromptCodeError, promptCodeFromBody, rejectPrivilegedFields, resolveRegistrationReferral } from "../auth/promptCode.js";

ensureFirebaseAdmin();

// Public routes (no login yet). Mounted in index.ts BEFORE the authenticate middleware.
//   POST /auth/register/start     needs promptCode (AK + 7 digits of an existing active account) unless the email is exempt
//   POST /auth/register/verify    re-checks the code on the server, stores users.referred_by_user_id; role is always customer
//   POST /auth/forgot-password/start
//   POST /auth/forgot-password/confirm
export const authPublicRouter = Router();

// ---- per-IP limits on top of the global one. Per-code attempt limits live in the database (otp_challenges). ----
const limiter = (limit: number) => rateLimit({
  windowMs: 10 * 60_000,
  limit,
  skip: () => process.env.DISABLE_RATE_LIMITS === "true",
  message: { error: "Too many requests. Try again in a few minutes.", code: "RATE_LIMITED" },
});
const startLimit = limiter(15);
const verifyLimit = limiter(30);

// ---- input ----
const emptyToUndefined = (v: unknown) => (v === "" || v === null ? undefined : v);
const emailField = z.string().trim().email().max(120).transform(normalizeEmail);
const phoneField = z.string().trim().max(30).transform((raw, ctx) => {
  const p = toE164(raw);
  if (!p) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter a valid Ethiopian mobile number." });
    return z.NEVER;
  }
  return p;
});
const passwordField = z.string().max(128).refine(passwordOk, { message: PASSWORD_MESSAGE });
const optEmail = z.preprocess(emptyToUndefined, emailField.optional());
const optPhone = z.preprocess(emptyToUndefined, phoneField.optional());
const optName = z.preprocess(emptyToUndefined, z.string().trim().min(2).max(80).optional());
const otpField = z.string().trim().regex(/^\d{6}$/, "The code is 6 digits.");

const startSchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("telegram"), phone: phoneField, email: optEmail, password: passwordField, fullName: optName }),
  z.object({ method: z.literal("email"), email: emailField, phone: optPhone, password: passwordField, fullName: optName }),
]);
const verifySchema = z.object({ challengeId: z.string().uuid(), otp: otpField, password: passwordField });

const forgotStartSchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("telegram"), phone: phoneField }),
  z.object({ method: z.literal("email"), email: emailField }),
]);
const forgotConfirmSchema = z.object({ challengeId: z.string().uuid(), otp: otpField, newPassword: passwordField });

// Sign-up is server-authoritative: the role is hard-coded to 'customer', the inviter comes only from the server-checked code,
// and a body that tries to set role / wallet / inviter is refused. PromptCodeError (rules module) -> HttpError (keeps its code).
const asHttp = (e: unknown): unknown => (e instanceof PromptCodeError ? new HttpError(e.status, e.message, e.code) : e);
const guardSignupBody = (body: unknown) => {
  try { rejectPrivilegedFields(body); } catch (e) { throw asHttp(e); }
};

const OTP_INVALID = () => new HttpError(400, "That code is wrong or has expired. Request a new one.", "OTP_INVALID");
const needFirebase = () => {
  if (!hasFirebaseCredentials()) throw new HttpError(503, "Account service is temporarily unavailable. Try again later.", "AUTH_UNAVAILABLE");
};

// ---------------------------------------------------------------- register/start
// The password is only checked here. It is NOT stored (not even hashed): the client sends it again with the code,
// and it goes straight to Firebase, which keeps the only password hash.
authPublicRouter.post("/register/start", startLimit, async (req, res) => {
  guardSignupBody(req.body);
  const b = startSchema.parse(req.body);
  const phone: string | null = b.phone ?? null;
  const email: string | null = b.email ?? null;

  // Mandatory gate: the code of an existing active account (or an exempt email such as the bootstrap Super Admin).
  // Checked first so nothing is sent or stored for a sign-up that cannot succeed. The same check runs again at verify.
  const referral = await resolveRegistrationReferral(pool, { rawCode: promptCodeFromBody(req.body), email })
    .catch((e) => { throw asHttp(e); });

  const hit = await withDbRetry(() => pool.query(
    `select (phone_e164 = $1::text or phone = $1::text) as phone_hit, (lower(email) = $2::text) as email_hit
       from users where phone_e164 = $1::text or phone = $1::text or lower(email) = $2::text`,
    [phone, email]));
  if (hit.rows.some((r) => r.phone_hit)) throw new HttpError(409, "This phone number already has an account. Log in, or reset your password.", "PHONE_TAKEN");
  if (hit.rows.some((r) => r.email_hit)) throw new HttpError(409, "This email already has an account. Log in, or reset your password.", "EMAIL_TAKEN");

  const rateTarget = b.method === "telegram" ? { phone, email: null } : { phone: null, email };
  if ((await withDbRetry(() => recentChallengeCount(pool, "register", rateTarget.phone, rateTarget.email))) >= MAX_CHALLENGES_PER_TARGET_HOUR) {
    throw new HttpError(429, "Too many codes requested. Try again in an hour.", "OTP_RATE_LIMIT");
  }

  if (b.method === "telegram") {
    if (!telegramConfigured()) throw new HttpError(503, "Telegram sign-up is not available right now. Use email instead.", "TELEGRAM_UNAVAILABLE");
    // No code yet: it is sent only after the person opens the bot link and shares their own contact (see telegramWebhook.ts).
    const id = await withTx(async (c) => {
      await supersedeOpen(c, "register", phone, null);
      return createChallenge(c, {
        purpose: "register", channel: "telegram", phone, otp: null, ttlMs: LINK_TTL_MS,
        payload: { fullName: b.fullName ?? null, email, promptCode: referral.promptCode },
      });
    });
    return res.status(201).json({ method: "telegram", challengeId: id, deepLink: deepLink(id), expiresInSec: LINK_TTL_MS / 1000 });
  }

  const otp = newOtp();
  const id = await withTx(async (c) => {
    await supersedeOpen(c, "register", null, email);
    return createChallenge(c, {
      purpose: "register", channel: "email", email, otp, ttlMs: OTP_TTL_MS,
      payload: { fullName: b.fullName ?? null, phone, promptCode: referral.promptCode },
    });
  });
  try {
    await sendOtpEmail(email!, otp, "register");
  } catch (e) {
    await closeChallenge(id);
    throw e;
  }
  res.status(201).json({ method: "email", challengeId: id, expiresInSec: OTP_TTL_MS / 1000 });
});

// ---------------------------------------------------------------- register/verify
authPublicRouter.post("/register/verify", verifyLimit, async (req, res) => {
  guardSignupBody(req.body);
  const b = verifySchema.parse(req.body);
  needFirebase();

  // Check the invite code BEFORE the one-time code is spent. If the inviter's code stopped being valid since /start, say so now:
  // otherwise the code would be burned first (and a Telegram sign-up would have to redo the bot steps just to learn the same thing).
  await precheckInvite(b.challengeId);

  const v = await verifyOtp(b.challengeId, "register", b.otp);
  if (!v.ok) throw OTP_INVALID();

  try {
    res.status(201).json(await createCustomerAccount(v.row, b.password));
  } catch (e) {
    // A server-side failure gives the code back so the person can retry; a conflict (already registered) does not.
    if (!(e instanceof HttpError)) await reopenChallenge(v.row.id);
    throw e;
  }
});

// Read-only look at the open sign-up (nothing is consumed): is the invite code it carries still usable?
// Unknown, used or expired challenges are left to verifyOtp, which answers with the usual generic error.
async function precheckInvite(challengeId: string): Promise<void> {
  const r = await withDbRetry(() => pool.query(
    "select channel, target_email, payload from otp_challenges where id = $1 and purpose = 'register' and consumed_at is null and expires_at > now()",
    [challengeId]));
  const row = r.rows[0];
  if (!row) return;
  const p = row.payload ?? {};
  const email: string | null = row.channel === "telegram" ? (p.email ?? null) : (row.target_email ?? null);
  await resolveRegistrationReferral(pool, { rawCode: p.promptCode, email }).catch((e) => { throw asHttp(e); });
}

async function createCustomerAccount(ch: Challenge, password: string) {
  const p = ch.payload ?? {};
  const viaTelegram = ch.channel === "telegram";
  const phone: string | null = viaTelegram ? ch.target_phone_e164 : (p.phone ?? null);
  const email: string | null = viaTelegram ? null : ch.target_email;   // phone sign-ups are phone-only (an unverified email would lock them in read-only mode)
  const fullName: string | null = p.fullName ?? null;
  const phoneVerified = viaTelegram;                       // the Telegram contact check proved the phone
  const emailVerified = !viaTelegram;                      // the emailed code proved the email
  const loginEmail = email ?? phoneLoginEmail(phone!);     // phone-only accounts get a private login email

  // 0) the invite code, checked again on the server before anything is created (the inviter may have been frozen since /start)
  const referral = await resolveRegistrationReferral(pool, { rawCode: p.promptCode, email: email ?? p.email ?? null })
    .catch((e) => { throw asHttp(e); });

  // 1) the Firebase login (it holds the only password hash)
  let uid: string;
  try {
    const fb = await getAuth().createUser({
      email: loginEmail,
      password,
      // a phone-only login email is ours, so it counts as verified; a typed email counts only if the emailed code proved it
      emailVerified: email ? emailVerified : true,
      ...(fullName ? { displayName: fullName } : {}),
    });
    uid = fb.uid;
  } catch (e: any) {
    if (e?.code === "auth/email-already-exists") throw new HttpError(409, "This account already exists. Log in, or reset your password.", "EMAIL_TAKEN");
    if (e?.code === "auth/invalid-password" || e?.code === "auth/weak-password") throw new HttpError(400, PASSWORD_MESSAGE, "WEAK_PASSWORD");
    throw e;
  }

  // 2) the Postgres account + wallet. Role is ALWAYS 'customer'; prompt_code is assigned by the database trigger (migration 026);
  //    referred_by_user_id comes only from the server-checked code, never from the request.
  let userId = "";
  let promptCode: string | null = null;
  try {
    for (let attempt = 0; ; attempt++) {                   // a clash on the unique prompt_code index is astronomically rare: draw again
      try {
        const made = await withTx(async (c) => {
          const ins = await c.query(
            `insert into users (firebase_uid, email, phone, phone_e164, phone_verified, telegram_user_id, telegram_chat_id, full_name, role, referred_by_user_id)
             values ($1, $2, $3, $3, $4, $5, $6, $7, 'customer', $8) returning id, prompt_code`,
            [uid, email, phone, phoneVerified, viaTelegram ? ch.telegram_user_id : null, viaTelegram ? ch.telegram_chat_id : null, fullName, referral.referredByUserId]);
          const id = ins.rows[0].id as string;
          await c.query("insert into wallets (user_id) values ($1) on conflict do nothing", [id]);
          await c.query("insert into audit_log (actor, action, details) values ($1, 'register_otp', $2)",
            [id, JSON.stringify({ channel: ch.channel, hasEmail: !!email, hasPhone: !!phone, referredBy: referral.referredByUserId })]);
          return { id, code: (ins.rows[0].prompt_code as string | null) ?? null };
        });
        userId = made.id; promptCode = made.code;
        break;
      } catch (e: any) {
        if (e?.code === "23505" && /prompt_code/.test(String(e?.constraint ?? "")) && attempt < 3) continue;
        throw e;
      }
    }
  } catch (e: any) {
    await getAuth().deleteUser(uid).catch(() => {});       // never leave a login without an account
    if (e?.code === "23505") {
      const k = String(e?.constraint ?? "");
      if (k.includes("telegram")) throw new HttpError(409, "This Telegram account is already linked to another account. Log in instead.", "TELEGRAM_TAKEN");
      if (k.includes("email")) throw new HttpError(409, "This email already has an account. Log in, or reset your password.", "EMAIL_TAKEN");
      throw new HttpError(409, "This phone number already has an account. Log in, or reset your password.", "PHONE_TAKEN");
    }
    throw e;
  }

  // 3) a session: the app signs in with this token (Firebase signInWithCustomToken) and then uses normal ID tokens
  const customToken = await getAuth().createCustomToken(uid);
  return { ok: true, customToken, user: { id: userId, role: "customer", email, phone, phoneVerified, emailVerified: !!email && emailVerified, promptCode } };
}

// ---------------------------------------------------------------- forgot-password/start
// Always answers the same way, whether or not an account exists, so it cannot be used to find out who is registered.
const FORGOT_MESSAGE = "If an account matches, we sent a code. It expires in 10 minutes.";

authPublicRouter.post("/forgot-password/start", startLimit, async (req, res) => {
  const b = forgotStartSchema.parse(req.body);
  let challengeId: string = crypto.randomUUID();           // a decoy unless a real code is issued below

  if (b.method === "telegram") {
    // Only accounts that already linked Telegram (they signed up with it) can receive a code there.
    const u = (await withDbRetry(() => pool.query(
      `select id, telegram_chat_id from users
        where phone_e164 = $1 and role = 'customer' and status = 'active' and firebase_uid is not null and telegram_chat_id is not null`,
      [b.phone]))).rows[0];
    if (u && telegramConfigured() && (await recentChallengeCount(pool, "reset_password", b.phone, null)) < MAX_CHALLENGES_PER_TARGET_HOUR) {
      const otp = newOtp();
      const id = await withTx(async (c) => {
        await supersedeOpen(c, "reset_password", b.phone, null);
        return createChallenge(c, { purpose: "reset_password", channel: "telegram", phone: b.phone, userId: u.id, otp, ttlMs: OTP_TTL_MS });
      });
      challengeId = id;
      if (!(await tgSend(u.telegram_chat_id, otpText(otp, "reset_password")))) await closeChallenge(id);
    }
  } else {
    const u = (await withDbRetry(() => pool.query(
      `select id from users where lower(email) = $1 and role = 'customer' and status = 'active' and firebase_uid is not null`,
      [b.email]))).rows[0];
    if (u && (await recentChallengeCount(pool, "reset_password", null, b.email)) < MAX_CHALLENGES_PER_TARGET_HOUR) {
      const otp = newOtp();
      const id = await withTx(async (c) => {
        await supersedeOpen(c, "reset_password", null, b.email);
        return createChallenge(c, { purpose: "reset_password", channel: "email", email: b.email, userId: u.id, otp, ttlMs: OTP_TTL_MS });
      });
      challengeId = id;
      try {
        await sendOtpEmail(b.email, otp, "reset_password");
      } catch {
        await closeChallenge(id);                          // a send failure must not look different from "no such account"
      }
    }
  }

  res.json({ ok: true, challengeId, expiresInSec: OTP_TTL_MS / 1000, message: FORGOT_MESSAGE });
});

// ---------------------------------------------------------------- forgot-password/confirm
authPublicRouter.post("/forgot-password/confirm", verifyLimit, async (req, res) => {
  const b = forgotConfirmSchema.parse(req.body);
  needFirebase();

  const v = await verifyOtp(b.challengeId, "reset_password", b.otp);
  if (!v.ok) throw OTP_INVALID();

  const u = (await withDbRetry(() => pool.query("select id, firebase_uid, role, status from users where id = $1", [v.row.user_id]))).rows[0];
  if (!u || !u.firebase_uid || u.role !== "customer" || u.status !== "active") throw OTP_INVALID();

  try {
    await getAuth().updateUser(u.firebase_uid, {
      password: b.newPassword,
      ...(v.row.channel === "email" ? { emailVerified: true } : {}),   // the emailed code just proved the mailbox
    });
    await getAuth().revokeRefreshTokens(u.firebase_uid);               // signs the account out everywhere
  } catch (e: any) {
    if (e?.code === "auth/invalid-password" || e?.code === "auth/weak-password") {
      await reopenChallenge(v.row.id);
      throw new HttpError(400, PASSWORD_MESSAGE, "WEAK_PASSWORD");
    }
    await reopenChallenge(v.row.id);
    throw e;
  }

  await pool.query("insert into audit_log (actor, action, details) values ($1, 'password_reset_otp', $2)",
    [u.id, JSON.stringify({ channel: v.row.channel })]).catch(() => {});
  res.json({ ok: true, message: "Your password was changed. Log in with your new password." });
});
