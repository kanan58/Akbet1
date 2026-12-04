// Friendly messages (English + Amharic) and input checks for the email/password screens.
// No React in here so it can be tested on its own.
export type Lang = "en" | "am";
export type MsgKey =
  | "badCreds" | "emailInUse" | "badEmail" | "weakPw" | "emptyPw" | "mismatch" | "tooMany"
  | "network" | "authNetwork" | "authBlocked" | "firebaseConfig" | "appCheck"
  | "apiUnavailable" | "apiCors" | "apiTimeout" | "apiMisconfigured" | "apiNotConfigured" | "apiInsecure"
  | "disabled" | "notAllowed" | "notVerified" | "sessionExpired" | "serverBusy" | "generic";

export const MSG: Record<Lang, Record<MsgKey, string>> = {
  en: {
    badCreds: "Wrong email or password.",
    emailInUse: "This email already has an account. Log in, or reset your password.",
    badEmail: "Enter a valid email address.",
    weakPw: "Password must be at least 8 characters and include a letter and a number.",
    emptyPw: "Enter your password.",
    mismatch: "The two passwords do not match.",
    tooMany: "Too many tries. Wait a few minutes and try again.",
    // ONLY shown when the browser itself reports that the device is offline.
    network: "No connection. Check your internet and try again.",
    // Firebase sign-in could not be reached although the device is online.
    authNetwork: "Sign-in service (Google/Firebase) could not be reached even though you appear to be online. Try another network, turn off VPN/ad-blocker/private DNS, and make sure the site's Firebase settings are correct.",
    authBlocked: "Your browser or network is blocking Google sign-in servers (googleapis.com). Turn off the ad-blocker, VPN or private DNS for this site, or try another network.",
    firebaseConfig: "Firebase rejected this site's configuration (API key, authorised domain or app ID). Check the NEXT_PUBLIC_FIREBASE_* build variables, the API key's website restrictions, and Authentication > Settings > Authorized domains.",
    appCheck: "Firebase App Check rejected this request. Check NEXT_PUBLIC_RECAPTCHA_SITE_KEY and that this domain is registered for reCAPTCHA v3.",
    apiUnavailable: "Cannot reach the game server (API). It may be starting up, down, or the address in NEXT_PUBLIC_API_URL is wrong.",
    apiCors: "The game server answered but refused this website (CORS). Add this site's exact origin to ALLOWED_ORIGINS on the API and redeploy it.",
    apiTimeout: "The game server did not answer in time. It may still be starting up; wait a minute and try again.",
    apiMisconfigured: "This site is pointing to a server that only exists on a developer's computer (localhost). Set NEXT_PUBLIC_API_URL to your deployed Render API URL as a build variable and redeploy.",
    apiNotConfigured: "The game server address is not configured. Set NEXT_PUBLIC_API_URL (https://<service>.onrender.com) as a Cloudflare build variable and redeploy.",
    apiInsecure: "This https site is set to call an insecure http:// API address; browsers block that. Use the https:// URL.",
    disabled: "This account has been disabled. Contact support.",
    notAllowed: "Email sign-in is not turned on yet. Contact the site owner.",
    notVerified: "Your email is not verified yet. Open the link in your email first.",
    sessionExpired: "Your session expired. Please log in again.",
    serverBusy: "The server is starting up. Wait a few seconds and try again.",
    generic: "Something went wrong. Please try again.",
  },
  am: {
    badCreds: "\u12a2\u121c\u12ed\u120d \u12c8\u12ed\u121d \u12e8\u12ed\u1208\u134d \u1243\u120d \u1275\u12ad\u12ad\u120d \u12a0\u12ed\u12f0\u1208\u121d\u1362",
    emailInUse: "\u12ed\u1205 \u12a2\u121c\u12ed\u120d \u12a0\u1235\u1240\u12f5\u121e \u1218\u1208\u12eb \u12a0\u1208\u12cd\u1362 \u12ed\u130d\u1261 \u12c8\u12ed\u121d \u12e8\u12ed\u1208\u134d \u1243\u120d\u12ce\u1295 \u12ed\u1240\u12ed\u1229\u1362",
    badEmail: "\u1275\u12ad\u12ad\u1208\u129b \u12a2\u121c\u12ed\u120d \u12eb\u1235\u1308\u1261\u1362",
    weakPw: "\u12e8\u12ed\u1208\u134d \u1243\u120d \u1262\u12eb\u1295\u1235 8 \u1241\u121d\u134a \u1206\u1296 \u134a\u12f0\u120d\u1293 \u1241\u1325\u122d \u1218\u12eb\u12dd \u12a0\u1208\u1260\u1275\u1362",
    emptyPw: "\u12e8\u12ed\u1208\u134d \u1243\u120d\u12ce\u1295 \u12eb\u1235\u1308\u1261\u1362",
    mismatch: "\u1201\u1208\u1271 \u12e8\u12ed\u1208\u134d \u1243\u120e\u127d \u12a0\u12ed\u1218\u1233\u1230\u1209\u121d\u1362",
    tooMany: "\u1260\u1323\u121d \u1265\u12d9 \u1219\u12a8\u122b\u1362 \u1325\u1242\u1275 \u12f0\u1242\u1243 \u1246\u12ed\u1270\u12cd \u12ed\u121e\u12ad\u1229\u1362",
    network: "\u130d\u1295\u1299\u1290\u1275 \u12e8\u1208\u121d\u1362 \u12a2\u1295\u1270\u122d\u1294\u1275\u12ce\u1295 \u12ed\u1348\u1275\u1239\u1293 \u12a5\u1295\u12f0\u1308\u1293 \u12ed\u121e\u12ad\u1229\u1362",
    authNetwork: "\u1218\u1223\u122a\u12eb\u12ce \u12a8\u12a2\u1295\u1270\u122d\u1294\u1275 \u130b\u122d \u12e8\u1270\u1308\u1293\u1298 \u1262\u1218\u1235\u120d\u121d \u12e8\u1218\u130d\u1262\u12eb \u12a0\u1308\u120d\u130d\u120e\u1271 (Google/Firebase) \u120a\u12f0\u1228\u1235\u1260\u1275 \u12a0\u120d\u127b\u1208\u121d\u1362 \u120c\u120b \u12a0\u12cd\u1273\u1228 \u1218\u1228\u1265 \u12ed\u121e\u12ad\u1229\u1363 VPN \u12c8\u12ed\u121d \u121b\u1235\u1273\u12c8\u1242\u12eb \u121b\u1308\u1303 \u12eb\u1325\u1349\u1362",
    authBlocked: "\u12a0\u1233\u123d\u12ce \u12c8\u12ed\u121d \u12a0\u12cd\u1273\u1228 \u1218\u1228\u1265\u12ce \u12e8Google \u1218\u130d\u1262\u12eb \u12a0\u1308\u120d\u130b\u12ee\u127d\u1295 (googleapis.com) \u12a5\u12eb\u1308\u12f0 \u1290\u12cd\u1362 \u121b\u1235\u1273\u12c8\u1242\u12eb \u121b\u1308\u1303\u1363 VPN \u12c8\u12ed\u121d \u12e8\u130d\u120d DNS \u12eb\u1325\u1349\u1363 \u12c8\u12ed\u121d \u120c\u120b \u12a0\u12cd\u1273\u1228 \u1218\u1228\u1265 \u12ed\u121e\u12ad\u1229\u1362",
    firebaseConfig: "Firebase \u12e8\u12da\u1205\u1295 \u12f5\u1228-\u1308\u133d \u1245\u1295\u1265\u122d (API key\u1363 \u12e8\u1270\u1348\u1240\u12f0 \u12f6\u121c\u12ed\u1295 \u12c8\u12ed\u121d app ID) \u12a0\u120d\u1270\u1240\u1260\u1208\u121d\u1362 \u12e8NEXT_PUBLIC_FIREBASE_* \u1270\u1208\u12cb\u12cb\u132e\u127d\u1295 \u12a5\u1293 \u12e8\u1270\u1348\u1240\u12f1 \u12f6\u121c\u12ed\u1296\u127d\u1295 \u12eb\u1228\u130b\u130d\u1321\u1362",
    appCheck: "Firebase App Check \u12ed\u1205\u1295 \u1325\u12eb\u1244 \u12cd\u12f5\u1245 \u12a0\u12f5\u122d\u1313\u120d\u1362 NEXT_PUBLIC_RECAPTCHA_SITE_KEY \u12a5\u1293 \u12f6\u121c\u12ed\u1291 \u1208reCAPTCHA v3 \u1218\u1218\u12dd\u1308\u1261\u1295 \u12eb\u1228\u130b\u130d\u1321\u1362",
    apiUnavailable: "\u12e8\u1328\u12cb\u1273\u12cd\u1295 \u12a0\u1308\u120d\u130b\u12ed (API) \u121b\u130d\u1298\u1275 \u12a0\u120d\u1270\u127b\u1208\u121d\u1362 \u12a5\u12e8\u1290\u1243\u1363 \u1320\u134d\u1276 \u12c8\u12ed\u121d \u1260NEXT_PUBLIC_API_URL \u12eb\u1208\u12cd \u12a0\u12f5\u122b\u123b \u12e8\u1270\u1233\u1233\u1270 \u120a\u1206\u1295 \u12ed\u127d\u120b\u120d\u1362",
    apiCors: "\u12a0\u1308\u120d\u130b\u12e9 \u1218\u120d\u1236 \u12ed\u1205\u1295 \u12f5\u1228-\u1308\u133d \u12a8\u120d\u12ad\u120f\u120d (CORS)\u1362 \u12e8\u12da\u1205\u1295 \u12f5\u1228-\u1308\u133d \u1275\u12ad\u12ad\u1208\u129b \u12a0\u12f5\u122b\u123b \u1260API \u120b\u12ed \u12c8\u12f0 ALLOWED_ORIGINS \u1328\u121d\u1228\u12cd \u12a5\u1295\u12f0\u1308\u1293 \u12eb\u1235\u1300\u121d\u1229\u1362",
    apiTimeout: "\u12e8\u1328\u12cb\u1273\u12cd \u12a0\u1308\u120d\u130b\u12ed \u1260\u130a\u12dc \u12a0\u120d\u1218\u1208\u1230\u121d\u1362 \u12a5\u12e8\u1290\u1243 \u120a\u1206\u1295 \u12ed\u127d\u120b\u120d\u1364 \u12a0\u1295\u12f5 \u12f0\u1242\u1243 \u1246\u12ed\u1270\u12cd \u12a5\u1295\u12f0\u1308\u1293 \u12ed\u121e\u12ad\u1229\u1362",
    apiMisconfigured: "\u12ed\u1205 \u12f5\u1228-\u1308\u133d \u1260\u1308\u1295\u1262 \u12ae\u121d\u1352\u12cd\u1270\u122d \u120b\u12ed \u1265\u127b \u12eb\u1208 \u12a0\u1308\u120d\u130b\u12ed (localhost) \u120b\u12ed \u1270\u12cb\u1245\u122f\u120d\u1362 NEXT_PUBLIC_API_URL \u12c8\u12f0 Render API \u12a0\u12f5\u122b\u123b \u1240\u12ed\u1228\u12cd \u12a5\u1295\u12f0\u1308\u1293 \u12eb\u1235\u1300\u121d\u1229\u1362",
    apiNotConfigured: "\u12e8\u1328\u12cb\u1273\u12cd \u12a0\u1308\u120d\u130b\u12ed \u12a0\u12f5\u122b\u123b \u12a0\u120d\u1270\u12cb\u1240\u1228\u121d\u1362 NEXT_PUBLIC_API_URL \u12eb\u12cb\u1245\u1229\u1293 \u12a5\u1295\u12f0\u1308\u1293 \u12eb\u1235\u1300\u121d\u1229\u1362",
    apiInsecure: "\u12ed\u1205 https \u12f5\u1228-\u1308\u133d \u12f0\u1205\u1295\u1290\u1271 \u12eb\u120d\u1270\u1320\u1260\u1240 http:// API \u12a0\u12f5\u122b\u123b \u1208\u1218\u1320\u1240\u121d \u1270\u12cb\u1245\u122f\u120d\u1362 https:// \u12ed\u1320\u1240\u1219\u1362",
    disabled: "\u12ed\u1205 \u1218\u1208\u12eb \u1273\u130d\u12f7\u120d\u1362 \u12f5\u130b\u134d\u1295 \u12eb\u1290\u130b\u130d\u1229\u1362",
    notAllowed: "\u1260\u12a2\u121c\u12ed\u120d \u1218\u130d\u1263\u1275 \u1308\u1293 \u12a0\u120d\u1270\u12a8\u1348\u1270\u121d\u1362 \u12e8\u12f5\u1228-\u1308\u1339\u1295 \u1263\u1208\u1264\u1275 \u12eb\u1290\u130b\u130d\u1229\u1362",
    notVerified: "\u12a2\u121c\u12ed\u120d\u12ce \u1308\u1293 \u12a0\u120d\u1270\u1228\u130b\u1308\u1320\u121d\u1362 \u1218\u1300\u1218\u122a\u12eb \u1260\u12a2\u121c\u12ed\u120d\u12ce \u12eb\u1208\u12cd\u1295 \u120a\u1295\u12ad \u12ed\u12ad\u1348\u1271\u1362",
    sessionExpired: "\u12ad\u134d\u1208 \u130a\u12dc\u12ce \u12a0\u120d\u134f\u120d\u1362 \u12a5\u1263\u12ad\u12ce \u12a5\u1295\u12f0\u1308\u1293 \u12ed\u130d\u1261\u1362",
    serverBusy: "\u12a0\u1308\u120d\u130b\u12e9 \u12a5\u12e8\u1290\u1243 \u120a\u1206\u1295 \u12ed\u127d\u120b\u120d\u1362 \u1325\u1242\u1275 \u1230\u12a8\u1295\u12f5 \u1246\u12ed\u1270\u12cd \u12a5\u1295\u12f0\u1308\u1293 \u12ed\u121e\u12ad\u1229\u1362",
    generic: "\u12e8\u1206\u1290 \u127d\u130d\u122d \u1270\u1348\u1325\u122f\u120d\u1362 \u12a5\u1263\u12ad\u12ce \u12a5\u1295\u12f0\u1308\u1293 \u12ed\u121e\u12ad\u1229\u1362",
  },
};

