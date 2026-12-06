"use client";
import { useEffect, useState, type FormEvent } from "react";
import { usePathname } from "next/navigation";
import { onAuthStateChanged, sendEmailVerification } from "firebase/auth";
import { auth, api } from "../lib/firebase";
import { FormField, useLang } from "../ui";
import { PENDING_PHONE_KEY, normalizePhone } from "../lib/phone";

// Shown to signed-in CUSTOMERS on every page except the login page:
//  1. email not confirmed yet -> "limited mode" notice (they can look around, not deposit/bet/withdraw)
//  2. email confirmed but no phone number saved -> "add your phone number" form (needed before the first deposit)
// The server enforces both rules. This banner only explains them and helps the person finish.

const T = {
  en: {
    verifyTitle: "Confirm your email",
    verifyText: "Open the link we sent to",
    verifyNeed: "You can look around, but you need a confirmed email to deposit, bet or withdraw.",
    confirmed: "I've confirmed", resend: "Send link again", resendIn: "Send again in",
    notYet: "Not confirmed yet. Open the link in your email first.", sent: "Link sent. Check your inbox and spam folder.",
    phoneTitle: "Add your phone number",
    phoneText: "Needed before your first deposit. One account per number.",
    phoneLabel: "Phone number", phoneBad: "Enter a valid Ethiopian mobile number (09... or 07...).",
    save: "Save", saving: "Saving...", saved: "Saved.", failed: "Could not save. Try again.",
  },
  am: {
    verifyTitle: "ኢሜይልዎን ያረጋግጡ",
    verifyText: "የላክንልዎትን ሊንክ ይክፈቱ፦",
    verifyNeed: "ገጹን ማየት ይችላሉ፤ ነገር ግን ገንዘብ ለማስገባት፣ ለመወራረድ ወይም ለማውጣት የተረጋገጠ ኢሜይል ያስፈልጋል።",
    confirmed: "አረጋግጫለሁ", resend: "ሊንኩን እንደገና ላክ", resendIn: "እንደገና ለመላክ",
    notYet: "ገና አልተረጋገጠም። መጀመሪያ በኢሜይልዎ ያለውን ሊንክ ይክፈቱ።", sent: "ሊንኩ ተልኳል። የገቢ መልዕክት ሳጥንዎን እና የአይፈለጌ መልዕክት ሳጥንን ይመልከቱ።",
    phoneTitle: "ስልክ ቁጥርዎን ያስገቡ",
    phoneText: "የመጀመሪያ ገንዘብ ከማስገባትዎ በፊት ያስፈልጋል። አንድ ስልክ ቁጥር ለአንድ መለያ ብቻ።",
    phoneLabel: "ስልክ ቁጥር", phoneBad: "ትክክለኛ የኢትዮጵያ ሞባይል ቁጥር ያስገቡ (09... ወይም 07...)።",
    save: "አስቀምጥ", saving: "በማስቀመጥ ላይ...", saved: "ተቀምጧል።", failed: "ማስቀመጥ አልተቻለም። እንደገና ይሞክሩ።",
  },
};

type Me = { role?: string; phone?: string | null };

