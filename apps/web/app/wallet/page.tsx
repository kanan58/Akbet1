"use client";
import InstallButton from "../../src/components/InstallButton";
import { useEffect, useRef, useState } from "react";
import { ref, uploadBytes } from "firebase/storage";
import { api, auth, storage } from "../../src/lib/firebase";
import { friendly } from "../../src/lib/authErrors";
import { VipWalletHint, type VipData } from "../../src/components/VipCard";
import {
  type AccentTone,
  AmountPresets,
  CustomerShell,
  EmptyState,
  FormField,
  LangSwitch,
  LoadingState,
  NavIcon,
  Stat,
  StatusBadge,
  StatusNotice,
  ThemeSwitch,
  fmt,
  newKey,
  post,
  useGuard,
  useLang,
} from "../../src/ui";

const METHODS = ["Telebirr", "CBE", "Awash", "Siinqee", "Dashen", "Abyssinia", "Other"] as const;
const ALLOWED_SLIP_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const L = {
  en: {
    chooseAgent: "Choose your agent",
    method: "Bank / Payment method",
    amount: "Amount (coins)",
    stepHelp: "1. Send money to an active agent account above. 2. Tap an amount and enter the bank transaction reference.",
    txRef: "Bank transaction reference (min 4 chars)",
    refNorm: "Normalized ref",
    paste: "Paste",
    copy: "Copy",
    copied: "Copied",
    slipOpt: "Receipt image (JPEG, PNG, WebP under 5 MB — optional)",
    accountPh: "Your Telebirr / bank account number",
    payoutDest: "Payout account / phone number",
    maxEligible: "Max",
    eligibleNote: "Available to withdraw now",
    bonusExplain: "Bonus coins unlock automatically once wagering turnover reaches zero.",
    depPending: "Deposit sent! Waiting for agent review or matching bank SMS.",
    depAuto: "Bank SMS matched! Deposit auto-approved and coins credited.",
    depSmsCap: "Bank SMS matched! Waiting for final agent release.",
    depSim: "Simulated deposit processed.",
    wdSent: "Withdrawal requested. Funds are safely reserved until your agent pays you.",
    deposits: "Recent deposits",
    withdrawals: "Recent withdrawals",
    none: "No records yet.",
    cancelled: "Withdrawal cancelled and coins returned to your wallet.",
    needAgent: "Please choose an agent.",
    needAmt: "Enter a valid coin amount.",
    needRef: "Enter a transaction reference (min 4 chars).",
    needAccount: "Enter your payout account or phone number.",
    badSlip: "Receipt must be a JPEG, PNG, or WebP image under 5 MB.",
    totalBal: "Total balance",
    withdrawable: "Withdrawable",
    bonusLocked: "Bonus locked",
    wageringLeft: "Bonus wagering left",
    turnoverLeft: "Bet turnover needed",
    walletLocked: "Your wallet is locked due to repeated receipt flags. Contact support.",
    simToggle: "Simulated test deposit (staging only)",
    vAuto: "Auto-Approved",
    vSms: "SMS Matched",
    vSmsCap: "SMS Matched (Over Cap)",
    vManual: "Pending Agent Review",
    vDup: "Duplicate Blocked",
    vSim: "Simulated",
    vManualOk: "Approved",
    vRejected: "Rejected",
    wdPending: "Pending",
    wdPaid: "Paid",
    wdRejected: "Rejected / Refunded",
    wdCancelled: "Cancelled",
    noWithdrawable: "No withdrawable balance right now. Complete active turnover or wait for pending rounds to settle.",
  },
  am: {
    chooseAgent: "ወኪልዎን ይምረጡ",
    method: "ባንክ / የክፍያ መንገድ",
    amount: "መጠን (ሳንቲም)",
    stepHelp: "1. ገንዘቡን ከላይ ወዳለው የወኪል አካውንት ይላኩ። 2. መጠኑን ይምረጡ እና የባንክ የግብይት መለያ ቁጥሩን ያስገቡ።",
    txRef: "የባንክ ግብይት መለያ ቁጥር (ቢያንስ 4 ቁምፊ)",
    refNorm: "የተስተካከለ መለያ",
    paste: "ለጥፍ",
    copy: "ቅዳ",
    copied: "ተቀድቷል",
    slipOpt: "የደረሰኝ ምስል (JPEG, PNG, WebP ከ5 MB በታች — አማራጭ)",
    accountPh: "የእርስዎ ቴሌብር / ባንክ አካውንት ቁጥር",
    payoutDest: "የክፍያ መቀበያ አካውንት / ስልክ",
    maxEligible: "ሙሉውን",
    eligibleNote: "አሁን ማውጣት የሚችሉት መጠን",
    bonusExplain: "የቦነስ ሳንቲሞች የውርርድ መስፈርቱ ሲጠናቀቅ በራስ-ሰር ይከፈታሉ።",
    depPending: "የገንዘብ ማስገቢያ ጥያቄ ተልኳል። የወኪል ወይም የSMS ማረጋገጫ በመጠባበቅ ላይ ነው።",
    depAuto: "የባንክ SMS ተዛምዷል! ሳንቲሙ በራስ-ሰር ገብቷል።",
    depSmsCap: "የባንክ SMS ተዛምዷል! የወኪል ማረጋገጫ በመጠባበቅ ላይ።",
    depSim: "የሙከራ ተቀማጭ ተጠናቋል።",
    wdSent: "የገንዘብ ማውጫ ጥያቄ ተልኳል። ወኪልዎ እስኪከፍል ድረስ ሳንቲሙ ተይዟል።",
    deposits: "የቅርብ ጊዜ ተቀማጮች",
    withdrawals: "የቅርብ ጊዜ ማውጣቶች",
    none: "ምንም መዝገብ የለም።",
    cancelled: "ጥያቄው ተሰርዟል እና ሳንቲሙ ወደ ቦርሳዎ ተመልሷል።",
    needAgent: "እባክዎ ወኪል ይምረጡ።",
    needAmt: "ትክክለኛ የሳንቲም መጠን ያስገቡ።",
    needRef: "የግብይት መለያ ቁጥር ያስገቡ (ቢያንስ 4 ቁምፊ)።",
    needAccount: "የክፍያ አካውንት ወይም ስልክ ቁጥር ያስገቡ።",
    badSlip: "ደረሰኙ ከ5 MB በታች የሆነ JPEG፣ PNG ወይም WebP ምስል መሆን አለበት።",
    totalBal: "ጠቅላላ ሂሳብ",
    withdrawable: "ማውጣት የሚቻል",
    bonusLocked: "የታገደ ቦነስ",
    wageringLeft: "ቀሪ የቦነስ ውርርድ",
    turnoverLeft: "ቀሪ የውርርድ መጠን",
    walletLocked: "በተደጋጋሚ የተሳሳተ ደረሰኝ ምክንያት ቦርሳዎ ታግዷል። ድጋፍን ያግኙ።",
    simToggle: "የሙከራ ተቀማጭ (ለሙከራ ብቻ)",
    vAuto: "በራስ-ሰር የጸደቀ",
    vSms: "SMS ተዛምዷል",
    vSmsCap: "SMS ተዛምዷል (ከገደብ በላይ)",
    vManual: "የወኪል ማረጋገጫ በመጠባበቅ ላይ",
    vDup: "ተደጋጋሚ ደረሰኝ ታግዷል",
    vSim: "የሙከራ",
    wdPending: "በመጠባበቅ ላይ",
    wdPaid: "ተከፍሏል",
    wdRejected: "ውድቅ ተደርጓል / ተመልሷል",
    wdCancelled: "ተሰርዟል",
    vManualOk: "ጸድቋል",
    vRejected: "ውድቅ ተደርጓል",
    noWithdrawable: "በአሁኑ ጊዜ ማውጣት የሚቻል ቀሪ ሂሳብ የለም። የውርርድ መስፈርቱን ያጠናቅቁ።",
  },
};

