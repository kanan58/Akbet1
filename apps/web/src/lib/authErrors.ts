// Friendly messages (English + Amharic) and input checks for the email/password screens.
// No React in here so it can be tested on its own.
export type Lang = "en" | "am";
export type MsgKey =
  | "badCreds" | "emailInUse" | "badEmail" | "weakPw" | "emptyPw" | "mismatch" | "tooMany"
  | "network" | "apiUnavailable" | "apiMisconfigured" | "disabled" | "notAllowed" | "notVerified" | "sessionExpired" | "serverBusy" | "generic";

export const MSG: Record<Lang, Record<MsgKey, string>> = {
  en: {
    badCreds: "Wrong email or password.",
    emailInUse: "This email already has an account. Log in, or reset your password.",
    badEmail: "Enter a valid email address.",
    weakPw: "Password must be at least 8 characters and include a letter and a number.",
    emptyPw: "Enter your password.",
    mismatch: "The two passwords do not match.",
    tooMany: "Too many tries. Wait a few minutes and try again.",
    network: "No connection. Check your internet and try again.",
    apiUnavailable: "Cannot reach the game server right now. Check that the API service is awake, NEXT_PUBLIC_API_URL is correct, and this domain is allowed in CORS.",
    apiMisconfigured: "This site is pointing to a local server (localhost). Set NEXT_PUBLIC_API_URL to your deployed Render API URL and redeploy.",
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
    apiUnavailable: "የጨዋታውን አገልጋይ ማግኘት አልተቻለም። የAPI አገልጋዩ መነሳቱን፣ NEXT_PUBLIC_API_URL ትክክል መሆኑን እና ይህ ድረ-ገጽ በCORS መፈቀዱን ያረጋግጡ።",
    apiMisconfigured: "ይህ ድረ-ገጽ አሁንም localhost ላይ ተዋቅሯል። NEXT_PUBLIC_API_URL ወደ Render API አድራሻ ቀይረው እንደገና ያስጀምሩ።",
    disabled: "ይህ መለያ ታግዷል። ድጋፍን ያነጋግሩ።",
    notAllowed: "በኢሜይል መግባት ገና አልተከፈተም። የድረ-ገጹን ባለቤት ያነጋግሩ።",
    notVerified: "ኢሜይልዎ ገና አልተረጋገጠም። መጀመሪያ በኢሜይልዎ ያለውን ሊንክ ይክፈቱ።",
    sessionExpired: "ክፍለ ጊዜዎ አልፏል። እባክዎ እንደገና ይግቡ።",
    serverBusy: "አገልጋዩ እየነቃ ሊሆን ይችላል። ጥቂት ሰከንድ ቆይተው እንደገና ይሞክሩ።",
    generic: "የሆነ ችግር ተፈጥሯል። እባክዎ እንደገና ይሞክሩ።",
  },
};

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
    case "auth/network-request-failed": return "network";
    case "auth/user-disabled": return "disabled";
    case "auth/operation-not-allowed": return "notAllowed";
    case "app/mismatch": return "mismatch";
    case "app/not-verified": return "notVerified";
    default: return "generic";
  }
}

// Firebase and our own codes are translated. Messages from our API (for example "Account frozen") are shown as sent.
export function friendly(e: any, lang: Lang): string {
  const code: string | undefined = e?.code;
  if (code && (code.startsWith("auth/") || code.startsWith("app/"))) return MSG[lang][errorKey(code)];
  if (code === "EMAIL_NOT_VERIFIED") return MSG[lang].notVerified;
  // codes from src/lib/firebase.ts (api) and the server: translated so Amharic users do not get English
  if (code === "TOKEN_INVALID" || code === "TOKEN_MISSING" || code === "NOT_SIGNED_IN") return MSG[lang].sessionExpired;
  if (code === "NETWORK") return MSG[lang].network;
  if (code === "API_MISCONFIGURED") return MSG[lang].apiMisconfigured;
  if (code === "API_UNAVAILABLE") return MSG[lang].apiUnavailable;
  if (code === "SERVER_UNAVAILABLE" || code === "AUTH_UNAVAILABLE" || code === "DB_UNAVAILABLE") return MSG[lang].serverBusy;
  return typeof e?.message === "string" && e.message ? e.message : MSG[lang].generic;
}

export function emailProblem(email: string): MsgKey | null {
  const e = email.trim();
  return e.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) ? null : "badEmail";
}

// 8+ characters with at least one letter (any language) and one digit
export function passwordProblem(pw: string): MsgKey | null {
  return pw.length >= 8 && /\p{L}/u.test(pw) && /\d/.test(pw) ? null : "weakPw";
}
