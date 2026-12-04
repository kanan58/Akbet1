"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ref, uploadBytes } from "firebase/storage";
import { api, auth, storage } from "../lib/firebase";
import { friendly } from "../lib/authErrors";
import {
  type AccentTone,
  AmountPresets,
  FormField,
  LoadingState,
  NavIcon,
  StatusNotice,
  newKey,
  post,
  useLang,
} from "../ui";

const METHODS = ["Telebirr", "CBE", "Awash", "Siinqee", "Dashen", "Abyssinia", "Other"] as const;
const ALLOWED_SLIP_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const L = {
  en: {
    title: "Request Coins from Agent",
    subtitle: "Send ETB to an active agent, tap an amount, and enter your bank reference.",
    agent: "Choose agent",
    noAgents: "No active agents are available right now.",
    method: "Bank / Payment method",
    amount: "Amount (coins)",
    ref: "Bank transaction reference (min 4 chars)",
    refNorm: "Normalized ref",
    paste: "Paste",
    copy: "Copy",
    copied: "Copied",
    slip: "Receipt image (JPEG, PNG, WebP under 5 MB — optional)",
    simToggle: "Simulated test deposit (staging only)",
    submit: "Send Coin Request",
    sending: "Sending...",
    sentPending: "Coin request sent! Your agent will review and approve it shortly.",
    sentAuto: "SMS matched! Your deposit was auto-approved and coins are credited.",
    sentSmsCap: "Bank SMS matched! Waiting for final agent sign-off.",
    sentSim: "Simulated test deposit processed.",
    statusAuto: "Auto-Approved",
    statusSmsMatched: "SMS Matched",
    statusPending: "Pending Agent Review",
    statusDup: "Duplicate Blocked",
    statusSimulated: "Simulated",
    needAgent: "Please select an agent.",
    needAmt: "Enter a valid coin amount.",
    needRef: "Enter a transaction reference (at least 4 characters).",
    badSlip: "Receipt must be a JPEG, PNG, or WebP image under 5 MB.",
    openWallet: "Open full Wallet",
    close: "Close",
  },
  am: {
    title: "ከወኪል ሳንቲም ጠይቅ",
    subtitle: "ለንቁ ወኪል ገንዘብ ይላኩ፣ መጠኑን ይምረጡ እና የባንክ መለያ ቁጥሩን ያስገቡ።",
    agent: "ወኪል ይምረጡ",
    noAgents: "በአሁኑ ጊዜ ምንም ንቁ ወኪሎች የሉም።",
    method: "ባንክ / የክፍያ መንገድ",
    amount: "መጠን (ሳንቲም)",
    ref: "የግብይት መለያ ቁጥር (ቢያንስ 4 ቁምፊ)",
    refNorm: "የተስተካከለ መለያ",
    paste: "ለጥፍ",
    copy: "ቅዳ",
    copied: "ተቀድቷል",
    slip: "የደረሰኝ ምስል (JPEG, PNG, WebP ከ5 MB በታች — አማራጭ)",
    simToggle: "የሙከራ ተቀማጭ (ለሙከራ ብቻ)",
    submit: "የሳንቲም ጥያቄ ላክ",
    sending: "በመላክ ላይ...",
    sentPending: "ጥያቄው ተልኳል! ወኪልዎ በቅርቡ ያረጋግጠዋል።",
    sentAuto: "SMS ተመሳስሏል! ሳንቲሙ በራስ-ሰር ወደ ቦርሳዎ ገብቷል።",
    sentSmsCap: "የባንክ SMS ተዛምዷል! የወኪል የመጨረሻ ማረጋገጫ በመጠባበቅ ላይ።",
    sentSim: "የሙከራ ተቀማጭ ተጠናቋል።",
    statusAuto: "በራስ-ሰር የጸደቀ",
    statusSmsMatched: "SMS ተዛምዷል",
    statusPending: "የወኪል ማረጋገጫ በመጠባበቅ ላይ",
    statusDup: "ተደጋጋሚ ደረሰኝ ታግዷል",
    statusSimulated: "የሙከራ",
    needAgent: "እባክዎ ወኪል ይምረጡ።",
    needAmt: "ትክክለኛ የሳንቲም መጠን ያስገቡ።",
    needRef: "ቢያንስ 4 ቁምፊ ያለው የግብይት መለያ ቁጥር ያስገቡ።",
    badSlip: "ደረሰኙ ከ5 MB በታች የሆነ JPEG፣ PNG ወይም WebP ምስል መሆን አለበት።",
    openWallet: "ሙሉ ቦርሳ ክፈት",
    close: "ዝጋ",
  },
};

