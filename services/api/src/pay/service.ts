import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { getStorage } from "firebase-admin/storage";
import { assertCanPlay, assertDepositAllowed } from "../rg/rg.js";
import { pool, withDbRetry, withTx, HttpError } from "../db.js";
import { ensureFirebaseAdmin } from "../firebaseAdmin.js";
import { logAdminAudit } from "../audit.js";
import { agentCycleLockedError, applyDepositIncrementInTx, assertAgentCycleOpenInTx, isAgentCycleLocked } from "../agentCycle/cycle.js";
import { getAppEnv, isSimulationMode } from "../mode.js";
import {
  getAutoReleaseMaxEtb,
  hashPin,
  isFakeReceiptReason,
  normalizeTxRef,
  parseBankSms,
  receiptVerifyUrl,
  verifyPin,
} from "./sms.js";
import { verifyDepositReceipt, assertPayoutReceipt } from "./receiptVerify.js";

const ALLOWED_SLIP_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const REAUTH_WINDOW_SECONDS = 20 * 60;

export interface PayActor {
  id: string;
  role: string;
  authTime?: number;
}

const bucket = () => {
  ensureFirebaseAdmin();
  const configured = process.env.STORAGE_BUCKET?.trim();
  return configured ? getStorage().bucket(configured) : getStorage().bucket();
};

async function limits(c: any): Promise<Record<string, number>> {
  const r = await c.query("select key, value from risk_limits");
  return Object.fromEntries(r.rows.map((x: any) => [x.key, Number(x.value)]));
}

async function lockWallets(c: PoolClient, ids: string[]) {
  const uniqueIds = [...new Set(ids)].sort();
  const r = await c.query(
    "select user_id, balance, bonus_balance, bonus_wagering_remaining from wallets where user_id = any($1::uuid[]) order by user_id for update",
    [uniqueIds],
  );
  return Object.fromEntries(
    r.rows.map((x) => [
      x.user_id,
      {
        balance: Number(x.balance),
        bonusBalance: Number(x.bonus_balance ?? 0),
        wageringRemaining: Number(x.bonus_wagering_remaining ?? 0),
      },
    ]),
  ) as Record<string, { balance: number; bonusBalance: number; wageringRemaining: number }>;
}

const addToWallet = (c: PoolClient, id: string, delta: number) =>
  c.query("update wallets set balance = balance + $2 where user_id = $1", [id, delta]);

async function ledger(c: PoolClient, p: { from: string | null; to: string | null; amount: number; type: string; ref: string; key: string; by: string }) {
  await c.query(
    `insert into ledger(from_user, to_user, amount, type, ref_id, idempotency_key, created_by)
     values ($1,$2,$3,$4,$5,$6,$7)`, [p.from, p.to, p.amount, p.type, p.ref, p.key, p.by]);
}

const audit = (c: PoolClient, actor: string, action: string, details: object) =>
  c.query("insert into audit_log(actor, action, details) values ($1,$2,$3)", [actor, action, JSON.stringify(details)]);

function assertStaffOrAssignedAgent(actor: PayActor, assignedAgentId: string, label: string) {
  if (actor.role === "super_admin" || actor.role === "sub_admin") return;
  if (actor.role === "agent" && assignedAgentId === actor.id) return;
  throw new HttpError(403, `Not allowed to manage this ${label}`);
}

export async function releaseDepositCoinsInTx(
  c: PoolClient,
  d: any,
  opts: {
    actorId: string;
    actorRole: string;
    verificationMethod: "auto_sms" | "auto_receipt_url" | "manual_agent" | "simulated";
    verificationStatus: string;
    autoVerified?: boolean;
  },
) {
  // 50,000-coin cycle: lock the agent's cycle row first and refuse (409) if the agent is locked. Nothing is moved yet.
  await assertAgentCycleOpenInTx(c, d.agent_id);
  const cust = await c.query("select status, wallet_locked from users where id = $1 for update", [d.customer_id]);
  if (!cust.rowCount || cust.rows[0].status !== "active") {
    throw new HttpError(403, "Customer account is not active");
  }
  if (cust.rows[0].wallet_locked) {
    throw new HttpError(403, "Customer wallet is locked for security review");
  }
  const amount = Number(d.amount);
  const w = await lockWallets(c, [d.agent_id, d.customer_id]);
  const agentBal = w[d.agent_id]?.balance ?? 0;
  const custBal = w[d.customer_id]?.balance ?? 0;
  if (agentBal < amount) {
    throw new HttpError(400, "Agent float is insufficient for this deposit");
  }

  await addToWallet(c, d.agent_id, -amount);
  await addToWallet(c, d.customer_id, amount);
  await ledger(c, { from: d.agent_id, to: d.customer_id, amount, type: "deposit", ref: d.id, key: "dep:" + d.id, by: opts.actorId });
  // 5% coin increment toward the agent's 50,000-coin cycle, in this same transaction (increment, 40k alert, 50k lock, history log)
  const cycle = await applyDepositIncrementInTx(c, {
    agentId: d.agent_id,
    customerId: d.customer_id,
    source: "deposit_requests",
    depositId: d.id,
    depositAmount: d.amount,
    actorId: opts.actorId,
  });
  await c.query(
    `update deposit_requests
     set status = 'approved',
         decided_by = $2,
         decided_at = now(),
         verification_method = $3,
         verification_status = $4,
         auto_verified_at = case when $5 then coalesce(auto_verified_at, now()) else auto_verified_at end
     where id = $1`,
    [d.id, opts.actorId, opts.verificationMethod, opts.verificationStatus, !!opts.autoVerified],
  );
  await audit(c, opts.actorId, opts.autoVerified ? "deposit_auto_approved" : "deposit_approved", {
    id: d.id,
    amount,
    customer: d.customer_id,
    verificationMethod: opts.verificationMethod,
    verificationStatus: opts.verificationStatus,
  });
  await logAdminAudit(c, {
    actorId: opts.actorId,
    actorRole: opts.actorRole,
    action: opts.autoVerified ? "deposit_auto_approved" : "deposit_approved",
    targetId: d.id,
    beforeState: { status: d.status, agentBalance: agentBal, customerBalance: custBal },
    afterState: {
      status: "approved",
      amount,
      customerId: d.customer_id,
      verificationMethod: opts.verificationMethod,
      verificationStatus: opts.verificationStatus,
      agentBalance: agentBal - amount,
      customerBalance: custBal + amount,
      cycleNo: cycle.cycleNo,
      cycleIncrement: cycle.incrementAmount,
      cycleAccumulated: cycle.cycleAfter,
    },
  });
  return {
    status: "approved" as const,
    agentBalance: agentBal - amount,
    customerBalance: custBal + amount,
    cycle: {
      cycleNo: cycle.cycleNo,
      incrementAmount: cycle.incrementAmount,
      cycleAccumulated: cycle.cycleAfter,
      remainingTo50k: cycle.remainingTo50k,
      alert40kTriggered: cycle.alert40kTriggered,
      alert40kJustTriggered: cycle.alert40kJustTriggered,
      isLocked50k: cycle.isLocked50k,
      lockedJustNow: cycle.lockedJustNow,
    },
  };
}

