import { initializeApp } from "firebase/app";
import { getAnalytics, isSupported } from "firebase/analytics";
import { getStorage } from "firebase/storage";
import { initializeAppCheck, ReCaptchaV3Provider, getToken } from "firebase/app-check";
import { getAuth } from "firebase/auth";
import { RETRY_DELAYS, httpErrorMessage, isLoopbackMismatch, isRetryableStatus, resolveApiUrl } from "./apiConfig";

// Web config is public by design. Protect it with App Check and by
// restricting the API key to your domains in Google Cloud Console.
const firebaseProjectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "fir-machine-ee799";
const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "AIzaSyDKIeWqzYufQ-ziapv1VfyOme9Tks-NZ18",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || `${firebaseProjectId}.firebaseapp.com`,
  projectId: firebaseProjectId,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || `${firebaseProjectId}.firebasestorage.app`,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || "618437494681",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "1:618437494681:web:89c79016dc94d4cf00b508",
  ...(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ? {} : { measurementId: "G-N7XEDR5EVB" }),
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const storage = getStorage(app);

let appCheckInstance: ReturnType<typeof initializeAppCheck> | null | undefined;
function getAppCheckInstance() {
  if (appCheckInstance !== undefined) return appCheckInstance;
  if (typeof window === "undefined" || !process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY) {
    appCheckInstance = null;
    return appCheckInstance;
  }
  if (process.env.NEXT_PUBLIC_APP_CHECK_DEBUG_TOKEN) {
    (window as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string | boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN =
      process.env.NEXT_PUBLIC_APP_CHECK_DEBUG_TOKEN === "true"
        ? true
        : process.env.NEXT_PUBLIC_APP_CHECK_DEBUG_TOKEN;
  }
  appCheckInstance = initializeAppCheck(app, {
    provider: new ReCaptchaV3Provider(process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY),
    isTokenAutoRefreshEnabled: true,
  });
  return appCheckInstance;
}

// Analytics only works in the browser; defer until after hydration to avoid DOM script injection mismatches.
if (typeof window !== "undefined") {
  setTimeout(() => {
    isSupported().then((ok) => ok && getAnalytics(app)).catch(() => {});
  }, 0);
}

// ---------- API address ----------
// NEXT_PUBLIC_API_URL is inlined at BUILD time: after changing it on Vercel, redeploy.
// It must be written as a literal process.env.NEXT_PUBLIC_API_URL for Next.js to inline it.
const resolved = resolveApiUrl(process.env.NEXT_PUBLIC_API_URL, process.env.NODE_ENV === "production");
const API_URL = resolved.url;
export const API_CONFIGURED = API_URL.length > 0;
if (resolved.warning && typeof window !== "undefined") console.warn("[AKbet] " + resolved.warning);

// Wake the API up as soon as any page loads (free hosts sleep). "no-cors" = no preflight, nothing to read, nothing to fail on.
if (typeof window !== "undefined" && API_CONFIGURED && !isLoopbackMismatch(API_URL, window.location.hostname)) {
  fetch(API_URL + "/health", { mode: "no-cors", cache: "no-store" }).catch(() => {});
}

// "Server is waking up" flag for the notice in ui.tsx: true while a request is being retried.
let waking = false;
const wakingSubs = new Set<() => void>();
const setWaking = (v: boolean) => { if (waking !== v) { waking = v; wakingSubs.forEach((f) => f()); } };
export const wakingStore = {
  subscribe: (cb: () => void) => { wakingSubs.add(cb); return () => { wakingSubs.delete(cb); }; },
  get: () => waking,
};

const fail = (message: string, code: string, status = 0, target?: string): never => {
  const err: any = new Error(message);
  err.code = code;
  err.status = status;
  if (target) err.target = target;
  throw err;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GET_TIMEOUT_MS = 20_000;

// Calls the AKbet API with the logged-in user's token.
// Errors carry: message (from the server when there is one), code, status (0 = no response).
//  - 401: the token is refreshed once and the call repeated (an expired token is normal, not an error).
//  - GET/HEAD only: no answer, timeout, or 502/503/504 is retried with a delay (cold start). POST/PUT are never repeated automatically,
//    because a repeated bet or payment could be charged twice.
export async function api(path: string, init: RequestInit = {}) {
  if (!API_CONFIGURED) fail("The server address is not set (NEXT_PUBLIC_API_URL is missing).", "API_NOT_CONFIGURED");
  if (typeof window !== "undefined" && isLoopbackMismatch(API_URL, window.location.hostname)) {
    fail(
      `This deployment points to ${API_URL}. Set NEXT_PUBLIC_API_URL to your Render API URL and redeploy.`,
      "API_MISCONFIGURED",
      0,
      API_URL,
    );
  }
  const idempotent = ["GET", "HEAD"].includes((init.method ?? "GET").toUpperCase());
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) fail("Please sign in again.", "NOT_SIGNED_IN", 401);

  let attempt = 0;
  let refreshed = false;   // a 401 gets exactly one retry with a fresh token
  let force = false;
  try {
    for (;;) {
      let token: string;
      try { token = await user!.getIdToken(force); force = false; }
      catch (e: any) {
        // no network to Firebase is a connection problem; anything else (account deleted/disabled, session revoked) means sign in again
        if (e?.code === "auth/network-request-failed") { token = ""; } else return fail("Please sign in again.", "NOT_SIGNED_IN", 401);
      }
      let res: Response | null = null;
      if (token) {
        let ac: string | undefined;
        const appCheck = getAppCheckInstance();
        try { if (appCheck) ac = (await getToken(appCheck, false)).token; } catch {}
        const ctl = idempotent ? new AbortController() : null;
        const timer = ctl ? setTimeout(() => ctl.abort(), GET_TIMEOUT_MS) : null;
        try {
          res = await fetch(API_URL + path, {
            ...init,
            signal: ctl ? ctl.signal : init.signal,
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(ac ? { "X-Firebase-AppCheck": ac } : {}), ...init.headers },
          });
        } catch { res = null; }
        finally { if (timer) clearTimeout(timer); }
      }

      if (res && res.status === 401 && !refreshed) { refreshed = true; force = true; continue; }   // retry once with a fresh token

      const retryable = !res || isRetryableStatus(res.status);
      if (retryable && idempotent && attempt < RETRY_DELAYS.length) {
        setWaking(true);
        await sleep(RETRY_DELAYS[attempt++]);
        continue;
      }
      if (!res) {
        const offline = typeof navigator !== "undefined" && navigator.onLine === false;
        if (offline) return fail("No internet connection. Check your connection and try again.", "NETWORK");
        const originHint = typeof window !== "undefined" ? ` (origin: ${window.location.origin})` : "";
        return fail(`Cannot reach the API server at ${API_URL}${originHint}.`, "API_UNAVAILABLE", 0, API_URL);
      }
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        const err: any = new Error(httpErrorMessage(res.status, body.error));
        err.code = body.code ?? (isRetryableStatus(res.status) ? "SERVER_UNAVAILABLE" : undefined);   // for example EMAIL_NOT_VERIFIED
        err.status = res.status;
        err.target = API_URL;
        throw err;
      }
      return res.json();
    }
  } finally { setWaking(false); }
}