export const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;

// Firebase error code (or our own "app/..." code) -> message key
export function errorKey(code: string | undefined): MsgKey {
  switch (code) {
    case "auth/invalid-credential":
    case "auth/invalid-login-credentials":
    case "auth/wrong-password":
    case "auth/user-not-found": return "badCreds";
    case "auth/email-already-in-use": return "emailInUse";
    case "auth/invalid-email":
    case "auth/missing-email": return "badEmail";
    case "auth/weak-password": return "weakPw";
    case "auth/missing-password": return "emptyPw";
    case "auth/too-many-requests": return "tooMany";
    // The Firebase SDK uses this one code for "the request never got an answer": offline, blocked, DNS, TLS, timeout.
    case "auth/network-request-failed": return isOffline() ? "network" : "authNetwork";
    case "auth/invalid-api-key":
    case "auth/api-key-not-valid":
    case "auth/app-not-authorized":
    case "auth/unauthorized-domain":
    case "auth/requests-from-referer-are-blocked":
    case "auth/internal-error":
    case "auth/configuration-not-found": return "firebaseConfig";
    case "auth/firebase-app-check-token-is-invalid":
    case "auth/firebase-app-check-token-is-missing": return "appCheck";
    case "auth/user-disabled": return "disabled";
    case "auth/operation-not-allowed": return "notAllowed";
    case "app/mismatch": return "mismatch";
    case "app/not-verified": return "notVerified";
    case "app/auth-blocked": return "authBlocked";
    case "app/firebase-config": return "firebaseConfig";
    default: return "generic";
  }
}

