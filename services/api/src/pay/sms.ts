import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export const DEFAULT_AUTO_RELEASE_MAX_ETB = 5000;

export function getAutoReleaseMaxEtb(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.AUTO_RELEASE_MAX_ETB);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_AUTO_RELEASE_MAX_ETB;
}

export function normalizeTxRef(raw: string): string {
  return String(raw ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function isFakeReceiptReason(reason: string, reasonCode?: string): boolean {
  if (reasonCode === "fake_receipt") return true;
  return /fake[_\s-]*(receipt|slip)|forged|tampered|edited[_\s]*slip|photoshop/i.test(String(reason ?? ""));
}

export interface ParsedBankSms {
  bankName: string;
  txRef: string;
  amount: number;
  receiverAccount: string | null;
}

export function detectBankName(rawText: string, hint?: string): string {
  if (hint && hint.trim()) return hint.trim();
  const s = rawText.toLowerCase();
  if (/\btelebirr\b|ethio\s*telecom/.test(s)) return "Telebirr";
  if (/\bcbe\b|commercial\s+bank\s+of\s+ethiopia|apps\.cbe\.com\.et/.test(s)) return "CBE";
  if (/\bawash\b/.test(s)) return "Awash";
  if (/\bsiinqee\b|\bsinqe\b/.test(s)) return "Siinqee";
  if (/\bdashen\b/.test(s)) return "Dashen";
  if (/\babyssinia\b|\bboa\b/.test(s)) return "Abyssinia";
  return "Other";
}

export function parseBankSms(
  rawText: string,
  hint?: { bankName?: string; txRef?: string; amount?: number; receiverAccount?: string },
): ParsedBankSms | null {
  const text = String(rawText ?? "").trim();
  const bankName = detectBankName(text, hint?.bankName);

  let amount = hint?.amount && Number.isFinite(hint.amount) && hint.amount > 0 ? Math.round(hint.amount * 100) / 100 : 0;
  if (!amount) {
    const mAmt =
      text.match(/(?:ETB|Birr)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i) ??
      text.match(/([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:ETB|Birr)\b/i) ??
      text.match(/credited\s+with\s+([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i);
    if (mAmt) {
      const parsed = Number(mAmt[1].replace(/,/g, ""));
      if (Number.isFinite(parsed) && parsed > 0) amount = Math.round(parsed * 100) / 100;
    }
  }

  let txRef = hint?.txRef ? normalizeTxRef(hint.txRef) : "";
  if (!txRef) {
    const mRef =
      text.match(/(?:\?id=|Ref(?:erence)?\s*(?:No\.?|ID|#)?\s*[:#]?|Transaction\s*(?:ID|No\.?|Number|Ref)?\s*[:#]?|Txn\s*(?:ID|Ref)?\s*[:#]?|Receipt\s*(?:No\.?|Number|#)?\s*[:#]?)\s*([A-Z0-9-]{4,40})/i) ??
      text.match(/\b(FT[A-Z0-9]{6,20})\b/i);
    if (mRef) txRef = normalizeTxRef(mRef[1]);
  }

  let receiverAccount = hint?.receiverAccount?.trim() || null;
  if (!receiverAccount) {
    const mAcc = text.match(/(?:to\s+(?:account|acct|wallet)?\s*|credited\s+to\s+)([0-9*X+]{4,20})/i);
    if (mAcc) receiverAccount = mAcc[1];
  }

  if (!txRef || txRef.length < 4 || !(amount > 0)) return null;
  return { bankName, txRef, amount, receiverAccount };
}

function sha256Buf(v: string | Buffer): Buffer {
  return createHash("sha256").update(v).digest();
}

export function verifySmsWebhookAuth(params: {
  rawBody: string | Buffer;
  signatureHeader?: string;
  secretHeader?: string;
  secret?: string;
}): { ok: true } | { ok: false; status: number; error: string } {
  const secret = params.secret?.trim();
  if (!secret) {
    return { ok: false, status: 503, error: "SMS webhook secret not configured" };
  }

  const sig = params.signatureHeader?.trim();
  if (sig) {
    const cleanSig = sig.replace(/^sha256=/i, "").toLowerCase();
    const expectedHex = createHmac("sha256", secret).update(params.rawBody).digest("hex");
    const a = Buffer.from(cleanSig, "utf8");
    const b = Buffer.from(expectedHex, "utf8");
    if (a.length === b.length && timingSafeEqual(a, b)) return { ok: true };
  }

  const shared = params.secretHeader?.trim();
  if (shared) {
    if (timingSafeEqual(sha256Buf(shared), sha256Buf(secret))) return { ok: true };
  }

  return { ok: false, status: 401, error: "Invalid webhook signature" };
}

export function hashPin(pin: string): string {
  const clean = pin.trim();
  if (!/^\d{4,8}$/.test(clean)) throw new Error("PIN must be 4 to 8 digits");
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(clean, salt, 32).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPin(pin: string, stored: string): boolean {
  const clean = String(pin ?? "").trim();
  const [salt, hex] = String(stored ?? "").split(":");
  if (!salt || !hex || !/^\d{4,8}$/.test(clean)) return false;
  const expected = Buffer.from(hex, "hex");
  const actual = scryptSync(clean, salt, 32);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function receiptVerifyUrl(method: string, txRef: string): string | null {
  const norm = normalizeTxRef(txRef);
  if (!norm || norm.length < 4) return null;
  const m = method.trim().toLowerCase();
  if (m === "cbe" || norm.startsWith("FT")) {
    return `https://apps.cbe.com.et:100/?id=${encodeURIComponent(norm)}`;
  }
  if (m === "telebirr") {
    return `https://transactioninfo.ethiotelecom.et/receipt/${encodeURIComponent(norm)}`;
  }
  return null;
}
