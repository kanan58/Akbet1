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
    badCreds: "ኢሜይል ወይም የይለፍ ቃል ትክክል አይደለም።",
    emailInUse: "ይህ ኢሜይል አስቀድሞ መለያ አለው። ይግቡ ወይም የይለፍ ቃልዎን ይቀይሩ።",
    badEmail: "ትክክለኛ ኢሜይል ያስገቡ።",
    weakPw: "የይለፍ ቃል ቢያንስ 8 ቁምፊ ሆኖ ፊደልና ቁጥር መያዝ አለበት።",
    emptyPw: "የይለፍ ቃልዎን ያስገቡ።",
    mismatch: "ሁለቱ የይለፍ ቃሎች አይመሳሰሉም።",
    tooMany: "በጣም ብዙ ሙከራ። ጥቂት ደቂቃ ቆይተው ይሞክሩ።",
    network: "ግንኙነት የለም። ኢንተርኔትዎን ይፈትሹና እንደገና ይሞክሩ።",
    authNetwork: "መሣሪያዎ ከኢንተርኔት ጋር የተገናኘ ቢመስልም የመግቢያ አገልግሎቱ (Google/Firebase) ሊደረስበት አልቻለም። ሌላ አውታረ መረብ ይሞክሩ፣ VPN ወይም ማስታወቂያ ማገጃ ያጥፉ።",
    authBlocked: "አሳሽዎ ወይም አውታረ መረብዎ የGoogle መግቢያ አገልጋዮችን (googleapis.com) እያገደ ነው። ማስታወቂያ ማገጃ፣ VPN ወይም የግል DNS ያጥፉ፣ ወይም ሌላ አውታረ መረብ ይሞክሩ።",
    firebaseConfig: "Firebase የዚህን ድረ-ገጽ ቅንብር (API key፣ የተፈቀደ ዶሜይን ወይም app ID) አልተቀበለም። የNEXT_PUBLIC_FIREBASE_* ተለዋዋጮችን እና የተፈቀዱ ዶሜይኖችን ያረጋግጡ።",
    appCheck: "Firebase App Check ይህን ጥያቄ ውድቅ አድርጓል። NEXT_PUBLIC_RECAPTCHA_SITE_KEY እና ዶሜይኑ ለreCAPTCHA v3 መመዝገቡን ያረጋግጡ።",
    apiUnavailable: "የጨዋታውን አገልጋይ (API) ማግኘት አልተቻለም። እየነቃ፣ ጠፍቶ ወይም በNEXT_PUBLIC_API_URL ያለው አድራሻ የተሳሳተ ሊሆን ይችላል።",
    apiCors: "አገልጋዩ መልሶ ይህን ድረ-ገጽ ከልክሏል (CORS)። የዚህን ድረ-ገጽ ትክክለኛ አድራሻ በAPI ላይ ወደ ALLOWED_ORIGINS ጨምረው እንደገና ያስጀምሩ።",
    apiTimeout: "የጨዋታው አገልጋይ በጊዜ አልመለሰም። እየነቃ ሊሆን ይችላል፤ አንድ ደቂቃ ቆይተው እንደገና ይሞክሩ።",
    apiMisconfigured: "ይህ ድረ-ገጽ በገንቢ ኮምፒውተር ላይ ብቻ ያለ አገልጋይ (localhost) ላይ ተዋቅሯል። NEXT_PUBLIC_API_URL ወደ Render API አድራሻ ቀይረው እንደገና ያስጀምሩ።",
    apiNotConfigured: "የጨዋታው አገልጋይ አድራሻ አልተዋቀረም። NEXT_PUBLIC_API_URL ያዋቅሩና እንደገና ያስጀምሩ።",
    apiInsecure: "ይህ https ድረ-ገጽ ደህንነቱ ያልተጠበቀ http:// API አድራሻ ለመጠቀም ተዋቅሯል። https:// ይጠቀሙ።",
    disabled: "ይህ መለያ ታግዷል። ድጋፍን ያነጋግሩ።",
    notAllowed: "በኢሜይል መግባት ገና አልተከፈተም። የድረ-ገጹን ባለቤት ያነጋግሩ።",
    notVerified: "ኢሜይልዎ ገና አልተረጋገጠም። መጀመሪያ በኢሜይልዎ ያለውን ሊንክ ይክፈቱ።",
    sessionExpired: "ክፍለ ጊዜዎ አልፏል። እባክዎ እንደገና ይግቡ።",
    serverBusy: "አገልጋዩ እየነቃ ሊሆን ይችላል። ጥቂት ሰከንድ ቆይተው እንደገና ይሞክሩ።",
    generic: "የሆነ ችግር ተፈጥሯል። እባክዎ እንደገና ይሞክሩ።",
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

// "(API: https://x/me · HTTP 503 · site: https://y)" - the facts someone needs to fix a deployment.
export function detailOf(e: any): string {
  const parts: string[] = [];
  if (typeof e?.target === "string" && e.target) parts.push(`API: ${e.target}${typeof e?.path === "string" ? e.path : ""}`);
  if (typeof e?.status === "number" && e.status > 0) parts.push(`HTTP ${e.status}`);
  if (typeof e?.origin === "string" && e.origin) parts.push(`site: ${e.origin}`);
  return parts.length ? ` (${parts.join(" · ")})` : "";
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
  if (code === "APP_CHECK_REQUIRED" || code === "APP_CHECK_FAILED") return MSG[lang].appCheck + detailOf(e);
  // codes from src/lib/firebase.ts (api) and the server: translated so Amharic users do not get English
  if (code === "TOKEN_INVALID" || code === "TOKEN_MISSING" || code === "NOT_SIGNED_IN") return MSG[lang].sessionExpired + detailOf(e);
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