// "(API: https://x/me \u00b7 HTTP 503 \u00b7 site: https://y)" - the facts someone needs to fix a deployment.
export function detailOf(e: any): string {
  const parts: string[] = [];
  if (typeof e?.target === "string" && e.target) parts.push(`API: ${e.target}${typeof e?.path === "string" ? e.path : ""}`);
  if (typeof e?.status === "number" && e.status > 0) parts.push(`HTTP ${e.status}`);
  if (typeof e?.origin === "string" && e.origin) parts.push(`site: ${e.origin}`);
  return parts.length ? ` (${parts.join(" \u00b7 ")})` : "";
}

const API_CODES: Record<string, MsgKey> = {
  API_NOT_CONFIGURED: "apiNotConfigured",
  API_MISCONFIGURED: "apiMisconfigured",
  API_INSECURE: "apiInsecure",
  API_CORS_BLOCKED: "apiCors",
  API_TIMEOUT: "apiTimeout",
  API_UNAVAILABLE: "apiUnavailable",
};

// Firebase and our own codes are translated. Messages from our API (for example "Account frozen") are shown as sent.
// Deployment problems (no answer, CORS, HTTP 5xx, wrong address) always carry the API URL / HTTP status / site origin.
export function friendly(e: any, lang: Lang): string {
  const code: string | undefined = e?.code;
  if (code && (code.startsWith("auth/") || code.startsWith("app/"))) return MSG[lang][errorKey(code)];
  if (code === "EMAIL_NOT_VERIFIED") return MSG[lang].notVerified;
  // codes from src/lib/firebase.ts (api) and the server: translated so Amharic users do not get English
  if (code === "TOKEN_INVALID" || code === "TOKEN_MISSING" || code === "NOT_SIGNED_IN") return MSG[lang].sessionExpired;
  if (code === "NETWORK") return MSG[lang].network;
  if (code && API_CODES[code]) return MSG[lang][API_CODES[code]] + detailOf(e);
  if (code === "SERVER_UNAVAILABLE" || code === "AUTH_UNAVAILABLE" || code === "DB_UNAVAILABLE") return MSG[lang].serverBusy + detailOf(e);
  if (typeof e?.message === "string" && e.message) {
    const s = e?.status;
    // plain 4xx answers (wrong input, frozen account) stay clean; infrastructure-looking failures say where they came from
    return typeof s === "number" && (s >= 500 || s === 403 || s === 404) ? e.message + detailOf(e) : e.message;
  }
  return MSG[lang].generic;
}

export function emailProblem(email: string): MsgKey | null {
  const e = email.trim();
  return e.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) ? null : "badEmail";
}

// 8+ characters with at least one letter (any language) and one digit
export function passwordProblem(pw: string): MsgKey | null {
  return pw.length >= 8 && /\p{L}/u.test(pw) && /\d/.test(pw) ? null : "weakPw";
}