async function tryAutoReleaseDepositInTx(c: PoolClient, depositId: string) {
  const dq = await c.query("select * from deposit_requests where id = $1 for update", [depositId]);
  if (!dq.rowCount || dq.rows[0].status !== "pending") return null;
  const d = dq.rows[0];
  const normRef = normalizeTxRef(d.bank_tx_ref ?? d.reference);
  const amount = Number(d.amount);

  const smsQ = await c.query(
    `select * from bank_incoming_sms
     where upper(trim(tx_ref)) = $1
       and amount = $2
       and matched_deposit_id is null
       and (agent_id is null or agent_id = $3)
     order by received_at asc
     limit 1
     for update`,
    [normRef, amount, d.agent_id],
  );
  if (!smsQ.rowCount) {
    return { matched: false, autoReleased: false, verificationStatus: d.verification_status as string };
  }

  const sms = smsQ.rows[0];
  await c.query("update bank_incoming_sms set matched_deposit_id = $2 where id = $1", [sms.id, d.id]);

  const cap = getAutoReleaseMaxEtb();
  if (amount > cap) {
    await c.query(
      `update deposit_requests
       set verification_method = 'auto_sms',
           verification_status = 'SMS_MATCHED_OVER_CAP',
           auto_verified_at = now()
       where id = $1`,
      [d.id],
    );
    return { matched: true, autoReleased: false, verificationStatus: "SMS_MATCHED_OVER_CAP" };
  }

  // a locked agent (50,000-coin cycle) never auto-releases: the deposit stays pending until a Super Admin settles the cycle
  if (await isAgentCycleLocked(c, d.agent_id)) {
    await c.query(
      `update deposit_requests
       set verification_method = 'auto_sms',
           verification_status = 'SMS_MATCHED',
           auto_verified_at = now()
       where id = $1`,
      [d.id],
    );
    return { matched: true, autoReleased: false, verificationStatus: "SMS_MATCHED" };
  }

  const w = await lockWallets(c, [d.agent_id]);
  if ((w[d.agent_id]?.balance ?? 0) < amount) {
    await c.query(
      `update deposit_requests
       set verification_method = 'auto_sms',
           verification_status = 'SMS_MATCHED',
           auto_verified_at = now()
       where id = $1`,
      [d.id],
    );
    return { matched: true, autoReleased: false, verificationStatus: "SMS_MATCHED" };
  }

  await releaseDepositCoinsInTx(c, d, {
    actorId: d.agent_id,
    actorRole: "system_auto_sms",
    verificationMethod: "auto_sms",
    verificationStatus: "AUTO_APPROVED",
    autoVerified: true,
  });
  return { matched: true, autoReleased: true, verificationStatus: "AUTO_APPROVED" };
}

// ---------------- wallet summary ----------------
export async function getWalletSummary(userId: string) {
  return withDbRetry(async () => {
    const [wQ, uQ, limQ, turnQ] = await Promise.all([
      pool.query("select balance, bonus_balance, bonus_wagering_remaining from wallets where user_id = $1", [userId]),
      pool.query("select wallet_locked, fraud_strikes from users where id = $1", [userId]),
      pool.query("select key, value from risk_limits where key in ('min_withdraw','daily_withdraw_limit','withdraw_turnover_x','min_deposit','max_deposit')"),
      pool.query(
        `select coalesce(sum(amount) filter (where type='bet' and from_user=$1),0)
                  - (select coalesce(sum(l.amount),0) from ledger l join game_rounds g on g.id = l.ref_id
                     where l.type = 'refund' and l.to_user = $1 and g.user_id = $1) bets,
                coalesce(sum(amount) filter (where type='deposit' and to_user=$1),0) deps
         from ledger where from_user = $1 or to_user = $1`,
        [userId],
      ),
    ]);
    const w = wQ.rows[0];
    const u = uQ.rows[0];
    const lim = Object.fromEntries(limQ.rows.map((r) => [r.key, Number(r.value)]));
    const balance = Number(w?.balance ?? 0);
    const bonusBalance = Number(w?.bonus_balance ?? 0);
    const wageringRemaining = Number(w?.bonus_wagering_remaining ?? 0);
    const withdrawableBalance = Math.max(0, Math.round((balance - bonusBalance) * 100) / 100);
    const turnoverX = lim.withdraw_turnover_x ?? 0;
    const neededTurnover = Number(turnQ.rows[0]?.deps ?? 0) * turnoverX;
    const completedBets = Number(turnQ.rows[0]?.bets ?? 0);
    const remainingTurnover = Math.max(0, Math.round((neededTurnover - completedBets) * 100) / 100);

    return {
      balance: w?.balance ?? "0.00",
      bonusBalance: bonusBalance.toFixed(2),
      withdrawableBalance: withdrawableBalance.toFixed(2),
      wageringRemaining: wageringRemaining.toFixed(2),
      walletLocked: !!u?.wallet_locked,
      fraudStrikes: Number(u?.fraud_strikes ?? 0),
      minWithdraw: lim.min_withdraw ?? 100,
      dailyWithdrawLimit: lim.daily_withdraw_limit ?? 50000,
      minDeposit: lim.min_deposit ?? 50,
      maxDeposit: lim.max_deposit ?? 100000,
      withdrawTurnoverX: turnoverX,
      remainingTurnover: remainingTurnover.toFixed(2),
    };
  });
}

