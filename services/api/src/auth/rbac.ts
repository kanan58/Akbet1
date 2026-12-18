import type { Request, Response, NextFunction } from 'express';
import { getAuth } from 'firebase-admin/auth';
import { z } from 'zod';
import { pool, HttpError } from '../lib/db.js';
import { isDbUnavailable, withDbRetry } from '../db.js';
import { ensureFirebaseAdmin, hasFirebaseCredentials } from '../firebaseAdmin.js';
import { gate } from '../authGate.js';
import { isPhoneLoginEmail } from './identity.js';
import { isPromptCodeExempt } from './promptCode.js';

ensureFirebaseAdmin();

export type Role = 'customer' | 'agent' | 'sub_admin' | 'super_admin';
export interface AuthUser {
  id: string;
  email: string | null;     // null for phone-only accounts (their Firebase login email is a private placeholder)
  role: Role;
  uid: string;
  phone?: string | null;
  authTime?: number;
  emailVerified?: boolean;   // optional: the older auth.ts builds AuthUser objects without it
}
declare global { namespace Express { interface Request { user?: AuthUser } } }

const BAD_TOKEN = new Set(['auth/argument-error', 'auth/id-token-expired', 'auth/id-token-revoked', 'auth/invalid-id-token']);
const SUPER_ADMIN_EMAIL = (process.env.SUPER_ADMIN_EMAIL || 'keolkanan@gmail.com').toLowerCase();
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Verifies the Firebase ID token, loads/creates the user, and takes the role from Postgres (never from the client or stale claims). */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
    if (!m) throw new HttpError(401, 'Missing bearer token', 'TOKEN_MISSING');

    let decoded;
    try {
      decoded = await getAuth().verifyIdToken(m[1].trim(), hasFirebaseCredentials());
    } catch (e: any) {
      const code = String(e?.code ?? 'unknown');
      console.warn(JSON.stringify({
        severity: 'WARNING',
        message: 'verifyIdToken failed',
        code,
        path: req.path,
        detail: String(e?.message ?? e).slice(0, 200),
      }));
      if (code === 'auth/user-disabled') {
        throw new HttpError(403, 'Account disabled', 'ACCOUNT_DISABLED');
      }
      if (BAD_TOKEN.has(code)) {
        throw new HttpError(
          401,
          code === 'auth/id-token-expired' ? 'Session expired. Please sign in again.' : 'Invalid or expired token',
          'TOKEN_INVALID',
        );
      }
      throw new HttpError(503, 'Sign-in check is temporarily unavailable. Try again in a moment.', 'AUTH_UNAVAILABLE');
    }

    const tokenEmail = (decoded.email || '').trim().toLowerCase();
    if (!tokenEmail) throw new HttpError(401, 'Token has no email', 'EMAIL_REQUIRED');

    const verified = decoded.email_verified === true;
    // Phone-only accounts sign in with a private placeholder login email (identity.ts). It is never written to users.email.
    const phoneOnly = isPhoneLoginEmail(tokenEmail);
    const email: string | null = phoneOnly ? null : tokenEmail;

    const isSuperEmail = email === SUPER_ADMIN_EMAIL;
    if (isSuperEmail && !verified) {
      throw new HttpError(403, 'Verify your email address before signing in as Super Admin', 'EMAIL_NOT_VERIFIED');
    }

    let rows: any[];
    if (phoneOnly) {
      // The row was created by /auth/register/verify; never create or rewrite it from a token.
      ({ rows } = await withDbRetry(() => pool.query(
        'SELECT id, email, role, disabled, status, phone FROM users WHERE firebase_uid=$1', [decoded.uid])));
      if (!rows.length) throw new HttpError(403, 'Account not found. Sign up again or contact support.', 'ACCOUNT_NOT_FOUND');
    } else {
      // Link a pre-existing account by email ONLY when Firebase says the email is verified.
      if (verified) {
        await withDbRetry(() => pool.query('UPDATE users SET firebase_uid=$2 WHERE LOWER(email)=$1 AND firebase_uid IS NULL', [email, decoded.uid]));
      }

      // Registration gate: a token alone never creates an account. Only the Super Admin (and exempt emails) may be created here;
      // everyone else signs up through /auth/register with an AK invite code. Existing and admin-prepared rows pass through.
      if (!isSuperEmail && !isPromptCodeExempt(email)) {
        const known = await withDbRetry(() => pool.query(
          'SELECT 1 FROM users WHERE firebase_uid=$1 OR LOWER(email)=$2 LIMIT 1', [decoded.uid, email]));
        if (!known.rowCount) {
          throw new HttpError(403, 'Sign up with an AK invite code first.', 'PROMPT_CODE_REQUIRED');
        }
      }

      ({ rows } = await withDbRetry(() => pool.query(
        `INSERT INTO users (email, firebase_uid, role)
         VALUES ($1, $2, $3)
         ON CONFLICT (firebase_uid) WHERE firebase_uid IS NOT NULL
         DO UPDATE SET email = EXCLUDED.email
         RETURNING id, email, role, disabled, status, phone`,
        [email, decoded.uid, isSuperEmail ? 'super_admin' : 'customer']))
        .catch((e: any) => {
          if (e?.code === '23505') throw new HttpError(403, 'Verify your email address to continue', 'EMAIL_NOT_VERIFIED');
          throw e;
        }));
    }

    const u = rows[0];
    if (u.disabled || (u.status && u.status !== 'active')) {
      throw new HttpError(403, 'Account disabled');
    }

    if (isSuperEmail && u.role !== 'super_admin') {
      await withDbRetry(() => pool.query(`UPDATE users SET role='super_admin' WHERE id=$1`, [u.id]));
      u.role = 'super_admin';
    }
    // Safety net: nobody else may ever hold super_admin.
    if (!isSuperEmail && u.role === 'super_admin') {
      await withDbRetry(() => pool.query(`UPDATE users SET role='customer' WHERE id=$1`, [u.id]));
      u.role = 'customer';
    }

    // Staff (agent, sub_admin, super_admin) ALWAYS need a verified email: blocked here on every route.
    // Customers may sign in without one ("limited mode"), handled just below.
    const block = gate(u.role, verified, false);
    if (block) throw new HttpError(block.status, block.error, block.code);

    // Limited mode: a customer with an unverified email can look around (read-only requests)
    // but cannot change anything: no deposit, withdrawal, bet or setting. This is enforced here,
    // for every route, so a new route can never forget the check.
    // REQUIRE_EMAIL_VERIFICATION=false switches the limit off (staging/testing only).
    if (
      u.role === 'customer' &&
      !verified &&
      process.env.REQUIRE_EMAIL_VERIFICATION !== 'false' &&
      !SAFE_METHODS.has(req.method)
    ) {
      throw new HttpError(403, 'Please verify your email address to deposit, bet or withdraw', 'EMAIL_NOT_VERIFIED');
    }

    // Wallet row always exists (prevents /wallet 500s).
    await withDbRetry(() => pool.query('INSERT INTO wallets(user_id) VALUES ($1) ON CONFLICT DO NOTHING', [u.id]));
    if (u.role === 'agent') {
      await withDbRetry(() => pool.query('INSERT INTO agent_wallets(agent_id) VALUES ($1) ON CONFLICT DO NOTHING', [u.id]));
    }

    req.user = {
      id: u.id,
      email,
      role: u.role,
      uid: decoded.uid,
      phone: u.phone ?? null,
      authTime: decoded.auth_time,
      emailVerified: verified,
    };
    next();
  } catch (e: any) {
    next(e);
  }
}

