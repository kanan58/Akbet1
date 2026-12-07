export type VerifierResult =
  | {
      outcome: "verified";
      amount: number | null;
      receiverAccount: string | null;
      senderName: string | null;
      // true when the receipt was fetched using the receiver's account (needed by older CBE references)
      receiverConfirmedByLookup: boolean;
      raw: unknown;
    }
  | { outcome: "not_found"; raw: unknown }
  | { outcome: "error"; error: string };

export const VERIFIER_PROVIDER = "verify.et";

// Bank codes sent to Verify.ET. "cbe" and "telebirr" are confirmed by their docs;
// check the others against https://verify.et before relying on them.
const BANK_CODES: Record<string, string> = {
  cbe: "cbe",
  telebirr: "telebirr",
  awash: "awash",
  dashen: "dashen",
  abyssinia: "boa",
  boa: "boa",
  siinqee: "siinqee",
  mpesa: "mpesa",
};

export function isVerifierEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.VERIFIER_PROVIDER?.trim().toLowerCase() === "verifyet" && !!env.VERIFY_ET_API_KEY?.trim();
}

export function requireReceiver(env: Record<string, string | undefined> = process.env): boolean {
  return env.VERIFIER_REQUIRE_RECEIVER?.trim().toLowerCase() !== "false";
}

export function last4(v?: string | null): string | null {
  const d = String(v ?? "").replace(/\D/g, "");
  return d.length >= 4 ? d.slice(-4) : null;
}

// Last 8 digits of an account number, used by Verify.ET for older CBE "FT" references.
export function accountSuffix8(v?: string | null): string | null {
  const d = String(v ?? "").replace(/\D/g, "");
  return d.length >= 8 ? d.slice(-8) : null;
}

const firstString = (...vals: unknown[]): string | null => {
  for (const v of vals) if (typeof v === "string" && v.trim()) return v.trim();
  return null;
};

const toAmount = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim()) {
    const n = Number(v.replace(/[^0-9.\-]/g, ""));
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

const pick = (o: any, keys: string[]): unknown => {
  for (const k of keys) if (o && o[k] !== undefined && o[k] !== null && o[k] !== "") return o[k];
  return undefined;
};

const asText = (v: unknown): string | null => {
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "number") return String(v);
  if (v && typeof v === "object") {
    const o = v as any;
    return firstString(o.account, o.accountNumber, o.account_number, o.number, o.name);
  }
  return null;
};

export async function verifyReceipt(
  method: string,
  reference: string,
  idempotencyKey: string,
  extra?: { accountSuffix?: string },
): Promise<VerifierResult> {
  const bank = BANK_CODES[String(method ?? "").trim().toLowerCase()];
  if (!bank) return { outcome: "error", error: `Bank "${method}" is not supported by the verifier` };

  const key = process.env.VERIFY_ET_API_KEY?.trim();
  if (!key) return { outcome: "error", error: "Verifier API key missing" };

  const waitMs = Math.min(20000, Math.max(1000, Number(process.env.VERIFIER_WAIT_MS) || 5000));
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), waitMs + 4000);
  const body: Record<string, string> = { bank, reference };
  if (extra?.accountSuffix) body.accountSuffix = extra.accountSuffix;

  try {
    const res = await fetch(`https://verify.et/api/verify?waitMs=${waitMs}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": key, "Idempotency-Key": idempotencyKey },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    const text = await res.text();
    let j: any = null;
    try {
      j = JSON.parse(text);
    } catch {
      /* not json */
    }

    const msg = String(j?.message ?? j?.error ?? "");
    const status = String(j?.status ?? "").toLowerCase();
    const okResponse = res.ok && j?.success !== false;

    if (!okResponse) {
      // Provider needs more input (for example the receiver's account): a setup problem, not a fake receipt.
      if (/account|suffix/i.test(msg) && /need|require|send|provide/i.test(msg)) {
        return { outcome: "error", error: msg.slice(0, 200) };
      }
      if (res.status === 404 || /not found|no transaction|no record|invalid reference|could not find/i.test(msg)) {
        return { outcome: "not_found", raw: j ?? text.slice(0, 500) };
      }
      return { outcome: "error", error: (msg || `Verifier HTTP ${res.status}`).slice(0, 200) };
    }

    const raw = j?.data;
    if (Array.isArray(raw) && raw.length === 0) return { outcome: "not_found", raw: j };

    const verified = j?.success === true || j?.verified === true || status === "verified" || status === "success";
    if (verified) {
      const data = Array.isArray(raw) ? raw[0] : raw && typeof raw === "object" ? raw : j;
      return {
        outcome: "verified",
        amount: toAmount(pick(data, ["amount", "transferredAmount", "transactionAmount", "paidAmount", "transferAmount"])),
        receiverAccount: asText(
          pick(data, [
            "receiverAccount", "receiver_account", "receiverAccountNumber", "creditAccount",
            "creditedAccount", "recipientAccount", "receiver", "recipient",
          ]),
        ),
        senderName: firstString(data?.senderName, data?.sender, data?.payer, data?.payerName),
        receiverConfirmedByLookup: !!extra?.accountSuffix,
        raw: j,
      };
    }
    if (["not_found", "failed", "invalid", "rejected"].includes(status)) return { outcome: "not_found", raw: j };
    return { outcome: "error", error: `Verifier returned an unrecognised reply${status ? ` (${status})` : ""}` };
  } catch (e: any) {
    return {
      outcome: "error",
      error: String(e?.name === "AbortError" ? "Verifier timed out" : e?.message ?? e).slice(0, 200),
    };
  } finally {
    clearTimeout(timer);
  }
}