// ---------------- deposits ----------------
async function createDepositCore(
  user: { id: string; uid: string },
  b: { agentId: string; amount: number; method: string; reference: string; slipPath?: string; idempotencyKey?: string; simulated?: boolean },
) {
  if (b.slipPath && (!b.slipPath.startsWith(`slips/${user.uid}/`) || b.slipPath.includes(".."))) {
    throw new HttpError(400, "Bad slip path");
  }
  const reference = b.reference.trim().toUpperCase();
  const bankTxRef = normalizeTxRef(reference);
  if (bankTxRef.length < 4) {
    throw new HttpError(400, "Transaction reference must contain at least 4 alphanumeric characters");
  }

  const simulated = b.simulated === true;
  if (simulated && (!isSimulationMode() || getAppEnv() === "production")) {
    throw new HttpError(403, "Simulated deposits are disabled in production", "SIMULATION_DISABLED");
  }

  if (b.idempotencyKey) {
    const existing = await pool.query(
      `select id, status, verification_status, verification_method, is_simulated, bank_tx_ref
       from deposit_requests where customer_id = $1 and idempotency_key = $2`,
      [user.id, b.idempotencyKey],
    );
    if (existing.rowCount) {
      const r = existing.rows[0];
      return {
        id: r.id,
        status: r.status,
        verificationStatus: r.verification_status,
        verificationMethod: r.verification_method,
        isSimulated: !!r.is_simulated,
        bankTxRef: r.bank_tx_ref,
        deduplicated: true,
      };
    }
  }

  // Validate player status, limits, and agent BEFORE downloading any uploaded receipt image into memory.
  await withTx(async (c) => {
    await assertCanPlay(c, user.id);
    await assertDepositAllowed(c, user.id, b.amount);
    const lim = await limits(c);
    if (b.amount < lim.min_deposit || b.amount > lim.max_deposit)
      throw new HttpError(400, `Deposit must be between ${lim.min_deposit} and ${lim.max_deposit}`);
    const agent = await c.query("select 1 from users where id = $1 and role = 'agent' and status = 'active'", [b.agentId]);
    if (!agent.rowCount) throw new HttpError(404, "Agent not available");
    if (await isAgentCycleLocked(c, b.agentId)) throw agentCycleLockedError();
    const pend = await c.query("select count(*)::int n from deposit_requests where customer_id = $1 and status = 'pending'", [user.id]);
    if (pend.rows[0].n >= 3) throw new HttpError(429, "Too many pending deposits. Wait for your agent.");
  });

  let hash: string | null = null;
  if (b.slipPath) {
    const file = bucket().file(b.slipPath);
    const [meta] = await file.getMetadata().catch(() => { throw new HttpError(400, "Slip not uploaded"); });
    const mime = String(meta.contentType ?? "").toLowerCase();
    if (Number(meta.size) > 5 * 1024 * 1024 || !ALLOWED_SLIP_TYPES.has(mime)) {
      throw new HttpError(400, "Slip must be a JPEG, PNG, or WebP image under 5 MB");
    }
    const [buf] = await file.download();
    hash = createHash("sha256").update(buf).digest("hex");
  }

  // Duplicate slip / normalized transaction reference -> block (409 Conflict) and raise alert for sub-admins
  const dup = hash
    ? await pool.query(
      `select id, customer_id from deposit_requests
       where status in ('pending','approved')
         and (receipt_sha256 = $1 or slip_hash = $1 or upper(trim(bank_tx_ref)) = $2 or upper(trim(reference)) = $3)
       limit 1`,
      [hash, bankTxRef, reference],
    )
    : await pool.query(
      `select id, customer_id from deposit_requests
       where status in ('pending','approved')
         and (upper(trim(bank_tx_ref)) = $1 or upper(trim(reference)) = $2)
       limit 1`,
      [bankTxRef, reference],
    );
  if (dup.rowCount) {
    await pool.query(
      "insert into fraud_alerts(type, user_id, details) values ('duplicate_slip',$1,$2)",
      [user.id, JSON.stringify({ reference, bankTxRef, hash, originalRequest: dup.rows[0].id, originalCustomer: dup.rows[0].customer_id })],
    );
    throw new HttpError(409, "This slip or transaction number was already used", "DUPLICATE_RECEIPT_OR_REF");
  }

  return withTx(async (c) => {
    if (b.idempotencyKey) {
      const existing = await c.query(
        `select id, status, verification_status, verification_method, is_simulated, bank_tx_ref
         from deposit_requests where customer_id = $1 and idempotency_key = $2 for update`,
        [user.id, b.idempotencyKey],
      );
      if (existing.rowCount) {
        const r = existing.rows[0];
        return {
          id: r.id,
          status: r.status,
          verificationStatus: r.verification_status,
          verificationMethod: r.verification_method,
          isSimulated: !!r.is_simulated,
          bankTxRef: r.bank_tx_ref,
          deduplicated: true,
        };
      }
    }

    await assertCanPlay(c, user.id);
    await assertDepositAllowed(c, user.id, b.amount);
    const lim = await limits(c);
    if (b.amount < lim.min_deposit || b.amount > lim.max_deposit)
      throw new HttpError(400, `Deposit must be between ${lim.min_deposit} and ${lim.max_deposit}`);
    const agent = await c.query("select 1 from users where id = $1 and role = 'agent' and status = 'active'", [b.agentId]);
    if (!agent.rowCount) throw new HttpError(404, "Agent not available");
    if (await isAgentCycleLocked(c, b.agentId)) throw agentCycleLockedError();
    const pend = await c.query("select count(*)::int n from deposit_requests where customer_id = $1 and status = 'pending'", [user.id]);
    if (pend.rows[0].n >= 3) throw new HttpError(429, "Too many pending deposits. Wait for your agent.");

    const id = randomUUID();
    const initialMethod = simulated ? "simulated" : null;
    const initialStatus = simulated ? "SIMULATED" : "NEEDS_MANUAL_CHECK";

    await c.query(
      `insert into deposit_requests(
         id, customer_id, agent_id, amount, method, reference, bank_tx_ref,
         slip_path, slip_hash, receipt_sha256, verification_method, verification_status,
         is_simulated, idempotency_key
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10,$11,$12,$13)`,
      [id, user.id, b.agentId, b.amount, b.method, reference, bankTxRef, b.slipPath ?? null, hash, initialMethod, initialStatus, simulated, b.idempotencyKey ?? null],
    );

    if (simulated) {
      const cap = getAutoReleaseMaxEtb();
      const w = await lockWallets(c, [b.agentId]);
      if (b.amount <= cap && (w[b.agentId]?.balance ?? 0) >= b.amount) {
        const depRow = (await c.query("select * from deposit_requests where id = $1 for update", [id])).rows[0];
        await releaseDepositCoinsInTx(c, depRow, {
          actorId: b.agentId,
          actorRole: "system_simulated",
          verificationMethod: "simulated",
          verificationStatus: "SIMULATED",
          autoVerified: true,
        });
        return {
          id,
          status: "approved",
          verificationStatus: "SIMULATED",
          verificationMethod: "simulated",
          isSimulated: true,
          bankTxRef,
        };
      }
      return {
        id,
        status: "pending",
        verificationStatus: "SIMULATED",
        verificationMethod: "simulated",
        isSimulated: true,
        bankTxRef,
      };
    }

    const match = await tryAutoReleaseDepositInTx(c, id);
    return {
      id,
      status: match?.autoReleased ? "approved" : "pending",
      verificationStatus: match?.verificationStatus ?? "NEEDS_MANUAL_CHECK",
      verificationMethod: match?.matched ? "auto_sms" : null,
      isSimulated: false,
      bankTxRef,
    };
  }, { duplicateMessage: "This receipt or transaction reference was already submitted" });
}