export const requireRole = (...roles: Role[]) => (req: Request, _res: Response, next: NextFunction) =>
  req.user && roles.includes(req.user.role) ? next() : next(new HttpError(403, 'Forbidden'));

/**
 * The only write actions a sub_admin may perform. Everything else is read-only.
 * Least privilege: sub-admins can stop trouble (freeze, suspend a match, resolve an alert)
 * but cannot move coins, settle or void bets, reassign customers, or UNFREEZE (super admin only).
 */
const SUB_ADMIN_ALLOWED_WRITES: RegExp[] = [
  /^\/admin\/freeze$/,
  /^\/(ops|sub-admin)\/users\/[0-9a-fA-F-]{36}\/freeze$/,
  /^\/(ops|sub-admin)\/alerts\/[^/]+\/resolve$/,
  /^\/(ops|sub-admin)\/sports\/events\/[^/]+\/suspend$/,
  /^\/support\/staff\/threads\/\d+\/(messages|claim|status)$/,   // support tickets: reply, internal note, take, status (chat only, never money)
  /^\/me\/(profile|change-password|prompt-code)$/,   // their own profile, password and invite code (never anyone else's)
];

/** Global guard: sub_admins may read, plus the small allow-list above. Mount right after authenticate. */
export function subAdminReadOnly(req: Request, _res: Response, next: NextFunction) {
  if (req.user?.role === 'sub_admin' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const path = req.path.replace(/\/+$/, '');
    if (!SUB_ADMIN_ALLOWED_WRITES.some((re) => re.test(path))) {
      return next(new HttpError(403, 'Sub-admins have read-only access for this action'));
    }
  }
  next();
}

/** Captures 5xx into api_error_log (no headers/bodies/tokens stored). */
export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
  }
  if (err instanceof z.ZodError) {
    return res.status(400).json({ error: 'Invalid input', issues: err.issues });
  }
  if (err instanceof SyntaxError && (err as any)?.status === 400) {
    return res.status(400).json({ error: 'Invalid JSON' });
  }
  if (isDbUnavailable(err)) {
    return res.status(503).json({ error: 'The database is waking up. Try again in a few seconds.', code: 'DB_UNAVAILABLE' });
  }

  const status = typeof err?.status === 'number' && err.status >= 400 ? err.status : 500;
  if (status >= 500) {
    pool.query('INSERT INTO api_error_log(method,path,status,message) VALUES ($1,$2,$3,$4)',
      [req.method, req.path, status, String(err?.message || err).slice(0, 300)]).catch(() => {});
    console.error(JSON.stringify({ severity: 'ERROR', message: String(err?.stack ?? err) }));
  }
  res.status(status).json({ error: status >= 500 ? 'Server error' : String(err?.message || 'Request failed') });
}
