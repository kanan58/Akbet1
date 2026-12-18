// Applies db/migrations/*.sql in order, once each using a direct (non-pooled) connection.
//   DIRECT_URL=... npm run migrate
// If you already ran some files by hand, mark them as done without running them:
//   DIRECT_URL=... npm run migrate -- --baseline=004_sports.sql
import pg from "pg";
import fs from "node:fs";
import path from "node:path";

for (const envPath of [
  path.resolve(import.meta.dirname, "../.env.local"),
  path.resolve(import.meta.dirname, "../.env"),
  path.resolve(import.meta.dirname, "../../../.env.local"),
  path.resolve(import.meta.dirname, "../../../.env"),
]) {
  if (!fs.existsSync(envPath)) continue;
  for (const raw of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || process.env[key] !== undefined) continue;
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    process.env[key] = val;
  }
}

// DIRECT_URL is preferred. If it is missing (a very common Render setup mistake: the API then starts on an old database schema and
// routes like GET /me answer HTTP 500), derive the direct Neon host from DATABASE_URL by dropping "-pooler" from the host name.
function deriveDirectUrl() {
  const db = process.env.DATABASE_URL?.trim();
  if (!db) return "";
  try {
    const u = new URL(db);
    if (u.hostname.toLowerCase().includes("-pooler")) u.hostname = u.hostname.replace(/-pooler/i, "");
    return u.toString();
  } catch {
    return "";
  }
}
let directUrl = process.env.DIRECT_URL?.trim();
if (!directUrl) {
  directUrl = deriveDirectUrl();
  if (directUrl) console.warn("WARNING: DIRECT_URL is not set; using the direct host derived from DATABASE_URL for migrations. Set DIRECT_URL in Render to silence this.");
}
if (!directUrl) {
  console.error("ERROR: DIRECT_URL (or DATABASE_URL) environment variable is required for migrations (use Neon's direct non-pooler connection string).");
  process.exit(1);
}

let host = "";
try {
  host = new URL(directUrl).hostname.toLowerCase();
} catch {
  console.error("ERROR: DIRECT_URL is not a valid PostgreSQL connection URL.");
  process.exit(1);
}

if (host.includes("-pooler")) {
  console.error(`ERROR: DIRECT_URL must not use a PgBouncer -pooler endpoint (${host}). Use the direct Neon hostname.`);
  process.exit(1);
}

const hasSslMode = /[?&]sslmode=/i.test(directUrl);
const isLocalHost = host === "localhost" || host === "127.0.0.1" || host === "::1";
const ssl = !hasSslMode && !isLocalHost ? { rejectUnauthorized: false } : undefined;

const TRANSIENT_CODES = new Set([
  "ECONNREFUSED", "ECONNRESET", "EPIPE", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN",
  "57P01", "57P02", "57P03", "08000", "08001", "08003", "08004", "08006", "08P01",
]);

function isTransient(e) {
  if (!e) return false;
  if (TRANSIENT_CODES.has(e.code ?? "")) return true;
  return /timeout exceeded|Connection terminated|connection timeout|socket hang up|ECONNRESET/i.test(e.message ?? "");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connectWithRetry() {
  const delays = [1000, 2000, 4000, 8000];
  for (let attempt = 0; ; attempt++) {
    const client = new pg.Client({
      connectionString: directUrl,
      ...(ssl ? { ssl } : {}),
      connectionTimeoutMillis: 15_000,
    });
    client.on("error", (err) => {
      console.error("Migration client error:", err.message);
    });
    try {
      await client.connect();
      return client;
    } catch (e) {
      try { await client.end(); } catch {}
      if (isTransient(e) && attempt < delays.length) {
        console.warn(`Database waking up (attempt ${attempt + 1}/${delays.length}), retrying in ${delays[attempt]}ms...`);
        await sleep(delays[attempt]);
        continue;
      }
      throw e;
    }
  }
}

const MIGRATION_LOCK_ID = 8421001;
const dir = path.resolve(import.meta.dirname, "../../../db/migrations");
const baseline = process.argv.find((a) => a.startsWith("--baseline="))?.split("=")[1];

let c;
try {
  c = await connectWithRetry();
} catch (e) {
  console.error(`ERROR: could not connect to ${host} for migrations: ${e.code ?? ""} ${e.message}`);   // host only, never the password
  process.exit(1);
}
console.log(`migrating via direct host ${host}`);
let lockHeld = false;

try {
  await c.query("select pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
  lockHeld = true;

  await c.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");

  for (const f of fs.readdirSync(dir).filter((file) => file.endsWith(".sql")).sort()) {
    if ((await c.query("select 1 from schema_migrations where name = $1", [f])).rowCount) continue;
    if (baseline && f <= baseline) {
      await c.query("insert into schema_migrations(name) values ($1)", [f]);
      console.log("marked as done:", f);
      continue;
    }
    await c.query("begin");
    try {
      await c.query(fs.readFileSync(path.join(dir, f), "utf8"));
      await c.query("insert into schema_migrations(name) values ($1)", [f]);
      await c.query("commit");
      console.log("applied:", f);
    } catch (e) {
      await c.query("rollback");
      console.error("FAILED:", f, e.message);
      process.exitCode = 1;
      break;
    }
  }

  if (!process.exitCode) {
    console.log("database is up to date");
  }
} finally {
  if (lockHeld) {
    try { await c.query("select pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]); } catch {}
  }
  try { await c.end(); } catch {}
}
