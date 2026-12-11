import { normalizeEthiopianPhone } from "../phone.js";

// Phone-only accounts have no email, but Firebase email/password sign-in needs one. They get a private, non-deliverable
// login email derived from the phone number (".invalid" is a reserved TLD, so no real mailbox can ever exist there).
// It is never stored in users.email and never shown to the person.
export const PHONE_LOGIN_DOMAIN = process.env.PHONE_LOGIN_EMAIL_DOMAIN?.trim().toLowerCase() || "phone.akbet.invalid";

export const phoneLoginEmail = (e164: string): string => `${e164.replace(/^\+/, "")}@${PHONE_LOGIN_DOMAIN}`;
export const isPhoneLoginEmail = (email: string): boolean => email.trim().toLowerCase().endsWith(`@${PHONE_LOGIN_DOMAIN}`);

// Typed phone -> E.164 (+251...). Only Ethiopian mobile numbers are accepted, the same rule the database trigger
// on users.phone enforces (migration 011). Returns null when the number is not acceptable.
export const toE164 = (raw: string): string | null => normalizeEthiopianPhone(raw);

// Same rule as the web form (apps/web/src/lib/authErrors.ts): 8+ characters with at least one letter and one digit.
export const passwordOk = (pw: string): boolean => pw.length >= 8 && pw.length <= 128 && /\p{L}/u.test(pw) && /\d/.test(pw);
export const PASSWORD_MESSAGE = "Password must be at least 8 characters and include a letter and a number.";
