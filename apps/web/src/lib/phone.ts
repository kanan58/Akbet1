// Ethiopian mobile numbers. Accepts 0912345678, 912345678, 251912345678, +251 91 234 5678, 07..., and returns +251912345678.
// Returns null when the value is not an Ethiopian mobile number (09... or 07...).
export function normalizeEthiopianPhone(raw: string): string | null {
  const s = String(raw ?? "").replace(/[\s\-().]/g, "");
  const m = /^(?:\+?251|0)?([79]\d{8})$/.exec(s);
  return m ? `+251${m[1]}` : null;
}

// Phone typed at registration, kept on this device until the email is confirmed, then saved to the account.
export const PENDING_PHONE_KEY = "akbet_pending_phone";
export const normalizePhone = normalizeEthiopianPhone;
