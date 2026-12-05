import { initializeApp } from "firebase/app";
import { getAnalytics, isSupported } from "firebase/analytics";
import { getStorage } from "firebase/storage";
import { initializeAppCheck, ReCaptchaV3Provider, getToken } from "firebase/app-check";
import { getAuth } from "firebase/auth";
import {
  RETRY_DELAYS, browserApiProblem, httpErrorMessage, isRetryableStatus, resolveApiUrl,
} from "./apiConfig";
import { MSG, friendly, isOffline, type Lang } from "./authErrors";

// ---------- Firebase web config ----------
// Web config is public by design (it identifies the project, it is not a secret). Protect it with App Check and by
// restricting the API key to your domains in Google Cloud Console.
// There are NO hardcoded defaults: a missing variable is reported on the login screen instead of silently
// talking to some other Firebase project. Each variable must be written as a literal process.env.NEXT_PUBLIC_*
// so Next.js can inline it at BUILD time (set them as Cloudflare *build* variables, then redeploy).
const env = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim(),
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim(),
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim(),
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET?.trim(),
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID?.trim(),
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID?.trim(),
  measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID?.trim(),
};

// A placeholder such as G-XXXXXXXXXX must not start Analytics.
const analyticsId = env.measurementId && /^G-[A-Z0-9]{6,14}$/.test(env.measurementId) && !/^G-X+$/.test(env.measurementId) ? env.measurementId : undefined;

const missingFirebase = [
  !env.apiKey && "NEXT_PUBLIC_FIREBASE_API_KEY",
  !env.projectId && "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
  !env.appId && "NEXT_PUBLIC_FIREBASE_APP_ID",
].filter(Boolean) as string[];

const firebaseConfig = {
  // placeholders only keep the static build from crashing; configIssues() blocks real use
  apiKey: env.apiKey || "missing-NEXT_PUBLIC_FIREBASE_API_KEY",
  authDomain: env.authDomain || (env.projectId ? `${env.projectId}.firebaseapp.com` : "missing.firebaseapp.com"),
  projectId: env.projectId || "missing-project-id",
  storageBucket: env.storageBucket || (env.projectId ? `${env.projectId}.firebasestorage.app` : undefined),
  messagingSenderId: env.messagingSenderId || undefined,
  appId: env.appId || "missing-app-id",
  ...(analyticsId ? { measurementId: analyticsId } : {}),
};

export const app = initializeApp(firebaseConfig);

// App Check must be initialised BEFORE Auth is used, otherwise sign-in requests go out without a token
// (this breaks login as soon as App Check enforcement is switched on for Authentication).
// Only a real-looking reCAPTCHA v3 site key (starts with "6L", 40 characters) turns App Check on. An empty value or a
// placeholder (needed when a host insists on a non-empty field) leaves it off instead of breaking sign-in.
const recaptchaKey = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY?.trim() ?? "";
const recaptchaUsable = /^6L[0-9A-Za-z_-]{38}$/.test(recaptchaKey);
if (recaptchaKey && !recaptchaUsable && typeof window !== "undefined") {
  console.warn("[AKbet] NEXT_PUBLIC_RECAPTCHA_SITE_KEY is not a valid reCAPTCHA v3 site key; App Check is OFF.");
}
let appCheckInstance: ReturnType<typeof initializeAppCheck> | null = null;
if (typeof window !== "undefined" && recaptchaUsable) {
  if (process.env.NEXT_PUBLIC_APP_CHECK_DEBUG_TOKEN) {
    (window as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string | boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN =
      process.env.NEXT_PUBLIC_APP_CHECK_DEBUG_TOKEN === "true" ? true : process.env.NEXT_PUBLIC_APP_CHECK_DEBUG_TOKEN;
  }
  try {
    appCheckInstance = initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(recaptchaKey),
      isTokenAutoRefreshEnabled: true,
    });
  } catch (e) { console.warn("[AKbet] App Check could not start:", e); }
}

export const auth = getAuth(app);
export const storage = getStorage(app);

// Analytics only works in the browser, and only if you set NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID.
if (typeof window !== "undefined" && analyticsId) {
  setTimeout(() => { isSupported().then((ok) => ok && getAnalytics(app)).catch(() => {}); }, 0);
}

