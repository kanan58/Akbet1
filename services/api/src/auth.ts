import { Request, Response, NextFunction } from "express";
import { getAuth } from "firebase-admin/auth";
import { pool, withDbRetry, withTx } from "./db.js";
import { gate, normalizeEmail } from "./authGate.js";
import { ensureFirebaseAdmin } from "./firebaseAdmin.js";

ensureFirebaseAdmin();

// Errors that really mean "this token is no good" (401). Anything else (cannot fetch Google's keys, bad server setup) is our side: 503.
const BAD_TOKEN = new Set(["auth/argument-error", "auth/id-token-expired", "auth/id-token-revoked", "auth/invalid-id-token"]);

export type Role = "super_admin" | "sub_admin" | "agent" | "customer";
export interface AuthUser { id: string; uid: string; role: Role; email: string | null; phone: string | null; authTime?: number; }
declare global { namespace Express { interface Request { user?: AuthUser } } }

const COLS = "id, role, email, phone, status";

// Verifies the Firebase email/password login token, then loads the role from Postgres.
//  1. known Firebase account            -> use its row
//  2. verified email that matches a row an admin created (agent, sub-admin) -> link it, keep role and wallet
//  3. otherwise                         -> register a new customer
export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : authHeader?.replace(/^Bearer\s+/i, "").trim();
  if (!token) return res.status(401).json({ error: "Missing token", code: "TOKEN_MISSING" });

  let decoded;
  try {
    decoded = await getAuth().verifyIdToken(token);
  } catch (e: any) {
    const code: string = e?.code ?? "unknown";
    console.warn(JSON.stringify({ severity: "WARNING", message: "verifyIdToken failed", code, detail: String(e?.message ?? e).slice(0, 200) }));
    if (BAD_TOKEN.has(code))
      return res.status(401).json({ error: code === "auth/id-token-expired" ? "Session expired. Please sign in again." : "Invalid token", code: "TOKEN_INVALID" });
    return res.status(503).json({ error: "Sign-in check is temporarily unavailable. Try again in a moment.", code: "AUTH_UNAVAILABLE" });
  }

  const email = decoded.email ? normalizeEmail(decoded.email) : null;
  if (!email) return res.status(401).json({ error: "Please sign in with your email", code: "EMAIL_REQUIRED" });
  const verified = decoded.email_verified === true;
  const requireCustomerVerify = process.env.REQUIRE_EMAIL_VERIFICATION !== "false";

  const byUid = () => withDbRetry(() => pool.query(`select ${COLS} from users where firebase_uid = $1`, [decoded.uid]));
  let row = (await byUid()).rows[0];

  if (!row && verified) {
    // Only a VERIFIED email may claim an account that an admin prepared (or re-link a changed login).
    row = await withTx(async (c) => {
      const linked = (await c.query(
        `update users set firebase_uid = $1
         where lower(email) = $2 and (firebase_uid is null or firebase_uid <> $1) returning ${COLS}`,
        [decoded.uid, email])).rows[0];
      if (linked) {
        await c.query(
          "insert into audit_log(actor, action, details) values ($1,'email_login_linked',$2)",
          [linked.id, JSON.stringify({ role: linked.role })]);
      }
      return linked;
    });
  }

  if (!row) {
    const block = gate("customer", verified, requireCustomerVerify);
    if (block) return res.status(block.status).json({ error: block.error, code: block.code });
    row = (await withDbRetry(() => pool.query(
      `insert into users(firebase_uid, email, role) values ($1, $2, 'customer')
       on conflict do nothing returning ${COLS}`, [decoded.uid, email]))).rows[0];
    if (!row) row = (await byUid()).rows[0];   // another request created it a moment ago
    if (!row) return res.status(409).json({ error: "This email already has an account. Verify your email to use it.", code: "EMAIL_NOT_VERIFIED" });
  }

  await withDbRetry(() => pool.query("insert into wallets(user_id) values ($1) on conflict do nothing", [row.id]));

  const block = gate(row.role, verified, requireCustomerVerify);
  if (block) return res.status(block.status).json({ error: block.error, code: block.code });
  if (row.status !== "active") return res.status(403).json({ error: "Account " + row.status });

  req.user = { id: row.id, uid: decoded.uid, role: row.role, email: row.email, phone: row.phone, authTime: decoded.auth_time };
  next();
}

export const requireRole = (...roles: Role[]) =>
  (req: Request, res: Response, next: NextFunction) =>
    req.user && roles.includes(req.user.role)
      ? next()
      : res.status(403).json({ error: "Not allowed" });