// Public entry point: saves the deposit, then (if the SMS match did not release it) checks the
// receipt with the verifier (Verify.ET) and releases coins only when everything matches.
export async function createDeposit(
  user: Parameters<typeof createDepositCore>[0],
  b: Parameters<typeof createDepositCore>[1],
) {
  const r: any = await createDepositCore(user, b);
  if (r.status !== "pending" || r.isSimulated || r.deduplicated) return r;
  try {
    const v = await verifyDepositReceipt(r.id, releaseDepositCoinsInTx);
    if (v) {
      return {
        ...r,
        status: v.status,
        verificationStatus: v.verificationStatus ?? r.verificationStatus,
        verificationMethod: v.verificationMethod ?? r.verificationMethod,
      };
    }
  } catch (e: any) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "Receipt verification failed", detail: String(e?.message ?? e).slice(0, 200) }));
  }
  return r;
}

export async function ingestBankSmsWebhook(b: {
  rawText: string;
  bankName?: string;
  txRef?: string;
  amount?: number;
  receiverAccount?: string;
  agentId?: string;
}) {
  const parsed = parseBankSms(b.rawText, {
    bankName: b.bankName,
    txRef: b.txRef,
    amount: b.amount,
    receiverAccount: b.receiverAccount,
  });
  if (!parsed) {
    throw new HttpError(400, "Could not parse bank transaction reference and amount from SMS");
  }

  return withTx(async (c) => {
    const ins = await c.query(
      `insert into bank_incoming_sms(agent_id, bank_name, tx_ref, amount, receiver_account, raw_text)
       values ($1,$2,$3,$4,$5,$6)
       on conflict (tx_ref) do nothing
       returning id`,
      [b.agentId ?? null, parsed.bankName, parsed.txRef, parsed.amount, parsed.receiverAccount, b.rawText],
    );
    if (!ins.rowCount) {
      return { ok: true, duplicate: true, txRef: parsed.txRef, bankName: parsed.bankName, amount: parsed.amount };
    }

    const depQ = await c.query(
      `select id from deposit_requests
       where status = 'pending'
         and upper(trim(coalesce(bank_tx_ref, reference))) = $1
         and amount = $2
         and ($3::uuid is null or agent_id = $3)
       order by created_at asc
       limit 1
       for update`,
      [parsed.txRef, parsed.amount, b.agentId ?? null],
    );
    if (!depQ.rowCount) {
      return {
        ok: true,
        duplicate: false,
        txRef: parsed.txRef,
        bankName: parsed.bankName,
        amount: parsed.amount,
        matchedDepositId: null,
        autoReleased: false,
        verificationStatus: "UNMATCHED_SMS",
      };
    }

    const depId = depQ.rows[0].id as string;
    const match = await tryAutoReleaseDepositInTx(c, depId);
    return {
      ok: true,
      duplicate: false,
      txRef: parsed.txRef,
      bankName: parsed.bankName,
      amount: parsed.amount,
      matchedDepositId: depId,
      autoReleased: !!match?.autoReleased,
      verificationStatus: match?.verificationStatus ?? "SMS_MATCHED",
    };
  });
}

