import "./loadEnv.js";
import express, { NextFunction, Request, Response } from "express";
import helmetModule, { type HelmetOptions } from "helmet";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { getAppCheck } from "firebase-admin/app-check";
import { pool, HttpError, isDbUnavailable, withDbRetry, withTx } from "./db.js";
import { parseOrigins } from "./cors.js";
import { ensureFirebaseAdmin } from "./firebaseAdmin.js";
import { authenticate, requireRole, subAdminReadOnly, errorHandler } from "./auth/rbac.js";
import { authPublicRouter } from "./auth/authPublic.js";
import { telegramWebhookRouter, ensureTelegramWebhook } from "./auth/telegramWebhook.js";
import { issueCoins } from "./ledger.js";
import { payRouter, payWebhookRouter, agentRouter, opsRouter } from "./pay/routes.js";
import { adminRouter } from "./routes/admin.js";
import { agentRouter as newAgentRouter } from "./routes/agent.js";
import { agentCycleRouter, adminCycleRouter } from "./agentCycle/routes.js";
import { monitorRouter } from "./routes/monitor.js";
import { walletRouter } from "./routes/wallet.js";
import { supportCustomerRouter, supportStaffRouter } from "./support/routes.js";
import { bigWinnersRouter } from "./games/bigWinners.js";
import { profileRouter } from "./routes/profile.js";
import { vipMeRouter, vipAdminRouter } from "./vip/routes.js";
import { expireStaleRounds } from "./games/play.js";
import { adminExtraRouter, opsExtraRouter, historyRouter, createStaffAccount } from "./admin/routes.js";
import { normalizeEmail } from "./authGate.js";
import { sportsRouter, opsSportsRouter, jobsRouter } from "./sports/routes.js";
import { gamesRouter, adminGamesRouter } from "./games/routes.js";
import { rgRouter } from "./rg/rg.js";
import { logAdminAudit } from "./audit.js";
import { assertSafeRuntimeMode } from "./mode.js";
import { logStartupEnv } from "./env.js";

let runtimeMode: { appEnv: "production" | "staging" | "development"; simulationMode: boolean };
try {
  runtimeMode = assertSafeRuntimeMode();
} catch (e: any) {
  console.error(JSON.stringify({ severity: "ERROR", message: e?.message ?? String(e) }));
  process.exit(1);
}

const startup = logStartupEnv(runtimeMode.appEnv, runtimeMode.simulationMode);
if (runtimeMode.appEnv === "production" && startup.errors.length) {
  console.error(JSON.stringify({ severity: "ERROR", message: "Refusing to start in production: fix the errors above", errors: startup.errors }));
  process.exit(1);
}
ensureFirebaseAdmin();

type HelmetMiddlewareFactory = (options?: Readonly<HelmetOptions>) => express.RequestHandler;
const helmet: HelmetMiddlewareFactory =
  typeof helmetModule === "function"
    ? (helmetModule as unknown as HelmetMiddlewareFactory)
    : (helmetModule as unknown as { default: HelmetMiddlewareFactory }).default;

const app = express();
// Number of reverse proxies in front of the API. Render alone = 1. If the API's DNS record is proxied by Cloudflare
// (orange cloud) there are 2 (Cloudflare + Render): set TRUST_PROXY_HOPS=2, otherwise every visitor shares one rate-limit bucket.
app.set("trust proxy", Math.max(0, Number(process.env.TRUST_PROXY_HOPS ?? 1) || 0));
app.disable("x-powered-by");
// "cross-origin": helmet's default (same-origin) makes browsers reject even the harmless no-cors /health wake-up ping.
// Data is still protected by CORS + bearer tokens.
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use((_req, res, next) => {
  res.setHeader("X-AKbet-Mode", runtimeMode.simulationMode ? "simulation" : runtimeMode.appEnv);
  next();
});

