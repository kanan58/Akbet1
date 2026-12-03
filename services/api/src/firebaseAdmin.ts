import fs from "node:fs";
import { cert, getApp, getApps, initializeApp, type App, type AppOptions } from "firebase-admin/app";

// Initializes Firebase Admin once without requiring a Google Cloud metadata server (Render-safe).
export function ensureFirebaseAdmin(): App {
  if (getApps().length > 0) return getApp();

  let saProjectId: string | undefined;
  let credential: AppOptions["credential"] | undefined;

  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();

  if (credPath) {
    if (fs.existsSync(credPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(credPath, "utf8"));
        saProjectId = typeof parsed.project_id === "string" ? parsed.project_id.trim() : undefined;
        credential = cert(parsed);
      } catch (e: any) {
        console.error(JSON.stringify({
          severity: "ERROR",
          message: "Failed to parse GOOGLE_APPLICATION_CREDENTIALS file",
          path: credPath,
          detail: String(e?.message ?? e),
        }));
      }
    } else {
      console.warn(JSON.stringify({
        severity: "WARNING",
        message: "GOOGLE_APPLICATION_CREDENTIALS file does not exist; continuing with projectId only",
        path: credPath,
      }));
    }
  } else if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      saProjectId = typeof parsed.project_id === "string" ? parsed.project_id.trim() : undefined;
      credential = cert(parsed);
    } catch (e: any) {
      console.error(JSON.stringify({
        severity: "ERROR",
        message: "Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON",
        detail: String(e?.message ?? e),
      }));
    }
  }

  const projectId =
    process.env.GOOGLE_CLOUD_PROJECT?.trim() ||
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    saProjectId ||
    "fir-machine-ee799";

  const storageBucket =
    process.env.STORAGE_BUCKET?.trim() ||
    `${projectId}.firebasestorage.app`;

  return initializeApp({
    ...(credential ? { credential } : {}),
    projectId,
    storageBucket,
  });
}