export async function approveDeposit(actor: PayActor, id: string) {
  return withTx(async (c) => {
    const q = await c.query("select * from deposit_requests where id = $1 for update", [id]);
    if (!q.rowCount) throw new HttpError(404, "Request not found");
    const d = q.rows[0];
    assertStaffOrAssignedAgent(actor, d.agent_id, "deposit");
    if (d.status !== "pending") throw new HttpError(400, "Already decided");

    const nextVerificationStatus =
      d.verification_status === "SMS_MATCHED" || d.verification_status === "SMS_MATCHED_OVER_CAP"
        ? d.verification_status
        : d.is_simulated
          ? "SIMULATED"
          : "MANUAL_APPROVED";

    return releaseDepositCoinsInTx(c, d, {
      actorId: actor.id,
      actorRole: actor.role,
      verificationMethod: d.verification_method ?? (d.is_simulated ? "simulated" : "manual_agent"),
      verificationStatus: nextVerificationStatus,
    });
  });
}

export async function rejectDeposit(actor: PayActor, id: string, reason: string, reasonCode?: string) {
  return withTx(async (c) => {
    const q = await c.query("select * from deposit_requests where id = $1 for update", [id]);
    if (!q.rowCount) throw new HttpError(404, "Pending request not found");
    const d = q.rows[0];
    assertStaffOrAssignedAgent(actor, d.agent_id, "deposit");
    if (d.status !== "pending") throw new HttpError(400, "Already decided");

    const fakeSlip = isFakeReceiptReason(reason, reasonCode);
    await c.query(
      `update deposit_requests
       set status = 'rejected',
           reject_reason = $3,
           rejection_reason = $3,
           verification_status = 'REJECTED',
           decided_by = $2,
           decided_at = now()
       where id = $1`,
      [id, actor.id, reason],
    );

    let fraudStrikes: number | undefined;
    let walletLocked = false;
    if (fakeSlip) {
      const uQ = await c.query(
        `update users
         set fraud_strikes = fraud_strikes + 1,
             wallet_locked = case when fraud_strikes + 1 >= 2 then true else wallet_locked end,
             status = case when fraud_strikes + 1 >= 2 then 'frozen' else status end
         where id = $1
         returning fraud_strikes, wallet_locked, status`,
        [d.customer_id],
      );
      fraudStrikes = Number(uQ.rows[0]?.fraud_strikes ?? 1);
      walletLocked = !!uQ.rows[0]?.wallet_locked;
      if (walletLocked) {
        await c.query(
          "insert into fraud_alerts(type, user_id, details) values ('repeated_fake_receipt', $1, $2)",
          [d.customer_id, JSON.stringify({ depositId: id, reason, fraudStrikes })],
        );
      }
    }

    await audit(c, actor.id, "deposit_rejected", { id, reason, fakeSlip, fraudStrikes, walletLocked });
    await logAdminAudit(c, {
      actorId: actor.id,
      actorRole: actor.role,
      action: fakeSlip ? "deposit_rejected_fake_receipt" : "deposit_rejected",
      targetId: id,
      beforeState: { status: "pending", amount: Number(d.amount), customerId: d.customer_id },
      afterState: { status: "rejected", reason, fakeSlip, fraudStrikes: fraudStrikes ?? null, walletLocked },
    });
    return { status: "rejected", fakeSlip, fraudStrikes, walletLocked };
  });
}