// ---------- API address ----------
// NEXT_PUBLIC_API_URL is inlined at BUILD time: after changing it in Cloudflare, redeploy.
// It must be written as a literal process.env.NEXT_PUBLIC_API_URL for Next.js to inline it.
// In a production build there is NO fallback address: a missing/invalid value is reported, never replaced by localhost.
const resolved = resolveApiUrl(
  process.env.NEXT_PUBLIC_API_URL,
  process.env.NODE_ENV === "production",
  process.env.NODE_ENV === "production" ? undefined : "http://localhost:8080",   // dev server only; compiled out of production builds
);
const API_URL = resolved.url;
export const API_BASE_URL = API_URL;
export const API_CONFIGURED = API_URL.length > 0;
if (resolved.warning && typeof window !== "undefined") console.warn("[AKbet] " + resolved.warning);

const here = () => (typeof window !== "undefined" ? { hostname: window.location.hostname, protocol: window.location.protocol } : undefined);
const siteOrigin = () => (typeof window !== "undefined" ? window.location.origin : undefined);

// Everything wrong with this deployment that can be known without sending a request (English, for the person fixing it).
export function configIssues(): string[] {
  const out: string[] = [];
  const p = browserApiProblem(resolved, here());
  if (p) out.push(p.message);
  if (missingFirebase.length) out.push(`Missing Firebase build variable(s): ${missingFirebase.join(", ")}. Set them in Cloudflare (build variables) and redeploy.`);
  return out;
}

// True if a request to this address gets any answer at all (the answer itself cannot be read: "no-cors").
async function reachable(url: string, ms = 6000): Promise<boolean> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { await fetch(url, { mode: "no-cors", cache: "no-store", signal: ctl.signal }); return true; }
  catch { return false; }
  finally { clearTimeout(t); }
}

// Wake the API up (free hosts sleep) at most once per browser tab session. "no-cors" = no preflight, nothing to read,
// nothing to fail on. If sessionStorage is unavailable (private mode, blocked storage) it falls back to waking on every load.
const API_WOKE_KEY = "__akbet_api_woke__";
if (typeof window !== "undefined" && API_CONFIGURED && !browserApiProblem(resolved, here())) {
  let alreadyWoke = false;
  try {
    alreadyWoke = window.sessionStorage.getItem(API_WOKE_KEY) === "1";
    if (!alreadyWoke) window.sessionStorage.setItem(API_WOKE_KEY, "1");
  } catch { /* storage unavailable: keep alreadyWoke = false */ }
  if (!alreadyWoke) fetch(API_URL + "/health", { mode: "no-cors", cache: "no-store" }).catch(() => {});
}

// Turns any login/API error into text for the screen. For Firebase "network" errors it first checks whether
// Google's sign-in servers are reachable at all, so "blocked on this network" and "wrong Firebase settings" are told apart.
export async function explainError(e: any, lang: Lang): Promise<string> {
  const where = ` (Firebase project: ${firebaseConfig.projectId}, authDomain: ${firebaseConfig.authDomain}${siteOrigin() ? `, site: ${siteOrigin()}` : ""})`;
  const code: string | undefined = e?.code;
  if (code === "auth/network-request-failed" && !isOffline()) {
    const ok = await reachable("https://identitytoolkit.googleapis.com/");
    return MSG[lang][ok ? "authNetwork" : "authBlocked"] + where;
  }
  const text = friendly(e, lang);
  if (code && /^auth\/(invalid-api-key|api-key-not-valid|app-not-authorized|unauthorized-domain|requests-from-referer-are-blocked|internal-error|configuration-not-found|firebase-app-check)/.test(code)) {
    return text + where + ` [${code}]`;
  }
  return text;
}

// "Server is waking up" flag for the notice in ui.tsx: true while a request is being retried.
let waking = false;
const wakingSubs = new Set<() => void>();
const setWaking = (v: boolean) => { if (waking !== v) { waking = v; wakingSubs.forEach((f) => f()); } };
export const wakingStore = {
  subscribe: (cb: () => void) => { wakingSubs.add(cb); return () => { wakingSubs.delete(cb); }; },
  get: () => waking,
};

function mkErr(message: string, code: string | undefined, status = 0, path?: string): Error {
  const err: any = new Error(message);
  if (code) err.code = code;
  err.status = status;
  if (API_URL) err.target = API_URL;
  if (path) err.path = path;
  const o = siteOrigin();
  if (o) err.origin = o;
  return err;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GET_TIMEOUT_MS = 15_000;
const WRITE_TIMEOUT_MS = 45_000;

// Short single-line text from a non-JSON error body (e.g. a proxy/host error page), for diagnostics only.
const textSnippet = (raw: string) =>
  raw.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);

