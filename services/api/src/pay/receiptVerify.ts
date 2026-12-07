import type { PoolClient } from "pg";
import { pool, withTx, HttpError } from "../db.js";
import { getAutoReleaseMaxEtb, normalizeTxRef } from "./sms.js";
import { VERIFIER_PROVIDER, accountSuffix8, isVerifierEnabled, last4, requireReceiver, verifyReceipt } from "./verifier.js";
import { normalizeMethodKind } from "./methods.js";

type ReleaseFn = (c: PoolClient, d: any, opts: any) => Promise<unknown>;

const sameAmount = (a: number | null, b: number) => a !== null && Math.abs(a - b) < 0.01;

// true = matches, false = mismatch, null = cannot tell (receiver not shown by provider)
function receiverMatches(receiver: string | null, accounts: string[]): boolean | null {
  const got = last4(receiver);
  if (!got) return null;
  const want = accounts.map((a) => last4(a)).filter(Boolean);
  if (!want.length) return null;
  return want.includes(got);
}

// Deposit: called AFTER the deposit row is committed. The network call happens outside any DB transaction.
export async function verifyDepositReceipt(depositId: string, release: ReleaseFn) {
  if (!isVerifierEnabled()) {
    console.info(JSON.stringify({
      severity: "INFO",
      message: "Receipt verifier is OFF: set VERIFIER_PROVIDER=verifyet and VERIFY_ET_API_KEY on the server",
      depositId,
    }));
    return null;
  }
  const dq = await pool.query("select * from deposit_requests where id = $1", [depositId]);
  const d = dq.rows[0];
  if (!d || d.status !== "pending" || d.is_simulated) return null;

  const mq = await pool.query(
    "select kind, account_number from agent_methods where agent_id = $1 and active",
    [d.agent_id],
  );
  const sameKind = mq.rows.filter((m) => String(m.kind).toLowerCase() === String(d.method).toLowerCase());
  const accounts = (sameKind.length ? sameKind : mq.rows).map((m) => String(m.account_number));

  // Older CBE "FT" references can only be looked up together with the receiver's account (last 8 digits).
  const kind = normalizeMethodKind(d.method) ?? String(d.method);
  const suffixes = kind === "cbe"
    ? [...new Set(accounts.map((a) => accountSuffix8(a)).filter((x): x is string => !!x))].slice(0, 3)
    : [];
  const ref = d.bank_tx_ref ?? d.reference;
  const res = await (async () => {
    let r = await verifyReceipt(kind, ref, suffixes[0] ? `${d.id}:${suffixes[0]}` : d.id, suffixes[0] ? { accountSuffix: suffixes[0] } : undefined);
    for (const sfx of suffixes.slice(1)) {
      if (r.outcome === "verified") break;
      r = await verifyReceipt(kind, ref, `${d.id}:${sfx}`, { accountSuffix: sfx });
    }
    return r;
  })();
  console.info(JSON.stringify({
    severity: "INFO",
    message: "Receipt verification result",
    depositId,
    method: d.method,
    outcome: res.outcome,
    error: res.outcome === "error" ? res.error : undefined,
  }));

  return withTx(async (c) => {
    const lq = await c.query("select * from deposit_requests where id = $1 for update", [depositId]);
    const cur = lq.rows[0];
    if (!cur || cur.status !== "pending") {
      return {
        status: cur?.status ?? "pending",
        verificationStatus: cur?.verification_status,
        verificationMethod: cur?.verification_method,
      };
    }
    const amount = Number(cur.amount);

    const mark = async (code: string, verified: boolean) => {
      console.info(JSON.stringify({ severity: "INFO", message: "Deposit left pending", depositId, verificationStatus: code }));
      await c.query(
        `update deposit_requests
         set verification_status = $2,
             verification_method = case when $3 then 'auto_receipt_url' else verification_method end,
             verifier_provider = $4,
             verifier_response = $5,
             verifier_checked_at = now(),
             verifier_attempts = verifier_attempts + 1
         where id = $1`,
        [
          depositId,
          code,
          verified,
          VERIFIER_PROVIDER,
          JSON.stringify(res.outcome === "error" ? { error: res.error } : res.raw ?? null),
        ],
      );
      return {
        status: "pending",
        verificationStatus: code,
        verificationMethod: verified ? "auto_receipt_url" : cur.verification_method,
      };
    };
    const alert = (type: string, details: object) =>
      c.query("insert into fraud_alerts(type, user_id, details) values ($1,$2,$3)", [
        type,
        cur.customer_id,
        JSON.stringify({ depositId, ...details }),
      ]);

    if (res.outcome === "error") return mark("VERIFIER_UNAVAILABLE", false);
    if (res.outcome === "not_found") {
      await alert("receipt_not_found", { reference: cur.bank_tx_ref });
      return mark("RECEIPT_NOT_FOUND", false);
    }

    if (!sameAmount(res.amount, amount)) {
      await alert("receipt_amount_mismatch", { claimed: amount, receipt: res.amount });
      return mark("RECEIPT_AMOUNT_MISMATCH", false);
    }
    let rm = receiverMatches(res.receiverAccount, accounts);
    if (rm === null && res.receiverConfirmedByLookup) rm = true; // receipt was fetched with the agent's own account
    if (rm === false) {
      await alert("receipt_receiver_mismatch", { receiver: res.receiverAccount });
      return mark("RECEIPT_RECEIVER_MISMATCH", false);
    }
    if (rm === null && requireReceiver()) return mark("RECEIPT_VERIFIED_NEEDS_REVIEW", true);
    if (amount > getAutoReleaseMaxEtb()) return mark("RECEIPT_VERIFIED_OVER_CAP", true);

    await c.query("savepoint rel");
    try {
      await release(c, cur, {
        actorId: cur.agent_id,
        actorRole: "system_auto_receipt",
        verificationMethod: "auto_receipt_url",
        verificationStatus: "AUTO_APPROVED_RECEIPT",
        autoVerified: true,
      });
      await c.query("release savepoint rel");
      await c.query(
        `update deposit_requests
         set verifier_provider = $2, verifier_response = $3, verifier_checked_at = now(),
             verifier_attempts = verifier_attempts + 1
         where id = $1`,
        [depositId, VERIFIER_PROVIDER, JSON.stringify(res.raw ?? null)],
      );
      return { status: "approved", verificationStatus: "AUTO_APPROVED_RECEIPT", verificationMethod: "auto_receipt_url" };
    } catch {
      // e.g. agent float too low or customer wallet locked: keep pending for manual approval
      await c.query("rollback to savepoint rel");
      return mark("RECEIPT_VERIFIED", true);
    }
  });
}

