import fs from "node:fs";
import type { AppEnv } from "./mode.js";

export interface StartupReport {
  errors: string[];
  warnings: string[];
}

export function inspectStartupEnv(
  env: Record<string, string | undefined> = process.env,
  appEnv: AppEnv = "development",
): StartupReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  const dbUrl = env.DATABASE_URL?.trim();
  if (!dbUrl) {
    errors.push("DATABASE_URL is missing");
  } else {
    try {
      const dbHost = new URL(dbUrl).hostname.toLowerCase();
      if (dbHost.includes("neon.tech") && !dbHost.includes("-pooler")) {
        warnings.push("DATABASE_URL points to a non-pooler Neon host; use the -pooler endpoint for API runtime pooling");
      }
    } catch {
      errors.push("DATABASE_URL is not a valid URL");
    }
  }

  const directUrl = env.DIRECT_URL?.trim();
  if (!directUrl) {
    warnings.push("DIRECT_URL is not set (required when running database migrations on Neon)");
  } else {
    try {
      const directHost = new URL(directUrl).hostname.toLowerCase();
      if (directHost.includes("-pooler")) {
        errors.push(`DIRECT_URL must not use a -pooler endpoint (${directHost}); use the direct Neon host for migrations`);
      }
    } catch {
      errors.push("DIRECT_URL is not a valid URL");
    }
  }

  const credPath = env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  const rawSa = env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!credPath && !rawSa) {
    warnings.push("Firebase service account not configured (GOOGLE_APPLICATION_CREDENTIALS / FIREBASE_SERVICE_ACCOUNT_JSON); Storage signed URLs will be unavailable");
  } else if (credPath && !fs.existsSync(credPath)) {
    warnings.push(`GOOGLE_APPLICATION_CREDENTIALS file not found at ${credPath}`);
  }

  if (!env.GOOGLE_CLOUD_PROJECT?.trim() && !env.FIREBASE_PROJECT_ID?.trim()) {
    (appEnv === "production" ? errors : warnings).push("GOOGLE_CLOUD_PROJECT is not set (expected your Firebase project ID, e.g. akbet-7927c)");
  }

  const origins = env.ALLOWED_ORIGINS?.trim();
  if (!origins) {
    // without this every browser request from the deployed site fails CORS and the site shows a connection error
    (appEnv === "production" ? errors : warnings).push(`ALLOWED_ORIGINS is not set in ${appEnv}; only http://localhost:3000 is allowed by default`);
  } else if (appEnv === "production") {
    const list = origins.split(/[,\s]+/).filter(Boolean);
    if (list.length > 0 && list.every((o) => /localhost|127\.0\.0\.1/i.test(o))) {
      errors.push("ALLOWED_ORIGINS only lists localhost in production; add your Cloudflare site origin (https://...)");
    } else if (list.some((o) => /localhost|127\.0\.0\.1/i.test(o))) {
      warnings.push("ALLOWED_ORIGINS contains localhost in production; remove it unless you really need it");
    }
    if (list.some((o) => /^https?:\/\/\*\./i.test(o))) {
      warnings.push("ALLOWED_ORIGINS has a wildcard host (https://*.something); in production list exact origins only");
    }
  }

  if (!env.JOB_SECRET?.trim()) {
    warnings.push("JOB_SECRET is not set; /jobs/* endpoints will reject requests with 401");
  }

  if (!env.ODDS_API_KEY?.trim()) {
    warnings.push("ODDS_API_KEY is not set; scheduled sports odds sync will fail until configured");
  }

  return { errors, warnings };
}

export function logStartupEnv(appEnv: AppEnv, simulationMode: boolean): StartupReport {
  const report = inspectStartupEnv(process.env, appEnv);
  for (const message of report.warnings) {
    console.warn(JSON.stringify({ severity: "WARNING", message }));
  }
  for (const message of report.errors) {
    console.error(JSON.stringify({ severity: "ERROR", message }));
  }
  console.log(JSON.stringify({
    severity: simulationMode ? "WARNING" : "INFO",
    message: simulationMode
      ? "AKbet API starting in SIMULATION_MODE (isolated from real-money production)"
      : `AKbet API runtime mode: ${appEnv}`,
    appEnv,
    simulationMode,
  }));
  return report;
}