// ---------------- withdrawals ----------------
export async function createWithdrawal(
  customerId: string,
  b: { agentId: string; amount: number; method: string; accountNumber: string; idempotencyKey?: string },
) {
  if (b.idempotencyKey) {
    const existing = await pool.query(
      "select id, status, amount, method, account_number from withdraw_requests where customer_id = $1 and idempotency_key = $2",
      [customerId, b.idempotencyKey],
    );
    if (existing.rowCount) {
      return { ...existing.rows[0], deduplicated: true };
    }
  }

  return withTx(async (c) => {
    if (b.idempotencyKey) {
      const existing = await c.query(
        "select id, status, amount, method, account_number from withdraw_requests where customer_id = $1 and idempotency_key = $2 for update",
        [customerId, b.idempotencyKey],
      );
      if (existing.rowCount) {
        return { ...existing.rows[0], deduplicated: true };
      }
    }

    const u = await c.query("select status, wallet_locked from users where id = $1", [customerId]);
    if (!u.rowCount || u.rows[0].status !== "active") {
      throw new HttpError(403, "Your account is not active");
    }
    if (u.rows[0].wallet_locked) {
      throw new HttpError(403, "Your wallet is locked for security review. Contact support.", "WALLET_LOCKED");
    }

    const lim = await limits(c);
    if (b.amount < lim.min_withdraw) throw new HttpError(400, `Minimum withdrawal is ${lim.min_withdraw}`);
    const agent = await c.query("select 1 from users where id = $1 and role = 'agent' and status = 'active'", [b.agentId]);
    if (!agent.rowCount) throw new HttpError(404, "Agent not available");

    const w = await lockWallets(c, [customerId]);
    const cw = w[customerId];
    const totalBalance = cw?.balance ?? 0;
    const bonusBalance = cw?.bonusBalance ?? 0;
    const wageringRemaining = cw?.wageringRemaining ?? 0;
    const withdrawable = Math.max(0, Math.round((totalBalance - bonusBalance) * 100) / 100);

    if (withdrawable < b.amount) {
      if (bonusBalance > 0 && totalBalance >= b.amount) {
        throw new HttpError(
          400,
          `Bonus coins (${bonusBalance.toFixed(2)}) require ${wageringRemaining.toFixed(2)} more wagering before withdrawal. Withdrawable: ${withdrawable.toFixed(2)}`,
          "BONUS_LOCKED",
        );
      }
      throw new HttpError(400, "Not enough withdrawable coins");
    }

    const day = await c.query(
      `select coalesce(sum(amount),0) s from withdraw_requests
       where customer_id=$1 and status in ('pending','paid')
       and (created_at at time zone 'Africa/Addis_Ababa')::date = (now() at time zone 'Africa/Addis_Ababa')::date`, [customerId]);
    if (Number(day.rows[0].s) + b.amount > lim.daily_withdraw_limit)
      throw new HttpError(400, `Daily withdrawal limit is ${lim.daily_withdraw_limit}`);
    const pend = await c.query("select count(*)::int n from withdraw_requests where customer_id=$1 and status='pending'", [customerId]);
    if (pend.rows[0].n >= 3) throw new HttpError(429, "Too many pending withdrawals");

    if (lim.withdraw_turnover_x > 0) {
      const t = await c.query(
        `select coalesce(sum(amount) filter (where type='bet' and from_user=$1),0)
                  - (select coalesce(sum(l.amount),0) from ledger l join game_rounds g on g.id = l.ref_id
                     where l.type = 'refund' and l.to_user = $1 and g.user_id = $1) bets,
                coalesce(sum(amount) filter (where type='deposit' and to_user=$1),0) deps
         from ledger where from_user = $1 or to_user = $1`, [customerId]);
      const need = Number(t.rows[0].deps) * lim.withdraw_turnover_x;
      if (Number(t.rows[0].bets) < need)
        throw new HttpError(400, `Bet ${(need - Number(t.rows[0].bets)).toFixed(2)} more before withdrawing`);
    }

    // ---- payout-account fraud controls (migration 015) ----
    // 1) A payout account that has never been paid out for this customer can be held for new_payout_hold_hours.
    // 2) The same payout account used by different customers raises a (non-blocking) fraud alert.
    const payoutNorm = b.accountNumber.replace(/\D/g, "");
    let releaseAfter: Date | null = null;
    if (payoutNorm.length >= 6) {
      const holdHours = Number(lim.new_payout_hold_hours ?? 0);
      if (holdHours > 0) {
        const proven = await c.query(
          `select 1 from withdraw_requests
           where customer_id = $1 and status = 'paid'
             and regexp_replace(account_number, '\\D', '', 'g') = $2 limit 1`,
          [customerId, payoutNorm],
        );
        if (!proven.rowCount) releaseAfter = new Date(Date.now() + holdHours * 3_600_000);
      }
      const shared = await c.query(
        `select count(distinct customer_id)::int n from withdraw_requests
         where customer_id <> $1 and regexp_replace(account_number, '\\D', '', 'g') = $2`,
        [customerId, payoutNorm],
      );
      if (shared.rows[0].n > 0) {
        await c.query(
          `insert into fraud_alerts(type, user_id, details)
           select 'shared_payout_account', $1, $2::jsonb
           where not exists (select 1 from fraud_alerts where user_id = $1 and type = 'shared_payout_account' and not resolved)`,
          [customerId, JSON.stringify({ accountLast4: payoutNorm.slice(-4), otherCustomers: shared.rows[0].n })],
        );
      }
    }

    const id = randomUUID();
    await addToWallet(c, customerId, -b.amount);
    await ledger(c, { from: customerId, to: null, amount: b.amount, type: "withdraw", ref: id, key: "wd-hold:" + id, by: customerId });
    await c.query(
      `insert into withdraw_requests(id, customer_id, agent_id, amount, method, account_number, idempotency_key, release_after)
       values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, customerId, b.agentId, b.amount, b.method, b.accountNumber, b.idempotencyKey ?? null, releaseAfter],
    );
    return { id, status: "pending", ...(releaseAfter ? { releaseAfter: releaseAfter.toISOString() } : {}) };
  }, { duplicateMessage: "Duplicate withdrawal request" });
}

async function refundWithdrawal(c: PoolClient, w: any, status: "rejected" | "cancelled", actor: PayActor, reason?: string) {
  const amount = Number(w.amount);
  const locked = await lockWallets(c, [w.customer_id]);
  const prevBal = locked[w.customer_id]?.balance ?? 0;
  await addToWallet(c, w.customer_id, amount);
  await ledger(c, { from: null, to: w.customer_id, amount, type: "refund", ref: w.id, key: "wd-refund:" + w.id, by: actor.id });
  await c.query("update withdraw_requests set status=$2, reject_reason=$3, decided_by=$4, decided_at=now() where id=$1",
    [w.id, status, reason ?? null, actor.id]);
  await audit(c, actor.id, "withdraw_" + status, { id: w.id, amount, reason });
  if (status === "rejected") {
    await logAdminAudit(c, {
      actorId: actor.id,
      actorRole: actor.role,
      action: "withdraw_rejected",
      targetId: w.id,
      beforeState: { status: "pending", amount, customerId: w.customer_id, customerBalance: prevBal },
      afterState: { status: "rejected", reason: reason ?? null, customerBalance: prevBal + amount },
    });
  }
}

export async function payWithdrawal(
  actor: PayActor,
  id: string,
  opts: { payoutRef?: string; pin?: string } = {},
) {
  // Agents must prove the transfer to the customer (when VERIFIER_ENFORCE_PAYOUT=true) before being credited.
  await assertPayoutReceipt(actor, id, opts.payoutRef);
  return withTx(async (c) => {
    const q = await c.query("select * from withdraw_requests where id=$1 for update", [id]);
    if (!q.rowCount) throw new HttpError(404, "Request not found");
    const w = q.rows[0];
    assertStaffOrAssignedAgent(actor, w.agent_id, "withdrawal");
    if (w.status !== "pending") throw new HttpError(400, "Already decided");
    if (w.release_after && new Date(w.release_after).getTime() > Date.now()) {
      throw new HttpError(
        409,
        `New payout account: this withdrawal can be paid after ${new Date(w.release_after).toISOString()}`,
        "PAYOUT_HOLD",
      );
    }

    const actorRow = await c.query("select agent_pin_hash from users where id = $1", [actor.id]);
    const pinHash = actorRow.rows[0]?.agent_pin_hash as string | null | undefined;
    let verificationLabel = "admin_role";
    if (pinHash) {
      if (!opts.pin || !verifyPin(opts.pin, pinHash)) {
        throw new HttpError(403, "Invalid payout PIN", "INVALID_PIN");
      }
      verificationLabel = "agent_pin";
    } else if (actor.role === "agent") {
      const fresh = typeof actor.authTime === "number" && Date.now() / 1000 - actor.authTime <= REAUTH_WINDOW_SECONDS;
      if (!fresh) {
        throw new HttpError(403, "Set an Agent PIN or sign in again before approving payouts", "PIN_OR_REAUTH_REQUIRED");
      }
      verificationLabel = "reauth";
    }

    const amount = Number(w.amount);
    const locked = await lockWallets(c, [w.agent_id]);
    const prevAgentBal = locked[w.agent_id]?.balance ?? 0;
    await addToWallet(c, w.agent_id, amount);
    await ledger(c, { from: null, to: w.agent_id, amount, type: "withdraw", ref: id, key: "wd-paid:" + id, by: actor.id });
    await c.query(
      `update withdraw_requests
       set status = 'paid',
           payout_ref = $3,
           payout_verification = $4,
           decided_by = $2,
           decided_at = now()
       where id = $1`,
      [id, actor.id, opts.payoutRef ?? null, verificationLabel],
    );
    await audit(c, actor.id, "withdraw_paid", { id, amount, payoutRef: opts.payoutRef, verificationLabel });
    await logAdminAudit(c, {
      actorId: actor.id,
      actorRole: actor.role,
      action: "withdraw_paid",
      targetId: id,
      beforeState: { status: "pending", amount, customerId: w.customer_id, agentBalance: prevAgentBal },
      afterState: {
        status: "paid",
        payoutRef: opts.payoutRef ?? null,
        payoutVerification: verificationLabel,
        agentBalance: prevAgentBal + amount,
      },
    });
    return { status: "paid", payoutVerification: verificationLabel };
  });
}

export async function rejectWithdrawal(actor: PayActor, id: string, reason: string) {
  return withTx(async (c) => {
    const q = await c.query("select * from withdraw_requests where id=$1 for update", [id]);
    if (!q.rowCount) throw new HttpError(404, "Request not found");
    const w = q.rows[0];
    assertStaffOrAssignedAgent(actor, w.agent_id, "withdrawal");
    if (w.status !== "pending") throw new HttpError(400, "Already decided");
    await refundWithdrawal(c, w, "rejected", actor, reason);
    return { status: "rejected" };
  });
}

export async function cancelWithdrawal(customerId: string, id: string) {
  return withTx(async (c) => {
    const q = await c.query("select * from withdraw_requests where id=$1 and customer_id=$2 for update", [id, customerId]);
    if (!q.rowCount) throw new HttpError(404, "Request not found");
    if (q.rows[0].status !== "pending") throw new HttpError(400, "Already decided");
    await refundWithdrawal(c, q.rows[0], "cancelled", { id: customerId, role: "customer" });
    return { status: "cancelled" };
  });
}

export async function setAgentPin(agentId: string, pin: string) {
  const hashed = hashPin(pin);
  await pool.query("update users set agent_pin_hash = $2 where id = $1 and role in ('agent','sub_admin','super_admin')", [agentId, hashed]);
  return { ok: true };
}

// ---------------- reading ----------------
export async function agentQueue(agentId: string) {
  const dep = await pool.query(
    `select d.id, d.amount, d.method, d.reference, d.bank_tx_ref, d.slip_path, d.verification_method,
            d.verification_status, d.auto_verified_at, d.is_simulated, d.created_at,
            coalesce(u.email, u.phone) as contact, u.fraud_strikes, u.wallet_locked
     from deposit_requests d join users u on u.id = d.customer_id
     where d.agent_id = $1 and d.status = 'pending' order by d.created_at`, [agentId]);
  const deposits = await Promise.all(dep.rows.map(async (r) => {
    let slipUrl: string | null = null;
    if (r.slip_path) {
      try {
        const [signed] = await bucket().file(r.slip_path).getSignedUrl({ version: "v4", action: "read", expires: Date.now() + 10 * 60 * 1000 });
        slipUrl = signed;
      } catch (e: any) {
        console.warn(JSON.stringify({ severity: "WARNING", message: "Failed to sign deposit slip URL", detail: String(e?.message ?? e).slice(0, 200) }));
      }
    }
    const { slip_path, ...rest } = r;
    return {
      ...rest,
      slipUrl,
      receiptVerifyUrl: receiptVerifyUrl(r.method, r.bank_tx_ref ?? r.reference),
    };
  }));
  const wd = await pool.query(
    `select w.id, w.amount, w.method, w.account_number, w.created_at, coalesce(u.email, u.phone) as contact
     from withdraw_requests w join users u on u.id = w.customer_id
     where w.agent_id = $1 and w.status = 'pending' order by w.created_at`, [agentId]);
  const bal = await pool.query("select balance from wallets where user_id = $1", [agentId]);
  const pinRow = await pool.query("select (agent_pin_hash is not null) as has_pin from users where id = $1", [agentId]);
  const stats = await pool.query(
    `select
       coalesce((select sum(amount) from deposit_requests where agent_id=$1 and status='approved'
         and (decided_at at time zone 'Africa/Addis_Ababa')::date = (now() at time zone 'Africa/Addis_Ababa')::date),0) today_deposits,
       coalesce((select sum(amount) from withdraw_requests where agent_id=$1 and status='paid'
         and (decided_at at time zone 'Africa/Addis_Ababa')::date = (now() at time zone 'Africa/Addis_Ababa')::date),0) today_withdrawals,
       coalesce((select sum(amount) from deposit_requests where agent_id=$1 and status='approved'
         and decided_at >= now() - interval '7 days'),0) week_deposits,
       coalesce((select sum(amount) from withdraw_requests where agent_id=$1 and status='paid'
         and decided_at >= now() - interval '7 days'),0) week_withdrawals,
       (select count(*)::int from users where agent_id=$1 and role='customer') assigned_players`, [agentId]);
  const s = stats.rows[0];
  return {
    balance: bal.rows[0]?.balance ?? "0.00",
    hasPin: !!pinRow.rows[0]?.has_pin,
    today: { deposits: s.today_deposits, withdrawals: s.today_withdrawals },
    week: { deposits: s.week_deposits, withdrawals: s.week_withdrawals },
    assignedPlayers: s.assigned_players,
    deposits,
    withdrawals: wd.rows,
  };
}

export async function agentPlayers(agentId: string, search = "") {
  const term = search.trim();
  const like = "%" + term.replace(/[\\%_]/g, "\\$&") + "%";
  const q = await pool.query(
    `select u.id, u.full_name, u.email, u.phone, u.status, u.fraud_strikes, u.wallet_locked, (u.agent_id = $1) as assigned,
            coalesce(w.balance, 0) as balance,
            coalesce((select sum(amount) from deposit_requests d where d.customer_id = u.id and d.agent_id = $1 and d.status = 'approved'), 0) as total_deposits,
            coalesce((select sum(amount) from withdraw_requests x where x.customer_id = u.id and x.agent_id = $1 and x.status = 'paid'), 0) as total_withdrawals
     from users u
     left join wallets w on w.user_id = u.id
     where u.role = 'customer'
       and (u.agent_id = $1
            or exists (select 1 from deposit_requests d where d.customer_id = u.id and d.agent_id = $1)
            or exists (select 1 from withdraw_requests x where x.customer_id = u.id and x.agent_id = $1))
       and ($2 = '' or coalesce(u.email, '') ilike $3 escape '\\' or coalesce(u.phone, '') like $3 escape '\\' or coalesce(u.full_name, '') ilike $3 escape '\\')
     order by (u.agent_id = $1) desc, total_deposits desc, u.created_at desc
     limit 50`,
    [agentId, term, like],
  );
  return q.rows;
}

export async function agentHistory(agentId: string) {
  const deps = await pool.query(
    `select d.id, 'deposit' as kind, d.amount, d.method, d.reference as ref, d.status,
            coalesce(d.rejection_reason, d.reject_reason) as reject_reason,
            d.verification_status, d.verification_method, d.is_simulated, d.decided_at,
            coalesce(u.email, u.phone) as contact
     from deposit_requests d join users u on u.id = d.customer_id
     where d.agent_id = $1 and d.status <> 'pending'
     order by d.decided_at desc nulls last limit 25`, [agentId]);
  const wds = await pool.query(
    `select w.id, 'withdraw' as kind, w.amount, w.method, coalesce(w.payout_ref, w.account_number) as ref, w.status, w.reject_reason,
            w.payout_verification as verification_status, null::text as verification_method, false as is_simulated, w.decided_at,
            coalesce(u.email, u.phone) as contact
     from withdraw_requests w join users u on u.id = w.customer_id
     where w.agent_id = $1 and w.status <> 'pending'
     order by w.decided_at desc nulls last limit 25`, [agentId]);
  return [...deps.rows, ...wds.rows]
    .sort((a, b) => new Date(b.decided_at ?? 0).getTime() - new Date(a.decided_at ?? 0).getTime())
    .slice(0, 30);
}

export async function reconciliation(day: string) {
  const q = await pool.query(
    `select u.id, u.full_name, u.email, u.phone, w.balance,
       coalesce((select sum(amount) from ledger where type='issue' and to_user=u.id
         and (created_at at time zone 'Africa/Addis_Ababa')::date = $1::date),0) issued,
       coalesce((select sum(amount) from deposit_requests where agent_id=u.id and status='approved'
         and (decided_at at time zone 'Africa/Addis_Ababa')::date = $1::date),0) deposits_approved,
       coalesce((select sum(amount) from withdraw_requests where agent_id=u.id and status='paid'
         and (decided_at at time zone 'Africa/Addis_Ababa')::date = $1::date),0) withdrawals_paid
     from users u join wallets w on w.user_id = u.id where u.role = 'agent' order by deposits_approved desc`, [day]);
  return q.rows;
}