// Withdrawal: before an agent is credited, confirm the agent really sent the money to the customer.
// Enforced only when VERIFIER_ENFORCE_PAYOUT=true. Admins are not blocked.
export async function assertPayoutReceipt(actor: { id: string; role: string }, withdrawalId: string, payoutRef?: string) {
  if (!isVerifierEnabled() || process.env.VERIFIER_ENFORCE_PAYOUT?.trim().toLowerCase() !== "true") return;
  if (actor.role !== "agent") return;

  const q = await pool.query("select * from withdraw_requests where id = $1", [withdrawalId]);
  const w = q.rows[0];
  if (!w || w.status !== "pending" || w.agent_id !== actor.id) return; // the main flow returns the proper error

  const ref = normalizeTxRef(payoutRef ?? "");
  if (ref.length < 4) {
    throw new HttpError(400, "Enter the transfer receipt number you sent to the customer", "PAYOUT_REF_REQUIRED");
  }

  const reused = await pool.query(
    `select 1 from withdraw_requests
       where id <> $2 and status = 'paid'
         and upper(regexp_replace(coalesce(payout_ref,''), '[^A-Za-z0-9]', '', 'g')) = $1
     union all
     select 1 from deposit_requests where upper(trim(bank_tx_ref)) = $1
     limit 1`,
    [ref, withdrawalId],
  );
  if (reused.rowCount) throw new HttpError(409, "This receipt number was already used", "PAYOUT_REF_REUSED");

  const payKind = normalizeMethodKind(w.method) ?? String(w.method);
  const payoutSfx = payKind === "cbe" ? accountSuffix8(String(w.account_number)) : null;
  const res = await verifyReceipt(
    payKind,
    ref,
    payoutSfx ? `wd:${withdrawalId}:${payoutSfx}` : "wd:" + withdrawalId,
    payoutSfx ? { accountSuffix: payoutSfx } : undefined,
  );
  const store = (status: string, raw: unknown) =>
    pool.query("update withdraw_requests set payout_verifier_status = $2, payout_verifier_response = $3 where id = $1", [
      withdrawalId,
      status,
      JSON.stringify(raw ?? null),
    ]);

  if (res.outcome === "error") {
    await store("VERIFIER_UNAVAILABLE", { error: res.error });
    throw new HttpError(503, "Receipt check is unavailable right now. Try again shortly or ask an admin.", "VERIFIER_UNAVAILABLE");
  }
  if (res.outcome === "not_found") {
    await store("RECEIPT_NOT_FOUND", res.raw);
    throw new HttpError(400, "That receipt number was not found at the bank", "PAYOUT_RECEIPT_NOT_FOUND");
  }
  if (!sameAmount(res.amount, Number(w.amount))) {
    await store("RECEIPT_AMOUNT_MISMATCH", res.raw);
    throw new HttpError(400, "Receipt amount does not match this withdrawal", "PAYOUT_AMOUNT_MISMATCH");
  }
  let payRm = receiverMatches(res.receiverAccount, [String(w.account_number)]);
  if (payRm === null && res.receiverConfirmedByLookup) payRm = true;
  if (payRm !== true) {
    await store("RECEIPT_RECEIVER_UNCONFIRMED", res.raw);
    throw new HttpError(400, "Receipt receiver does not match the customer's account", "PAYOUT_RECEIVER_MISMATCH");
  }
  await store("VERIFIED", res.raw);
}
