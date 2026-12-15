// Public (not logged in) calls for OTP sign-up and password reset, plus the phone -> login-email helper.
// No React, no extra packages. The server rules live in services/api/src/auth/authPublic.ts.
import { API_BASE_URL } from "./firebase";
import { normalizePhone } from "./phone";
import type { Lang } from "./authErrors";

// Phone-only accounts log in to Firebase with a private placeholder email derived from the phone number.
// Must match PHONE_LOGIN_EMAIL_DOMAIN on the API (default below). Never shown to the person.
const PHONE_LOGIN_DOMAIN = process.env.NEXT_PUBLIC_PHONE_LOGIN_DOMAIN?.trim().toLowerCase() || "phone.akbet.invalid";
export const phoneLoginEmail = (e164: string): string => `${e164.replace(/^\+/, "")}@${PHONE_LOGIN_DOMAIN}`;

// What the person typed on the login screen (email or phone) -> the email Firebase expects. null = not usable.
export function loginEmailFor(input: string): string | null {
  const t = input.trim();
  if (t.includes("@")) return t;
  const p = normalizePhone(t);
  return p ? phoneLoginEmail(p) : null;
}

export interface ApiFail { code: string; status: number; message: string }

async function post<T>(path: string, body: object): Promise<T> {
  if (!API_BASE_URL) throw { code: "NETWORK", status: 0, message: "API is not configured" } as ApiFail;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20_000);
  let res: Response;
  try {
    res = await fetch(API_BASE_URL + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
  } catch {
    throw { code: "NETWORK", status: 0, message: "No connection" } as ApiFail;
  } finally {
    clearTimeout(timer);
  }
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const issue = Array.isArray(data?.issues) && data.issues[0]?.message ? String(data.issues[0].message) : "";
    throw { code: String(data?.code ?? (res.status === 400 ? "INVALID" : "HTTP_" + res.status)), status: res.status, message: issue || String(data?.error ?? "Request failed") } as ApiFail;
  }
  return data as T;
}

export type Method = "telegram" | "email";

export interface RegisterStartBody { method: Method; phone?: string; email?: string; password: string; fullName?: string; promptCode: string }
export interface RegisterStartRes { method: Method; challengeId: string; deepLink?: string; expiresInSec: number }
export interface RegisterVerifyRes { ok: true; customToken: string; user: { id: string; role: string; promptCode?: string | null } }

export const registerStart = (b: RegisterStartBody) => post<RegisterStartRes>("/auth/register/start", b);
export const registerVerify = (b: { challengeId: string; otp: string; password: string }) => post<RegisterVerifyRes>("/auth/register/verify", b);
export const forgotStart = (b: { method: Method; phone?: string; email?: string }) => post<{ ok: true; challengeId: string; expiresInSec: number; message: string }>("/auth/forgot-password/start", b);
export const forgotConfirm = (b: { challengeId: string; otp: string; newPassword: string }) => post<{ ok: true; message: string }>("/auth/forgot-password/confirm", b);

const AM: Record<string, string> = {
  NETWORK: "ኢንተርኔት የለም። ግንኙነትዎን ያረጋግጡ እና እንደገና ይሞክሩ።",
  RATE_LIMITED: "ብዙ ጥያቄዎች ተላኩ። ከጥቂት ደቂቃ በኋላ ይሞክሩ።",
  OTP_RATE_LIMIT: "ብዙ ኮዶች ተጠይቀዋል። ከአንድ ሰዓት በኋላ ይሞክሩ።",
  OTP_INVALID: "ኮዱ ትክክል አይደለም ወይም ጊዜው አልፎበታል። አዲስ ኮድ ይጠይቁ።",
  PROMPT_CODE_REQUIRED: "ለመመዝገብ የAK መጋበዣ ኮድ ያስገቡ። ከነባር ደንበኛ ወይም ከጋባዥዎ ይጠይቁ (ለምሳሌ AK1234567)።",
  PROMPT_CODE_INVALID: "የመጋበዣ ኮዱ ትክክል አይደለም። አረጋግጠው እንደገና ይሞክሩ (ለምሳሌ AK1234567)።",
  PROMPT_CODE_UNAVAILABLE: "ኮዱን አሁን መፍጠር አልተቻለም። ትንሽ ቆይተው ይሞክሩ።",
  FIELD_NOT_ALLOWED: "ይህ መረጃ ሲመዘገቡ ሊቀየር አይችልም።",
  PHONE_TAKEN: "ይህ ስልክ ቁጥር መለያ አለው። ይግቡ ወይም የይለፍ ቃል ይቀይሩ።",
  EMAIL_TAKEN: "ይህ ኢሜይል መለያ አለው። ይግቡ ወይም የይለፍ ቃል ይቀይሩ።",
  TELEGRAM_TAKEN: "ይህ የቴሌግራም መለያ ከሌላ መለያ ጋር ተያይዟል። ይግቡ።",
  TELEGRAM_UNAVAILABLE: "በቴሌግራም መመዝገብ አሁን አይሰራም። በኢሜይል ይሞክሩ።",
  EMAIL_UNAVAILABLE: "ኢሜይል መላክ አልተቻለም። ትንሽ ቆይተው ይሞክሩ።",
  WEAK_PASSWORD: "የይለፍ ቃል ቢያንስ 8 ፊደል ሆኖ ፊደል እና ቁጥር መያዝ አለበት።",
  AUTH_UNAVAILABLE: "አገልግሎቱ ለጊዜው አይሰራም። ትንሽ ቆይተው ይሞክሩ።",
  OTP_UNAVAILABLE: "አገልግሎቱ ለጊዜው አይሰራም። ትንሽ ቆይተው ይሞክሩ።",
  DB_UNAVAILABLE: "አገልግሎቱ እየነቃ ነው። ከጥቂት ሰከንድ በኋላ ይሞክሩ።",
};

// Text to show for a failed call. English uses the server's own message; Amharic maps the known codes.
export function failText(e: any, lang: Lang): string {
  const code = String(e?.code ?? "");
  if (lang === "am" && AM[code]) return AM[code];
  if (code === "NETWORK") return "No internet connection. Check your connection and try again.";
  if (e?.status >= 500 && !e?.code?.endsWith?.("UNAVAILABLE")) return lang === "am" ? "ችግር ተፈጥሯል። እንደገና ይሞክሩ።" : "Something went wrong. Try again in a moment.";
  return String(e?.message || (lang === "am" ? "ችግር ተፈጥሯል። እንደገና ይሞክሩ።" : "Something went wrong. Try again in a moment."));
}