export default function Wallet() {
  const me = useGuard(["customer"]);
  const { t, lang } = useLang();
  const l = L[lang];
  const [tab, setTab] = useState<"deposit" | "withdraw">("deposit");
  const [summary, setSummary] = useState<any>(null);
  const [agents, setAgents] = useState<any[]>([]);
  const [agentId, setAgentId] = useState("");
  const [method, setMethod] = useState<string>("Telebirr");
  const [amount, setAmount] = useState(100);
  const [reference, setReference] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [simulated, setSimulated] = useState(false);
  const [simEnabled, setSimEnabled] = useState(false);
  const [account, setAccount] = useState("");
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ tone: AccentTone; text: string; badge?: string } | null>(null);
  const [deps, setDeps] = useState<any[]>([]);
  const [wds, setWds] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [vip, setVip] = useState<VipData | null>(null);
  const depIdemRef = useRef<string>(newKey());
  const wdIdemRef = useRef<string>(newKey());

  const load = async () => {
    try {
      const [w, dList, wList] = await Promise.all([api("/wallet"), api("/pay/deposits"), api("/pay/withdrawals")]);
      setSummary(w);
      setDeps(dList);
      setWds(wList);
    } catch {}
    // VIP progress is optional: a failure here must never affect the wallet.
    api("/me/vip-levels").then((v: VipData) => setVip(v)).catch(() => {});
  };

  useEffect(() => {
    const qTab = new URLSearchParams(window.location.search).get("tab");
    if (qTab === "withdraw" || qTab === "deposit") setTab(qTab);
  }, []);

  useEffect(() => {
    if (!me) return;
    load();
    api("/pay/agents").then((list) => {
      const arr = Array.isArray(list) ? list : [];
      setAgents(arr);
      if (arr.length > 0 && !agentId) setAgentId(arr[0].id);
    }).catch(() => {});
    api("/me").then((m) => setSimEnabled(Boolean(m?.simulationMode))).catch(() => {});
  }, [me]);

  const agent = agents.find((a) => a.id === agentId);
  const normRef = reference.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const withdrawableNum = Number(summary?.withdrawableBalance ?? 0);
  const maxEligibleWithdraw = summary
    ? Math.max(0, Math.floor(Math.min(withdrawableNum, Number(summary.dailyWithdrawLimit ?? withdrawableNum)) * 100) / 100)
    : 0;

  const verificationBadge = (r: any): { label: string; tone: AccentTone } => {
    if (r.is_simulated || r.verification_status === "SIMULATED") return { label: l.vSim, tone: "violet" };
    if (r.verification_status === "AUTO_APPROVED") return { label: l.vAuto, tone: "emerald" };
    if (r.verification_status === "SMS_MATCHED") return { label: l.vSms, tone: "cyan" };
    if (r.verification_status === "SMS_MATCHED_OVER_CAP") return { label: l.vSmsCap, tone: "gold" };
    if (r.verification_status === "MANUAL_APPROVED" || r.status === "approved") return { label: l.vManualOk, tone: "emerald" };
    if (r.verification_status === "REJECTED" || r.status === "rejected") return { label: l.vRejected, tone: "coral" };
    return { label: l.vManual, tone: "gold" };
  };

  const withdrawalBadge = (status: string): { label: string; tone: AccentTone } => {
    if (status === "paid" || status === "approved") return { label: l.wdPaid, tone: "emerald" };
    if (status === "rejected") return { label: l.wdRejected, tone: "coral" };
    if (status === "cancelled") return { label: l.wdCancelled, tone: "neutral" };
    return { label: l.wdPending, tone: "gold" };
  };

  const copyAccount = async (idx: number, val: string) => {
    try {
      await navigator.clipboard?.writeText(val);
      setCopiedIdx(idx);
      setTimeout(() => setCopiedIdx((cur) => (cur === idx ? null : cur)), 1600);
    } catch {}
  };

  const pasteRef = async () => {
    try {
      const txt = await navigator.clipboard?.readText();
      if (txt) {
        setReference(txt.trim());
        depIdemRef.current = newKey();
      }
    } catch {}
  };

  const act = async (fn: () => Promise<{ tone: AccentTone; text: string; badge?: string }>) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fn();
      setMsg(res);
      await load();
    } catch (e: any) {
      const isDup = e?.status === 409 || e?.code === "DUPLICATE_RECEIPT_OR_REF";
      setMsg({
        tone: "coral",
        text: friendly(e, lang),
        ...(isDup ? { badge: l.vDup } : {}),
      });
    }
    setBusy(false);
  };

  const deposit = () => act(async () => {
    if (!agentId) throw new Error(l.needAgent);
    if (!(amount > 0)) throw new Error(l.needAmt);
    if (normRef.length < 4) throw new Error(l.needRef);
    let slipPath: string | undefined;
    if (file) {
      const ext = ALLOWED_SLIP_EXT[file.type];
      if (!ext || file.size > 5 * 1024 * 1024) throw new Error(l.badSlip);
      slipPath = `slips/${auth.currentUser!.uid}/${Date.now()}.${ext}`;
      await uploadBytes(ref(storage, slipPath), file, { contentType: file.type });
    }
    const isSim = simEnabled && simulated;
    const r = await post(isSim ? "/pay/deposits/simulate" : "/pay/deposits", {
      agentId,
      amount,
      method,
      reference: reference.trim(),
      idempotencyKey: depIdemRef.current,
      ...(slipPath ? { slipPath } : {}),
      ...(isSim ? { simulated: true } : {}),
    });
    depIdemRef.current = newKey();
    setFile(null);
    setReference("");

    const vb = verificationBadge({
      is_simulated: r?.isSimulated,
      verification_status: r?.verificationStatus,
      status: r?.status,
    });
    const text =
      r?.isSimulated ? l.depSim
      : r?.status === "approved" ? l.depAuto
      : r?.verificationStatus === "SMS_MATCHED_OVER_CAP" ? l.depSmsCap
      : l.depPending;
    return { tone: vb.tone, text, badge: vb.label };
  });

  const withdraw = () => act(async () => {
    if (!agentId) throw new Error(l.needAgent);
    if (!(amount > 0)) throw new Error(l.needAmt);
    if (account.trim().length < 4) throw new Error(l.needAccount);
    await post("/pay/withdrawals", {
      agentId,
      amount,
      method,
      accountNumber: account.trim(),
      idempotencyKey: wdIdemRef.current,
    });
    wdIdemRef.current = newKey();
    setAccount("");
    return { tone: "cyan", text: l.wdSent, badge: l.wdPending };
  });

  if (!me) return <CustomerShell><LoadingState message={t("loading")} /></CustomerShell>;

  return (
    <CustomerShell>
      <div className="top">
        <div>
          <h1 style={{ marginBottom: 2 }}>{t("wallet")}</h1>
          <span className="muted">{t("balance")}: <b className="tabular">{summary ? fmt(summary.balance) : "—"}</b></span>
        </div>
        <div className="row-wrap">
          <InstallButton /><ThemeSwitch />
          <LangSwitch />
        </div>
      </div>

      {summary?.walletLocked && <StatusNotice tone="coral" message={l.walletLocked} />}

      {summary && (
        <div className="stat-grid">
          <Stat label={l.totalBal} value={fmt(summary.balance)} tone="gold" />
          <Stat label={l.withdrawable} value={fmt(summary.withdrawableBalance)} tone="emerald" />
          <Stat label={l.bonusLocked} value={fmt(summary.bonusBalance)} tone="violet" />
          {Number(summary.wageringRemaining) > 0 && (
            <Stat label={l.wageringLeft} value={fmt(summary.wageringRemaining)} tone="violet" />
          )}
          {Number(summary.remainingTurnover) > 0 && (
            <Stat label={l.turnoverLeft} value={fmt(summary.remainingTurnover)} tone="cyan" />
          )}
        </div>
      )}

      <div className="tabs">
        <button
          type="button"
          className={"tab" + (tab === "deposit" ? " on" : "")}
          onClick={() => { setTab("deposit"); setMsg(null); }}
        >
          {t("deposit")}
        </button>
        <button
          type="button"
          className={"tab" + (tab === "withdraw" ? " on" : "")}
          onClick={() => { setTab("withdraw"); setMsg(null); }}
        >
          {t("withdraw")}
        </button>
      </div>

      {msg && <StatusNotice tone={msg.tone} message={msg.text} badge={msg.badge} />}

      <div className="card">
        <FormField label={t("agent")} htmlFor="wallet-agent">
          <select id="wallet-agent" className="input" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            <option value="">{l.chooseAgent}</option>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.full_name}</option>)}
          </select>
        </FormField>

        {tab === "deposit" && agent?.methods?.length > 0 && (
          <div className="inline-panel" style={{ marginBottom: 12 }}>
            {agent.methods.map((m: any, i: number) => (
              <div key={i} className="item" style={{ padding: "5px 0" }}>
                <div>
                  <b style={{ color: "var(--accent-cyan)" }}>{m.kind}</b>{" "}
                  <span className="muted">{m.name}</span>
                </div>
                <div className="row-wrap">
                  <b className="tabular">{m.number}</b>
                  <button type="button" className="btn small ghost" onClick={() => copyAccount(i, m.number)}>
                    <NavIcon name={copiedIdx === i ? "check" : "copy"} size={14} />
                    <span>{copiedIdx === i ? l.copied : l.copy}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <FormField label={l.method}>
          <div className="scroll" style={{ marginBottom: 6 }}>
            {METHODS.map((m) => (
              <button
                key={m}
                type="button"
                className={"tab" + (method === m ? " on" : "")}
                onClick={() => setMethod(m)}
              >
                {m}
              </button>
            ))}
          </div>
        </FormField>

        {tab === "deposit" && <VipWalletHint vip={vip} />}

        <FormField
          label={l.amount}
          htmlFor="wallet-amount"
          hint={tab === "withdraw" && summary ? `${l.eligibleNote}: ${fmt(withdrawableNum)}` : undefined}
        >
          <AmountPresets
            value={amount}
            onSelect={(v) => {
              setAmount(v);
              depIdemRef.current = newKey();
              wdIdemRef.current = newKey();
            }}
            maxValue={tab === "withdraw" ? maxEligibleWithdraw : undefined}
            maxLabel={l.maxEligible}
            disabled={busy}
          />
          <input
            id="wallet-amount"
            className="input tabular"
            type="number"
            inputMode="decimal"
            min={1}
            value={Number.isFinite(amount) ? amount : ""}
            onChange={(e) => {
              setAmount(Number(e.target.value));
              depIdemRef.current = newKey();
              wdIdemRef.current = newKey();
            }}
            placeholder={l.amount}
          />
        </FormField>

        {tab === "deposit" ? (
          <>
            <p className="muted" style={{ marginTop: 0 }}>{l.stepHelp}</p>
            <FormField
              label={l.txRef}
              htmlFor="wallet-ref"
              hint={normRef.length >= 4 ? `${l.refNorm}: ${normRef}` : undefined}
            >
              <div className="row-wrap" style={{ alignItems: "stretch" }}>
                <input
                  id="wallet-ref"
                  className="input"
                  style={{ flex: 1, marginBottom: 0 }}
                  value={reference}
                  onChange={(e) => { setReference(e.target.value); depIdemRef.current = newKey(); }}
                  placeholder="FT24337ABC12"
                />
                <button type="button" className="btn small ghost" onClick={pasteRef}>{l.paste}</button>
              </div>
            </FormField>

            <FormField label={l.slipOpt} htmlFor="wallet-slip">
              <input
                id="wallet-slip"
                className="input"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </FormField>

            {simEnabled && (
              <label className="row">
                <input type="checkbox" checked={simulated} onChange={(e) => setSimulated(e.target.checked)} />
                <span className="muted">{l.simToggle}</span>
              </label>
            )}

            <button
              type="button"
              className="btn emerald block"
              disabled={busy || !!summary?.walletLocked}
              onClick={deposit}
            >
              {t("deposit")}
            </button>
          </>
        ) : (
          <>
            {summary && Number(summary.bonusBalance) > 0 && (
              <StatusNotice tone="violet" message={l.bonusExplain} />
            )}
            {summary && withdrawableNum <= 0 && (
              <StatusNotice tone="gold" message={l.noWithdrawable} />
            )}
            <FormField label={l.payoutDest} htmlFor="wallet-acct">
              <input
                id="wallet-acct"
                className="input"
                value={account}
                onChange={(e) => { setAccount(e.target.value); wdIdemRef.current = newKey(); }}
                placeholder={l.accountPh}
              />
            </FormField>
            <button
              type="button"
              className="btn cyan block"
              disabled={busy || !!summary?.walletLocked}
              onClick={withdraw}
            >
              {t("withdraw")}
            </button>
          </>
        )}
      </div>

      <div className="top" style={{ marginBottom: 6 }}>
        <h3 style={{ margin: 0 }}>{tab === "deposit" ? l.deposits : l.withdrawals}</h3>
        <button type="button" className="btn small ghost" onClick={load}>{t("refresh")}</button>
      </div>
      <div className="card">
        {(tab === "deposit" ? deps : wds).length === 0 && <EmptyState message={l.none} />}

        {tab === "deposit" && deps.map((r: any) => {
          const vb = verificationBadge(r);
          return (
            <div key={r.id} className="item">
              <div>
                <div className="row-wrap">
                  <b className="tabular">{fmt(r.amount)}</b>
                  <span>{r.method}</span>
                  <StatusBadge label={vb.label} tone={vb.tone} />
                </div>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  {r.bank_tx_ref ?? r.reference}
                  {r.reject_reason ? ` · ${r.reject_reason}` : ""}
                </div>
              </div>
              <StatusBadge status={r.status} />
            </div>
          );
        })}

        {tab === "withdraw" && wds.map((r: any) => {
          const wb = withdrawalBadge(r.status);
          return (
            <div key={r.id} className="item">
              <div>
                <div className="row-wrap">
                  <b className="tabular">{fmt(r.amount)}</b>
                  <span>{r.method}</span>
                  <StatusBadge label={wb.label} tone={wb.tone} />
                </div>
                <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                  {r.account_number}
                  {r.payout_ref ? ` · Ref: ${r.payout_ref}` : ""}
                  {r.reject_reason ? ` · ${r.reject_reason}` : ""}
                </div>
              </div>
              {r.status === "pending" && (
                <button
                  type="button"
                  className="btn small ghost"
                  disabled={busy}
                  onClick={() => act(async () => {
                    await post(`/pay/withdrawals/${r.id}/cancel`);
                    return { tone: "gold", text: l.cancelled, badge: l.wdCancelled };
                  })}
                >
                  {t("cancel")}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </CustomerShell>
  );
}
