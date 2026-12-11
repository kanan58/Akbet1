import crypto from "node:crypto";
import type { PoolClient } from "pg";
import { pool, withTx, HttpError } from "../lib/db.js";
import { getAppEnv } from "../mode.js";

export type Purpose = "register" | "reset_password";
export type Channel = "telegram" | "email";
type Queryable = Pick<PoolClient, "query">;

export const OTP_TTL_MS = 10 * 60_000;            // a sent code is valid for 10 minutes
export const LINK_TTL_MS = 15 * 60_000;           // the Telegram deep link is valid for 15 minutes
export const MAX_ATTEMPTS = 5;                    // wrong guesses allowed per code
export const MAX_CHALLENGES_PER_TARGET_HOUR = 5;  // codes per phone/email per hour

export interface Challenge {
  id: string;
  purpose: Purpose;
  channel: Channel;
  target_phone_e164: string | null;
  target_email: string | null;
  user_id: string | null;
  otp_hash: string;
  expires_at: Date;
  attempts_used: number;
  max_attempts: number;
  consumed_at: Date | null;
  created_at: Date;
  telegram_user_id: string | null;   // bigint comes back from pg as a string
  telegram_chat_id: string | null;
  phone_confirmed_at: Date | null;
  payload: Record<string, any>;
}

// The pepper makes a leaked otp_challenges table useless for brute-forcing 6-digit codes. Required in production.
function pepper(): string {
  const p = process.env.OTP_PEPPER?.trim();
  if (p) return p;
  if (getAppEnv() === "production") throw new HttpError(503, "Verification is temporarily unavailable. Try again later.", "OTP_UNAVAILABLE");
  return "dev-only-otp-pepper";
}

export const newOtp = (): string => String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");

// SHA-256 over challenge id + server secret + code, as lower-case hex (matches the 64-hex CHECK on otp_hash).
export const hashOtp = (challengeId: string, otp: string): string =>
  crypto.createHash("sha256").update(`${challengeId}:${pepper()}:${otp}`).digest("hex");

export function otpMatches(challengeId: string, otp: string, storedHash: string): boolean {
  const a = Buffer.from(hashOtp(challengeId, otp), "hex");
  const b = Buffer.from(storedHash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export interface NewChallenge {
  purpose: Purpose;
  channel: Channel;
  phone?: string | null;
  email?: string | null;
  userId?: string | null;
  otp?: string | null;                 // null = no code yet (Telegram sign-up waits for the contact check)
  ttlMs: number;
  payload?: Record<string, unknown>;
}

export async function createChallenge(db: Queryable, n: NewChallenge): Promise<string> {
  const id = crypto.randomUUID();
  // Without a code yet, store a random hash nobody knows the preimage of, so nothing can ever match it.
  const hash = n.otp ? hashOtp(id, n.otp) : crypto.randomBytes(32).toString("hex");
  await db.query(
    `insert into otp_challenges (id, purpose, channel, target_phone_e164, target_email, user_id, otp_hash, expires_at, max_attempts, payload)
     values ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(secs => $8::double precision), $9, $10::jsonb)`,
    [id, n.purpose, n.channel, n.phone ?? null, n.email ?? null, n.userId ?? null, hash, n.ttlMs / 1000, MAX_ATTEMPTS, JSON.stringify(n.payload ?? {})],
  );
  return id;
}

// Only the newest code for a target is usable: older open ones are closed.
export async function supersedeOpen(db: Queryable, purpose: Purpose, phone: string | null, email: string | null): Promise<void> {
  await db.query(
    `update otp_challenges set consumed_at = now()
      where consumed_at is null and purpose = $1
        and ((target_phone_e164 is not null and target_phone_e164 = $2::text) or (target_email is not null and target_email = $3::text))`,
    [purpose, phone, email],
  );
}

export async function recentChallengeCount(db: Queryable, purpose: Purpose, phone: string | null, email: string | null): Promise<number> {
  const r = await db.query(
    `select count(*)::int as n from otp_challenges
      where purpose = $1 and created_at > now() - interval '1 hour'
        and ((target_phone_e164 is not null and target_phone_e164 = $2::text) or (target_email is not null and target_email = $3::text))`,
    [purpose, phone, email],
  );
  return r.rows[0].n as number;
}

export async function closeChallenge(id: string): Promise<void> {
  await pool.query("update otp_challenges set consumed_at = now() where id = $1 and consumed_at is null", [id]);
}

// Gives the code back when the account could not be created for a reason that is not the person's fault (server error).
export async function reopenChallenge(id: string): Promise<void> {
  await pool.query("update otp_challenges set consumed_at = null where id = $1", [id]).catch(() => {});
}

export type Verified = { ok: true; row: Challenge } | { ok: false };

// Checks expiry, attempt count and the code in one locked transaction. A right code CLAIMS the challenge (consumed_at),
// so it can only ever be used once, even with two requests at the same moment. A wrong code costs one attempt.
// Every failure looks the same to the caller.
export async function verifyOtp(id: string, purpose: Purpose, otp: string): Promise<Verified> {
  return withTx(async (c) => {
    const { rows } = await c.query(
      "select *, (expires_at > now()) as live from otp_challenges where id = $1 and purpose = $2 for update",
      [id, purpose],
    );
    const row = rows[0] as (Challenge & { live: boolean }) | undefined;
    if (!row || row.consumed_at || !row.live || row.attempts_used >= row.max_attempts) return { ok: false } as Verified;
    if (purpose === "register" && row.channel === "telegram" && !row.phone_confirmed_at) return { ok: false } as Verified;
    if (!otpMatches(row.id, otp, row.otp_hash)) {
      await c.query("update otp_challenges set attempts_used = attempts_used + 1 where id = $1", [id]);
      return { ok: false } as Verified;
    }
    await c.query("update otp_challenges set consumed_at = now() where id = $1", [id]);
    return { ok: true, row } as Verified;
  });
}
