// Checks email-verification rules, runtime SIMULATION_MODE isolation, startup env diagnostics, and CORS rules. Run: npm run test:auth
import { gate, normalizeEmail } from "../src/authGate.ts";
import { assertSafeRuntimeMode } from "../src/mode.ts";
import { inspectStartupEnv } from "../src/env.ts";
import { parseOrigins } from "../src/cors.ts";
import { explainSetWebhookFailure, redactToken, webhookSecretValid } from "../src/auth/telegram.ts";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log((cond ? "PASS " : "FAIL ") + name); if (!cond) fails++; };

ok("email is trimmed and lower-cased", normalizeEmail("  Abebe@Example.COM ") === "abebe@example.com");
for (const role of ["customer", "agent", "sub_admin", "super_admin"])
  ok(`verified ${role} is allowed`, gate(role, true, true) === null && gate(role, true, false) === null);
ok("unverified customer is blocked by default", gate("customer", false, true)?.code === "EMAIL_NOT_VERIFIED");
ok("unverified customer allowed only when verification is switched off", gate("customer", false, false) === null);
for (const role of ["agent", "sub_admin", "super_admin"]) {
  ok(`unverified ${role} is ALWAYS blocked (verification on)`, gate(role, false, true)?.status === 403);
  ok(`unverified ${role} is ALWAYS blocked (verification off)`, gate(role, false, false)?.status === 403);
}

// SIMULATION_MODE isolation checks
let blockedSimInProd = false;
try { assertSafeRuntimeMode({ APP_ENV: "production", SIMULATION_MODE: "true" }); } catch { blockedSimInProd = true; }
ok("SIMULATION_MODE=true refused in APP_ENV=production", blockedSimInProd);

let blockedRateBypassInProd = false;
try { assertSafeRuntimeMode({ NODE_ENV: "production", DISABLE_RATE_LIMITS: "true" }); } catch { blockedRateBypassInProd = true; }
ok("DISABLE_RATE_LIMITS=true refused in production", blockedRateBypassInProd);

let blockedUnverifiedInProd = false;
try { assertSafeRuntimeMode({ APP_ENV: "production", REQUIRE_EMAIL_VERIFICATION: "false" }); } catch { blockedUnverifiedInProd = true; }
ok("REQUIRE_EMAIL_VERIFICATION=false refused in production", blockedUnverifiedInProd);

const stagingSim = assertSafeRuntimeMode({ APP_ENV: "staging", NODE_ENV: "production", SIMULATION_MODE: "true" });
ok("SIMULATION_MODE=true allowed in APP_ENV=staging", stagingSim.appEnv === "staging" && stagingSim.simulationMode === true);

const prodMode = assertSafeRuntimeMode({ APP_ENV: "production", SIMULATION_MODE: "false" });
ok("production mode runs with simulationMode=false", prodMode.appEnv === "production" && prodMode.simulationMode === false);

// Startup env diagnostics
const badEnv = inspectStartupEnv({ DIRECT_URL: "postgresql://u:p@ep-cool-pooler.us-east-2.aws.neon.tech/neondb" }, "production");
ok("missing DATABASE_URL reported as error", badEnv.errors.some((e) => e.includes("DATABASE_URL")));
ok("DIRECT_URL with -pooler reported as error", badEnv.errors.some((e) => e.includes("DIRECT_URL")));

const prodNoCors = inspectStartupEnv({ DATABASE_URL: "postgresql://u:p@ep-x-pooler.eu-central-1.aws.neon.tech/db", GOOGLE_CLOUD_PROJECT: "akbet-7927c" }, "production");
ok("production without ALLOWED_ORIGINS is an error", prodNoCors.errors.some((e) => e.includes("ALLOWED_ORIGINS")));
const prodLocalOnly = inspectStartupEnv({ DATABASE_URL: "postgresql://u:p@ep-x-pooler.eu-central-1.aws.neon.tech/db", GOOGLE_CLOUD_PROJECT: "akbet-7927c", ALLOWED_ORIGINS: "http://localhost:3000" }, "production");
ok("production with only localhost origins is an error", prodLocalOnly.errors.some((e) => e.includes("localhost")));
const prodNoProject = inspectStartupEnv({ DATABASE_URL: "postgresql://u:p@ep-x-pooler.eu-central-1.aws.neon.tech/db", ALLOWED_ORIGINS: "https://akbet.pages.dev" }, "production");
ok("production without GOOGLE_CLOUD_PROJECT is an error", prodNoProject.errors.some((e) => e.includes("GOOGLE_CLOUD_PROJECT")));
const prodGood = inspectStartupEnv({ DATABASE_URL: "postgresql://u:p@ep-x-pooler.eu-central-1.aws.neon.tech/db", DIRECT_URL: "postgresql://u:p@ep-x.eu-central-1.aws.neon.tech/db", GOOGLE_CLOUD_PROJECT: "akbet-7927c", ALLOWED_ORIGINS: "https://akbet.pages.dev" }, "production");
ok("good production env has no errors", prodGood.errors.length === 0);

// CORS checks
const cors = parseOrigins("https://akbet.pages.dev,https://*.akbet.pages.dev");
ok("CORS matches exact origin", cors.test("https://akbet.pages.dev"));
ok("CORS matches single-label wildcard origin", cors.test("https://abc123.akbet.pages.dev"));
ok("CORS blocks foreign origin", !cors.test("https://evil.example.com"));
const workersCors = parseOrigins("https://akbet1.kedirkufa4.workers.dev");
ok("CORS matches workers.dev origin", workersCors.test("https://akbet1.kedirkufa4.workers.dev"));

// Telegram setWebhook diagnostics: actionable, and never leak a token
const fakeToken = "123456789:AAH" + "x".repeat(32);
ok("setWebhook 401 explains the bot token", /TELEGRAM_BOT_TOKEN/.test(explainSetWebhookFailure(401, "Unauthorized")) && /401/.test(explainSetWebhookFailure(401, "Unauthorized")));
ok("setWebhook 401 says the server keeps running", /keeps running/.test(explainSetWebhookFailure(401, "Unauthorized")));
ok("setWebhook 400 names the secret_token rule", /secret_token/.test(explainSetWebhookFailure(400, "Bad Request")));
ok("setWebhook failure text never echoes a bot token", !explainSetWebhookFailure(500, `bot${fakeToken} exploded`).includes(fakeToken));
ok("redactToken hides token-shaped text", !redactToken(`url /bot${fakeToken}/setWebhook`).includes(fakeToken));
ok("webhook secret accepts hex", webhookSecretValid("a1b2c3_d4-e5"));
ok("webhook secret rejects spaces and symbols", !webhookSecretValid("has space") && !webhookSecretValid("pa$$") && !webhookSecretValid(""));

process.exit(fails ? 1 : 0);