export interface RequestCoinsModalProps {
  open: boolean;
  suggestedAmount?: number;
  onClose: () => void;
  onSubmitted?: () => void;
}

export default function RequestCoinsModal({ open, suggestedAmount = 100, onClose, onSubmitted }: RequestCoinsModalProps) {
  const { lang, t } = useLang();
  const l = L[lang];
  const [agents, setAgents] = useState<any[]>([]);
  const [loadingAgents, setLoadingAgents] = useState(false);
  const [agentId, setAgentId] = useState("");
  const [method, setMethod] = useState<string>("Telebirr");
  const [amount, setAmount] = useState<number>(Math.max(100, suggestedAmount || 100));
  const [reference, setReference] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [simEnabled, setSimEnabled] = useState(false);
  const [simulated, setSimulated] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ msg: string; badge?: string } | null>(null);
  const [result, setResult] = useState<{ text: string; badge: string; tone: AccentTone } | null>(null);
  const idemRef = useRef<string>(newKey());

  useEffect(() => {
    if (!open) return;
    setErr(null);
    setResult(null);
    setAmount((prev) => (prev > 0 ? prev : Math.max(100, suggestedAmount || 100)));
    setLoadingAgents(true);
    Promise.all([
      api("/pay/agents"),
      api("/me").catch(() => ({ simulationMode: false })),
    ])
      .then(([list, meInfo]) => {
        const arr = Array.isArray(list) ? list : [];
        setAgents(arr);
        if (arr.length > 0 && !agentId) setAgentId(arr[0].id);
        setSimEnabled(Boolean(meInfo?.simulationMode));
      })
      .catch((e: any) => setErr({ msg: friendly(e, lang) }))
      .finally(() => setLoadingAgents(false));
  }, [open]);

  if (!open) return null;

  const selectedAgent = agents.find((a) => a.id === agentId);
  const normRef = reference.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");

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
        idemRef.current = newKey();
      }
    } catch {}
  };

  const submit = async () => {
    setErr(null);
    setResult(null);
    if (!agentId) return setErr({ msg: l.needAgent });
    if (!(amount > 0)) return setErr({ msg: l.needAmt });
    if (normRef.length < 4) return setErr({ msg: l.needRef });
    if (file && (!ALLOWED_SLIP_EXT[file.type] || file.size > 5 * 1024 * 1024)) {
      return setErr({ msg: l.badSlip });
    }
    setBusy(true);
    try {
      let slipPath: string | undefined;
      if (file && auth.currentUser) {
        const ext = ALLOWED_SLIP_EXT[file.type] || "jpg";
        slipPath = `slips/${auth.currentUser.uid}/${Date.now()}.${ext}`;
        await uploadBytes(ref(storage, slipPath), file, { contentType: file.type });
      }
      const isSim = simEnabled && simulated;
      const endpoint = isSim ? "/pay/deposits/simulate" : "/pay/deposits";
      const res = await post(endpoint, {
        agentId,
        amount: Number(amount),
        method,
        reference: reference.trim(),
        idempotencyKey: idemRef.current,
        ...(slipPath ? { slipPath } : {}),
        ...(isSim ? { simulated: true } : {}),
      });
      idemRef.current = newKey();
      setReference("");
      setFile(null);

      const vStatus = res?.verificationStatus;
      const badge =
        res?.isSimulated ? l.statusSimulated
        : res?.status === "approved" || vStatus === "AUTO_APPROVED" ? l.statusAuto
        : vStatus === "SMS_MATCHED" || vStatus === "SMS_MATCHED_OVER_CAP" ? l.statusSmsMatched
        : l.statusPending;
      const tone: AccentTone =
        res?.isSimulated ? "violet"
        : res?.status === "approved" || vStatus === "AUTO_APPROVED" ? "emerald"
        : vStatus === "SMS_MATCHED" ? "cyan"
        : "gold";
      const text =
        res?.isSimulated ? l.sentSim
        : res?.status === "approved" ? l.sentAuto
        : vStatus === "SMS_MATCHED_OVER_CAP" ? l.sentSmsCap
        : l.sentPending;

      setResult({ text, badge, tone });
      onSubmitted?.();
    } catch (e: any) {
      const isDup = e?.status === 409 || e?.code === "DUPLICATE_RECEIPT_OR_REF";
      setErr({ msg: friendly(e, lang), ...(isDup ? { badge: l.statusDup } : {}) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={l.title} onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="top" style={{ marginBottom: 6 }}>
          <h2 style={{ margin: 0, fontSize: 18, color: "var(--accent-gold)" }}>{l.title}</h2>
          <button type="button" className="btn small ghost" onClick={onClose}>{l.close}</button>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>{l.subtitle}</p>

        {loadingAgents && <LoadingState message={t("loading")} />}
        {!loadingAgents && agents.length === 0 && <StatusNotice tone="coral" message={l.noAgents} />}

        {agents.length > 0 && (
          <>
            <FormField label={l.agent} htmlFor="modal-agent">
              <select
                id="modal-agent"
                className="input"
                value={agentId}
                onChange={(e) => { setAgentId(e.target.value); idemRef.current = newKey(); }}
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>{a.full_name}</option>
                ))}
              </select>
            </FormField>

            {Array.isArray(selectedAgent?.methods) && selectedAgent.methods.length > 0 && (
              <div className="inline-panel" style={{ marginBottom: 12 }}>
                {selectedAgent.methods.map((m: any, i: number) => (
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
                    onClick={() => { setMethod(m); idemRef.current = newKey(); }}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </FormField>

            <FormField label={l.amount} htmlFor="modal-amt">
              <AmountPresets
                value={amount}
                onSelect={(v) => { setAmount(v); idemRef.current = newKey(); }}
                disabled={busy}
              />
              <input
                id="modal-amt"
                className="input tabular"
                type="number"
                inputMode="decimal"
                min={1}
                value={Number.isFinite(amount) ? amount : ""}
                onChange={(e) => { setAmount(Number(e.target.value)); idemRef.current = newKey(); }}
              />
            </FormField>

            <FormField
              label={l.ref}
              htmlFor="modal-ref"
              hint={normRef.length >= 4 ? `${l.refNorm}: ${normRef}` : undefined}
            >
              <div className="row-wrap" style={{ alignItems: "stretch" }}>
                <input
                  id="modal-ref"
                  className="input"
                  style={{ flex: 1, marginBottom: 0 }}
                  value={reference}
                  onChange={(e) => { setReference(e.target.value); idemRef.current = newKey(); }}
                  placeholder="FT24337ABC12"
                />
                <button type="button" className="btn small ghost" onClick={pasteRef}>{l.paste}</button>
              </div>
            </FormField>

            <FormField label={l.slip} htmlFor="modal-slip">
              <input
                id="modal-slip"
                className="input"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => { setFile(e.target.files?.[0] ?? null); idemRef.current = newKey(); }}
              />
            </FormField>

            {simEnabled && (
              <label className="row">
                <input
                  type="checkbox"
                  checked={simulated}
                  onChange={(e) => { setSimulated(e.target.checked); idemRef.current = newKey(); }}
                />
                <span className="muted">{l.simToggle}</span>
              </label>
            )}

            {err && <StatusNotice tone="coral" message={err.msg} badge={err.badge} />}
            {result && <StatusNotice tone={result.tone} message={result.text} badge={result.badge} />}

            <button type="button" className="btn emerald block" disabled={busy} onClick={submit}>
              {busy ? l.sending : l.submit}
            </button>
          </>
        )}

        <div style={{ marginTop: 10, textAlign: "center" }}>
          <Link href="/wallet" onClick={onClose}>{l.openWallet}</Link>
        </div>
      </div>
    </div>
  );
}
