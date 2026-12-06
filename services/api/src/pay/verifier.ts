export type VerifierResult =
  | { outcome: "verified"; amount: number | null; receiverAccount: string | null; senderName: string | null; raw: unknown }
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

const firstString = (...vals: unknown[]): string | null => {
  for (const v of vals) if (typeof v === "string" && v.trim()) return v.trim();
  return null;
};

export async function verifyReceipt(method: string, reference: string, idempotencyKey: string): Promise<VerifierResult> {
  const bank = BANK_CODES[String(method ?? "").trim().toLowerCase()];
  if (!bank) return { outcome: "error", error: `Bank "${method}" is not supported by the verifier` };

  const key = process.env.VERIFY_ET_API_KEY?.trim();
  if (!key) return { outcome: "error", error: "Verifier API key missing" };

  const waitMs = Math.min(20000, Math.max(1000, Number(process.env.VERIFIER_WAIT_MS) || 5000));
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), waitMs + 4000);
  try {
    const res = await fetch(`https://verify.et/api/verify?waitMs=${waitMs}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": key, "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ bank, reference }),
      signal: ctl.signal,
    });
    const text = await res.text();
    let j: any = null;
    try {
      j = JSON.parse(text);
    } catch {
      /* not json */
    }

    if ([400, 404, 422].includes(res.status)) return { outcome: "not_found", raw: j ?? text.slice(0, 500) };
    if (!res.ok) return { outcome: "error", error: `Verifier HTTP ${res.status}` };

    const status = String(j?.status ?? "").toLowerCase();
    if (j?.verified === true || status === "verified" || status === "success") {
      const data = j?.data ?? j;
      const amt = Number(data?.amount);
      return {
        outcome: "verified",
        amount: Number.isFinite(amt) ? amt : null,
        receiverAccount: firstString(
          data?.receiverAccount,
          data?.receiver_account,
          data?.receiver?.account,
          data?.receiver?.accountNumber,
          data?.recipientAccount,
          data?.receiver,
          data?.recipient,
        ),
        senderName: firstString(data?.senderName, data?.sender),
        raw: j,
      };
    }
    if (["not_found", "failed", "invalid", "rejected"].includes(status)) return { outcome: "not_found", raw: j };
    return { outcome: "error", error: `Verifier returned status "${status || "unknown"}"` };
  } catch (e: any) {
    return {
      outcome: "error",
      error: String(e?.name === "AbortError" ? "Verifier timed out" : e?.message ?? e).slice(0, 200),
    };
  } finally {
    clearTimeout(timer);
  }
}
