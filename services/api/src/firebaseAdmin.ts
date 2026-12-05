import fs from "node:fs";
import { cert, getApp, getApps, initializeApp, type App, type AppOptions } from "firebase-admin/app";
import { getAppEnv } from "./mode.js";

const log = (severity: "INFO" | "WARNING" | "ERROR", message: string, extra: Record<string, unknown> = {}) =>
  (severity === "ERROR" ? console.error : severity === "WARNING" ? console.warn : console.log)(JSON.stringify({ severity, message, ...extra }));

// Initializes Firebase Admin once without requiring a Google Cloud metadata server (Render-safe).
// Credential order: 1) the JSON file at GOOGLE_APPLICATION_CREDENTIALS (Render Secret File: /etc/secrets/firebase-sa.json),
// 2) FIREBASE_SERVICE_ACCOUNT_JSON (the whole JSON in one env var; also used when the file is missing or unreadable).
// The project ID comes from GOOGLE_CLOUD_PROJECT (or FIREBASE_PROJECT_ID, or the service account). There is NO hardcoded fallback project:
// ID tokens are checked against this project, so a wrong default would reject every login.
let credentialsLoaded = false;

export function hasFirebaseCredentials(): boolean {
  return credentialsLoaded;
}

export function ensureFirebaseAdmin(): App {
  if (getApps().length > 0) return getApp();

  const production = getAppEnv() === "production";
  let saProjectId: string | undefined;
  let credential: AppOptions["credential"] | undefined;
  let credentialSource: "file" | "env-json" | "none" = "none";

  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();

  if (credPath) {
    if (fs.existsSync(credPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(credPath, "utf8"));
        saProjectId = typeof parsed.project_id === "string" ? parsed.project_id.trim() : undefined;
        credential = cert(parsed);
        credentialSource = "file";
      } catch (e: any) {
        log("ERROR", "Failed to parse GOOGLE_APPLICATION_CREDENTIALS file", { path: credPath, detail: String(e?.message ?? e) });
      }
    } else {
      log("WARNING", "GOOGLE_APPLICATION_CREDENTIALS file does not exist" + (rawJson ? "; trying FIREBASE_SERVICE_ACCOUNT_JSON" : ""), { path: credPath });
    }
  }

  if (!credential && rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      saProjectId = typeof parsed.project_id === "string" ? parsed.project_id.trim() : undefined;
      credential = cert(parsed);
      credentialSource = "env-json";
    } catch (e: any) {
      log("ERROR", "Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON", { detail: String(e?.message ?? e) });
    }
  }

  const projectId =
    process.env.GOOGLE_CLOUD_PROJECT?.trim() ||
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    saProjectId;

  if (!projectId) {
    const msg = "Firebase project ID is not set: set GOOGLE_CLOUD_PROJECT (for example akbet-7927c)";
    log("ERROR", msg);
    if (production) throw new Error(msg);
  }

  if (projectId && saProjectId && projectId !== saProjectId) {
    const msg = `GOOGLE_CLOUD_PROJECT (${projectId}) does not match the service account's project (${saProjectId}); every login token would be rejected`;
    log("ERROR", msg);
    if (production) throw new Error(msg);
  }

  if (credentialSource === "none") {
    log("WARNING", "No Firebase service account loaded: logins still work, but Storage slip uploads/signed URLs will fail. Add the Render Secret File firebase-sa.json or FIREBASE_SERVICE_ACCOUNT_JSON.");
  }

  const storageBucket =
    process.env.STORAGE_BUCKET?.trim() ||
    (projectId ? `${projectId}.firebasestorage.app` : undefined);

  credentialsLoaded = credentialSource !== "none";
  log("INFO", "Firebase Admin initialised", { projectId, storageBucket, credentialSource });

  return initializeApp({
    ...(credential ? { credential } : {}),
    ...(projectId ? { projectId } : {}),
    ...(storageBucket ? { storageBucket } : {}),
  });
}