// ---- CORS: only your own website(s). The API uses "Authorization: Bearer" tokens, not cookies, so no credentials mode is needed. ----
// ALLOWED_ORIGINS="https://akbet.example.com,https://akbet.pages.dev"  (exact origins; see src/cors.ts for the rules)
const origins = parseOrigins(process.env.ALLOWED_ORIGINS?.trim() || "http://localhost:3000");
origins.warnings.forEach((w) => console.warn(JSON.stringify({ severity: "WARNING", message: "ALLOWED_ORIGINS: " + w })));
console.log(JSON.stringify({ severity: "INFO", message: "CORS allows", exact: origins.exact, patterns: origins.patterns }));
const rejectedSeen = new Set<string>();
app.use(cors({
  origin: (o, cb) => {
    if (!o) return cb(null, true);                      // curl, server-to-server, same-origin: no Origin header
    const ok = origins.test(o);
    if (!ok && !rejectedSeen.has(o) && rejectedSeen.size < 100) {   // say why the browser will report "Cannot reach the server"
      rejectedSeen.add(o);
      console.warn(JSON.stringify({ severity: "WARNING", message: "CORS blocked origin (add it to ALLOWED_ORIGINS)", origin: o }));
    }
    cb(null, ok);
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Firebase-AppCheck", "Idempotency-Key"],
  maxAge: 86400,                                         // browsers cache the preflight for a day
  optionsSuccessStatus: 204,
}));

app.use(express.json({
  limit: "100kb",
  verify: (req, _res, buf) => {
    (req as any).rawBody = buf;
  },
}));

// ---- one JSON log line per request (Cloud Logging understands this) ----
app.use((req, res, next) => {
  const t = Date.now();
  res.on("finish", () => {
    if (req.path === "/health" || req.path === "/ready") return;
    console.log(JSON.stringify({ severity: res.statusCode >= 500 ? "ERROR" : "INFO", method: req.method, path: req.path,
      status: res.statusCode, ms: Date.now() - t, user: req.user?.id }));
  });
  next();
});

// Telegram bot webhook: protected by TELEGRAM_WEBHOOK_SECRET. Before the per-IP limiter (all updates come from Telegram's
// few IPs), before App Check and before authenticate (Telegram sends neither).
app.use("/telegram", telegramWebhookRouter);
app.use("/api/telegram", telegramWebhookRouter);   // same handler, same secret_token check, for /api/telegram/webhook

const STAGING_NO_LIMITS = process.env.DISABLE_RATE_LIMITS === "true";   // load tests on a STAGING copy only. never in production
app.use(rateLimit({ windowMs: 60_000, limit: 200, skip: () => STAGING_NO_LIMITS }));   // per IP

// Health check never touches the database so Render / load balancers always get fast liveness responses.
app.get("/health", (_req, res) => res.json({ ok: true, mode: runtimeMode.simulationMode ? "simulation" : runtimeMode.appEnv }));
app.get("/ready", async (_req, res) => {
  try { await pool.query("select 1"); res.json({ ok: true }); } catch { res.status(503).json({ ok: false }); }
});

app.use("/jobs", jobsRouter);   // protected by JOB_SECRET, not by login
app.use("/pay/webhooks", payWebhookRouter);   // protected by HMAC signature / webhook secret

// ---- App Check: only your real app may call the API (turn on with APPCHECK_ENFORCE=true) ----
app.use(async (req, res, next) => {
  if (process.env.APPCHECK_ENFORCE !== "true" || req.method === "OPTIONS") return next();
  const t = req.header("X-Firebase-AppCheck");
  if (!t) return res.status(401).json({ error: "App check required", code: "APP_CHECK_REQUIRED" });
  try { await getAppCheck().verifyToken(t); next(); } catch { res.status(401).json({ error: "App check failed", code: "APP_CHECK_FAILED" }); }
});

// Public sign-up / password reset (OTP). No login yet, so BEFORE authenticate; it has its own per-IP limits.
app.use("/auth", authPublicRouter);

app.use(authenticate, subAdminReadOnly);

// ---- optional: staff screens only from known networks. ADMIN_IPS="1.2.3.4,5.6.7.8" ----
const adminIps = (process.env.ADMIN_IPS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const staffNetwork = (req: Request, res: Response, next: NextFunction) =>
  adminIps.length === 0 || adminIps.includes(req.ip ?? "") ? next() : res.status(403).json({ error: "Not allowed from this network" });

// ---- per-user limits (after login) ----
const perUser = (limit: number) => rateLimit({
  windowMs: 60_000, limit, validate: false, skip: () => STAGING_NO_LIMITS,
  keyGenerator: (req: Request) => req.user?.id ?? "anon",
  message: { error: "Too many requests. Slow down." },
});

app.get("/me", (req, res) => res.json({ ...req.user, simulationMode: runtimeMode.simulationMode }));
app.use("/me", perUser(30), profileRouter);   // GET/PATCH /me/profile, POST /me/change-password (all roles)
app.use("/me", perUser(30), vipMeRouter);     // GET /me/vip-levels (customers): 30-level VIP view, same object as `vip` in GET /me/profile

app.use("/wallet", walletRouter);

// Super admin creates an agent account. The agent then registers with this email and verifies it.
const createAgentHandler = async (req: Request, res: Response) => {
  const body = z.object({
    email: z.string().trim().email().max(120).transform(normalizeEmail),
    phone: z.string().regex(/^\+251\d{9}$/).optional(),
    fullName: z.string().min(2).max(80),
  }).parse(req.body);
  res.status(201).json({ agentId: await createStaffAccount(req.user!.id, { ...body, role: "agent" }, req.user!.role) });
};
app.post("/admin/agents", staffNetwork, requireRole("super_admin"), createAgentHandler);
app.post("/super-admin/agents", staffNetwork, requireRole("super_admin"), createAgentHandler);

// Super admin issues coins to an agent.
const issueCoinsHandler = async (req: Request, res: Response) => {
  const body = z.object({
    agentId: z.string().uuid(),
    amount: z.number().positive().multipleOf(0.01),
    idempotencyKey: z.string().min(8).max(64),
    note: z.string().max(200).optional(),
  }).parse(req.body);
  res.json(await issueCoins({ actorId: req.user!.id, actorRole: req.user!.role, ...body }));
};
app.post("/admin/issue-coins", staffNetwork, requireRole("super_admin"), issueCoinsHandler);
app.post("/super-admin/issue-coins", staffNetwork, requireRole("super_admin"), issueCoinsHandler);

// Super admin / sub-admin: freeze an account.
app.post("/admin/freeze", staffNetwork, requireRole("super_admin", "sub_admin"), async (req, res) => {
  const { userId, reason } = z.object({
    userId: z.string().uuid(), reason: z.string().min(3).max(200),
  }).parse(req.body);
  await withTx(async (c) => {
    const prev = await c.query("select status, role from users where id = $1 and role in ('agent','customer') for update", [userId]);
    if (!prev.rowCount) throw new HttpError(404, "User not found");
    await c.query("update users set status = 'frozen' where id = $1", [userId]);
    await c.query("insert into audit_log(actor, action, details) values ($1,'freeze',$2)",
      [req.user!.id, JSON.stringify({ userId, reason })]);
    await logAdminAudit(c, {
      actorId: req.user!.id,
      actorRole: req.user!.role,
      action: "freeze_user",
      targetId: userId,
      beforeState: { status: prev.rows[0].status, role: prev.rows[0].role },
      afterState: { status: "frozen", reason },
    });
  });
  res.json({ ok: true });
});

app.use("/pay", perUser(60), payRouter);
// Support chat (deposit / withdrawal help). Tickets and messages only: nothing here can change a balance.
app.use("/support/my", perUser(60), requireRole("customer"), supportCustomerRouter);
app.use("/support/staff", staffNetwork, perUser(120), requireRole("agent", "sub_admin", "super_admin"), supportStaffRouter);
// /chat/* is the same support chat, scoped by role: customers get their own tickets, staff get the role-scoped inbox (+ PATCH /chat/threads/:id/assign).
app.use("/chat", perUser(120), (req: Request, res: Response, next: NextFunction) => {
  if (req.user?.role === "customer") return supportCustomerRouter(req, res, next);
  return staffNetwork(req, res, (err?: unknown) => (err ? next(err) : requireRole("agent", "sub_admin", "super_admin")(req, res, (e2?: unknown) => (e2 ? next(e2) : supportStaffRouter(req, res, next)))));
});
// The old /customer/deposits and /customer/withdrawals routes are removed on purpose: they skipped the turnover rule,
// withdrawal limits, PIN, wallet lock and payout checks. All money movement goes through /pay (the audited path).
app.use("/agent", perUser(120), requireRole("agent"), newAgentRouter, agentRouter);
app.use("/agent/cycle", perUser(120), requireRole("agent"), agentCycleRouter);
app.use("/monitor", staffNetwork, monitorRouter);
app.use("/ops", staffNetwork, requireRole("super_admin", "sub_admin"), opsRouter);
app.use("/ops", staffNetwork, requireRole("super_admin", "sub_admin"), opsExtraRouter);
app.use("/ops/sports", staffNetwork, requireRole("super_admin", "sub_admin"), opsSportsRouter);
app.use("/sub-admin", staffNetwork, requireRole("super_admin", "sub_admin"), opsRouter);
app.use("/sub-admin", staffNetwork, requireRole("super_admin", "sub_admin"), opsExtraRouter);
app.use("/sub-admin/sports", staffNetwork, requireRole("super_admin", "sub_admin"), opsSportsRouter);
// 50,000-coin agent cycles: Super Admin (list, detail, settle) and sub-admin (read-only; the settle route checks the role again)
app.use("/admin/agent-cycles", staffNetwork, requireRole("super_admin"), adminCycleRouter);
app.use("/super-admin/agent-cycles", staffNetwork, requireRole("super_admin"), adminCycleRouter);
app.use("/sub-admin/agent-cycles", staffNetwork, requireRole("super_admin", "sub_admin"), adminCycleRouter);
app.use("/admin/vip", staffNetwork, requireRole("super_admin"), vipAdminRouter);          // VIP stats, one player's VIP state, promo on/off
app.use("/super-admin/vip", staffNetwork, requireRole("super_admin"), vipAdminRouter);
app.use("/admin", staffNetwork, requireRole("super_admin"), adminRouter, adminExtraRouter);
app.use("/admin/games", staffNetwork, requireRole("super_admin"), adminGamesRouter);
app.use("/super-admin", staffNetwork, requireRole("super_admin"), adminExtraRouter);
app.use("/super-admin/games", staffNetwork, requireRole("super_admin"), adminGamesRouter);
app.use("/history", perUser(60), requireRole("customer"), historyRouter);
app.use("/big-winners", perUser(60), requireRole("customer"), bigWinnersRouter);   // read-only aggregate for the lobby badge
app.use("/rg", perUser(30), requireRole("customer"), rgRouter);
app.use("/sports", perUser(120), requireRole("customer"), sportsRouter);
app.use("/games", perUser(240), requireRole("customer"), gamesRouter);

app.use((_req, res) => res.status(404).json({ error: "Not found" }));

app.use(errorHandler);

const port = Number(process.env.PORT) || 8080;
const server = app.listen(port, "0.0.0.0", () => {
  console.log(JSON.stringify({ severity: "INFO", message: `AKbet API listening on 0.0.0.0:${port}` }));
  ensureTelegramWebhook().catch(() => undefined);   // registers the Telegram webhook with this server's public address on every start
});

// Close rounds a player abandoned (Mines/Crash). Set ROUND_EXPIRY_HOURS=0 to switch this off.
const ROUND_EXPIRY_HOURS = Number(process.env.ROUND_EXPIRY_HOURS ?? 24);
if (ROUND_EXPIRY_HOURS > 0) {
  const sweep = () => expireStaleRounds(ROUND_EXPIRY_HOURS)
    .then((r) => { if (r.closed) console.log(JSON.stringify({ severity: "INFO", message: "Closed abandoned game rounds", ...r })); })
    .catch((e) => console.warn(JSON.stringify({ severity: "WARNING", message: "Abandoned-round sweep failed", detail: String(e?.message ?? e).slice(0, 200) })));
  setTimeout(sweep, 60_000).unref();
  setInterval(sweep, 30 * 60_000).unref();
}

// Keep-alive longer than Render's reverse proxy timeout to prevent intermittent 502s.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

let shuttingDown = false;
function shutdown(signal: string, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ severity: "INFO", message: `Shutting down (${signal})` }));
  const forceTimer = setTimeout(() => {
    console.error(JSON.stringify({ severity: "ERROR", message: "Forced exit after shutdown timeout" }));
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  server.close(() => {
    pool.end()
      .catch((e) => console.error(JSON.stringify({ severity: "ERROR", message: "Error closing pg pool", detail: String(e) })))
      .finally(() => {
        clearTimeout(forceTimer);
        process.exit(exitCode);
      });
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

process.on("unhandledRejection", (reason) => {
  if (isDbUnavailable(reason)) {
    console.warn(JSON.stringify({
      severity: "WARNING",
      message: "Transient database error in unhandledRejection",
      detail: String((reason as any)?.message ?? reason),
    }));
    return;
  }
  console.error(JSON.stringify({ severity: "ERROR", message: "Unhandled rejection", detail: String((reason as any)?.stack ?? reason) }));
});

process.on("uncaughtException", (err) => {
  if (isDbUnavailable(err)) {
    console.warn(JSON.stringify({
      severity: "WARNING",
      message: "Transient database drop in uncaughtException (kept alive)",
      detail: String(err?.message ?? err),
    }));
    return;
  }
  console.error(JSON.stringify({ severity: "ERROR", message: "Uncaught exception", detail: String(err?.stack ?? err) }));
  shutdown("uncaughtException", 1);
});