export default function AccountBanner() {
  const pathname = usePathname();
  const { lang } = useLang();
  const s = T[lang];
  const [signedIn, setSignedIn] = useState(false);
  const [verified, setVerified] = useState(true);
  const [email, setEmail] = useState("");
  const [me, setMe] = useState<Me | null>(null);
  const [tick, setTick] = useState(0);
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(
    () =>
      onAuthStateChanged(auth, (u) => {
        setSignedIn(!!u);
        setVerified(u?.emailVerified === true);
        setEmail(u?.email ?? "");
        if (!u) setMe(null);
      }),
    []
  );

  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t); }, [wait]);

  // Who am I? (a read-only call: it works even before the email is confirmed)
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    api("/me")
      .then((m: Me) => { if (live) setMe(m); })
      .catch(() => { if (live) setMe(null); });   // staff with an unconfirmed email are handled by the login page
    return () => { live = false; };
  }, [signedIn, verified, tick]);

  // The phone typed at registration waited on this device. Once the email is confirmed, save it to the account.
  useEffect(() => {
    if (!me || me.role !== "customer" || !verified || me.phone) return;
    let pending: string | null = null;
    try { pending = localStorage.getItem(PENDING_PHONE_KEY); } catch {}
    if (!pending) return;
    (async () => {
      try {
        await api("/me/phone", { method: "PUT", body: JSON.stringify({ phone: pending }) });
      } catch (e: any) {
        if (e?.code !== "PHONE_ALREADY_SET") {
          if (e?.status === 400 || e?.status === 409) { try { localStorage.removeItem(PENDING_PHONE_KEY); } catch {} }
          setNote({ ok: false, text: e?.message ?? s.failed });
          return;
        }
      }
      try { localStorage.removeItem(PENDING_PHONE_KEY); } catch {}
      setTick((t) => t + 1);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, verified]);

  const checkConfirmed = async () => {
    setBusy(true);
    setNote(null);
    try {
      const u = auth.currentUser;
      if (u) {
        await u.reload();
        await u.getIdToken(true);
        const ok = auth.currentUser?.emailVerified === true;
        setVerified(ok);
        if (!ok) setNote({ ok: false, text: s.notYet });
      }
      setTick((t) => t + 1);
    } catch (e: any) {
      setNote({ ok: false, text: e?.message ?? s.failed });
    }
    setBusy(false);
  };

  const resend = async () => {
    const u = auth.currentUser;
    if (!u) return;
    setBusy(true);
    setNote(null);
    try { await sendEmailVerification(u); setWait(30); setNote({ ok: true, text: s.sent }); }
    catch (e: any) { setNote({ ok: false, text: e?.message ?? s.failed }); }
    setBusy(false);
  };

  const savePhone = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const p = normalizePhone(phone);
    if (!p) { setNote({ ok: false, text: s.phoneBad }); return; }
    setBusy(true);
    setNote(null);
    try {
      await api("/me/phone", { method: "PUT", body: JSON.stringify({ phone: p }) });
      setPhone("");
      setNote({ ok: true, text: s.saved });
      setTick((t) => t + 1);
    } catch (err: any) {
      setNote({ ok: false, text: err?.message ?? s.failed });
    }
    setBusy(false);
  };

  if (pathname === "/" || !signedIn || !me || me.role !== "customer") return null;
  const needEmail = !verified;
  const needPhone = verified && !me.phone;
  if (!needEmail && !needPhone) return null;

  return (
    <div className="card" role="status" style={{ margin: "8px 12px" }}>
      {needEmail ? (
        <>
          <b>{s.verifyTitle}</b>
          <p style={{ margin: "6px 0" }}>{s.verifyNeed}</p>
          <p className="muted" style={{ margin: "0 0 8px" }}>{s.verifyText} <b>{email}</b></p>
          <div className="row-wrap">
            <button className="btn small emerald" type="button" disabled={busy} onClick={checkConfirmed}>{s.confirmed}</button>
            <button className="btn small ghost" type="button" disabled={busy || wait > 0} onClick={resend}>
              {wait > 0 ? `${s.resendIn} ${wait}s` : s.resend}
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={savePhone} noValidate>
          <b>{s.phoneTitle}</b>
          <p className="muted" style={{ margin: "6px 0" }}>{s.phoneText}</p>
          <FormField label={s.phoneLabel} htmlFor="acct-phone">
            <input
              id="acct-phone"
              className="input"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="09XXXXXXXX"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </FormField>
          <button className="btn small" type="submit" disabled={busy}>{busy ? s.saving : s.save}</button>
        </form>
      )}
      {note && <p className={note.ok ? "ok" : "err"} role="status" style={{ marginBottom: 0 }}>{note.text}</p>}
    </div>
  );
}