// Calls the AKbet API with the logged-in user's token.
// Errors carry: message, code, status (0 = no response), target (API URL), path, origin (this site).
//  - 401: the token is refreshed once and the call repeated (an expired token is normal, not an error).
//  - GET/HEAD only: a timeout, or 502/503/504, is retried with a delay (cold start). POST/PUT are never repeated automatically,
//    because a repeated bet or payment could be charged twice.
//  - A request that fails instantly while the API's /health is reachable is a CORS block: reported at once, never retried.
export async function api(path: string, init: RequestInit = {}) {
  const problem = browserApiProblem(resolved, here());
  if (problem) throw mkErr(problem.message, problem.code, 0, path);

  const idempotent = ["GET", "HEAD"].includes((init.method ?? "GET").toUpperCase());
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) throw mkErr("Please sign in again.", "NOT_SIGNED_IN", 401, path);

  let attempt = 0;
  let refreshed = false;   // a 401 gets exactly one retry with a fresh token
  let force = false;
  try {
    for (;;) {
      let token: string;
      try { token = await user.getIdToken(force); force = false; }
      catch (e: any) {
        // Only treat missing/expired Firebase user sessions as NOT_SIGNED_IN; surface real Firebase errors (API key/referer/App Check/network).
        const code = String(e?.code ?? "");
        if (
          code === "auth/user-token-expired" ||
          code === "auth/invalid-user-token" ||
          code === "auth/user-not-found" ||
          code === "auth/no-current-user"
        ) {
          throw mkErr("Please sign in again.", "NOT_SIGNED_IN", 401, path);
        }
        throw e;
      }

      let ac: string | undefined;
      if (appCheckInstance) { try { ac = (await getToken(appCheckInstance, refreshed)).token; } catch {} }

      const ctl = new AbortController();
      if (init.signal) {
        if (init.signal.aborted) ctl.abort(); else init.signal.addEventListener("abort", () => ctl.abort(), { once: true });
      }
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, idempotent ? GET_TIMEOUT_MS : WRITE_TIMEOUT_MS);
      let res: Response | null = null;
      try {
        res = await fetch(API_URL + path, {
          ...init,
          signal: ctl.signal,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(ac ? { "X-Firebase-AppCheck": ac } : {}), ...init.headers },
        });
      } catch { res = null; }
      finally { clearTimeout(timer); }

      if (res && res.status === 401 && !refreshed) { refreshed = true; force = true; continue; }   // retry once with a fresh token

      if (!res) {
        if (isOffline()) throw mkErr("No internet connection. Check your connection and try again.", "NETWORK", 0, path);
        if (!timedOut) {
          // Failed fast. If the API answers a plain /health ping, the server is up and the browser blocked the real
          // request: that is CORS (this site's origin is missing from ALLOWED_ORIGINS on the API).
          if (await reachable(API_URL + "/health")) {
            throw mkErr(`The API at ${API_URL} is up, but the browser blocked this call (CORS). Add ${siteOrigin() ?? "this site's origin"} to ALLOWED_ORIGINS on the API and redeploy it.`, "API_CORS_BLOCKED", 0, path);
          }
        }
        if (idempotent && attempt < RETRY_DELAYS.length) {
          setWaking(true);
          await sleep(RETRY_DELAYS[attempt++]);
          continue;
        }
        if (timedOut) {
          throw mkErr(
            idempotent
              ? `The API at ${API_URL} did not answer within ${GET_TIMEOUT_MS / 1000}s.`
              : `The API at ${API_URL} did not answer within ${WRITE_TIMEOUT_MS / 1000}s. The request may still have been processed: check History before trying again.`,
            "API_TIMEOUT", 0, path);
        }
        throw mkErr(`Cannot reach the API server at ${API_URL}.`, "API_UNAVAILABLE", 0, path);
      }

      if (isRetryableStatus(res.status) && idempotent && attempt < RETRY_DELAYS.length) {
        setWaking(true);
        await sleep(RETRY_DELAYS[attempt++]);
        continue;
      }
      if (!res.ok) {
        const copy = res.clone();   // a body can only be read once: keep a copy for the text fallback
        const body = await res.json().catch(() => null);
        const detail = body ? body.error : textSnippet(await copy.text().catch(() => "")) || undefined;
        throw mkErr(httpErrorMessage(res.status, detail), body?.code ?? (isRetryableStatus(res.status) ? "SERVER_UNAVAILABLE" : undefined), res.status, path);
      }
      try { return await res.json(); }
      catch { throw mkErr(`The API at ${API_URL}${path} answered HTTP ${res.status} but not with JSON. Check that NEXT_PUBLIC_API_URL points at the API service.`, "API_UNAVAILABLE", res.status, path); }
    }
  } finally {
    setWaking(false);   // RECONSTRUCTED: your pasted file was cut off here. Compare with your original ending.
  }
}
