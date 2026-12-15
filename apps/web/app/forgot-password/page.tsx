"use client";
import { useEffect, useState, type FormEvent } from "react";
import BrandLogo from "../../src/components/BrandLogo";
import { useRouter } from "next/navigation";
import { configIssues } from "../../src/lib/firebase";
import { FormField, StatusNotice, ThemeSwitch, useLang } from "../../src/ui";
import { MSG, emailProblem, passwordProblem } from "../../src/lib/authErrors";
import { normalizePhone } from "../../src/lib/phone";
import { failText, forgotConfirm, forgotStart, type Method } from "../../src/lib/authApi";

const T = {
  en: {
    title: "Reset password", byPhone: "Phone number", byEmail: "Email",
    helpPhone: "We send a 6-digit code to your Telegram chat with the AKbet bot. This works for accounts created with a phone number.",
    helpEmail: "We send a 6-digit code to your email.",
    phone: "Phone number", phoneHint: "Ethiopian mobile, for example 0912345678",
    phoneBad: "Enter a valid Ethiopian mobile number (09... or 07...).", email: "Email",
    send: "Send code", sentTitle: "Enter the code", sentText: "If an account matches, we sent a 6-digit code. It expires in 10 minutes.",
    code: "6-digit code", newPw: "New password", confirm: "Confirm new password", show: "Show password",
    mismatch: "The two passwords are not the same.", badCode: "Enter the 6 digits.",
    save: "Change password", again: "Send a new code", againIn: "Send again in", back: "Back to log in", change: "Change details",
    doneTitle: "Password changed", doneText: "Log in with your new password.", login: "Log in", footer: "18+ only. Play responsibly.",
  },
  am: {
    title: "የይለፍ ቃል መቀየር", byPhone: "ስልክ ቁጥር", byEmail: "ኢሜይል",
    helpPhone: "ባለ 6 አሃዝ ኮድ በቴሌግራም ከ AKbet ቦት ጋር ባለዎት ውይይት ውስጥ እንልካለን። በስልክ ቁጥር ለተከፈቱ መለያዎች ይሰራል።",
    helpEmail: "ባለ 6 አሃዝ ኮድ ወደ ኢሜይልዎ እንልካለን።",
    phone: "ስልክ ቁጥር", phoneHint: "የኢትዮጵያ ሞባይል ቁጥር፣ ለምሳሌ 0912345678",
    phoneBad: "ትክክለኛ የኢትዮጵያ ሞባይል ቁጥር ያስገቡ (09... ወይም 07...)።", email: "ኢሜይል",
    send: "ኮድ ላክ", sentTitle: "ኮዱን ያስገቡ", sentText: "መለያ ካለ ባለ 6 አሃዝ ኮድ ልከናል። በ10 ደቂቃ ውስጥ ጊዜው ያልፋል።",
    code: "ባለ 6 አሃዝ ኮድ", newPw: "አዲስ የይለፍ ቃል", confirm: "አዲሱን የይለፍ ቃል ያረጋግጡ", show: "የይለፍ ቃል አሳይ",
    mismatch: "ሁለቱ የይለፍ ቃሎች አይመሳሰሉም።", badCode: "6 አሃዞችን ያስገቡ።",
    save: "የይለፍ ቃል ቀይር", again: "አዲስ ኮድ ላክ", againIn: "እንደገና ለመላክ", back: "ወደ መግቢያ ተመለስ", change: "መረጃ ቀይር",
    doneTitle: "የይለፍ ቃል ተቀይሯል", doneText: "በአዲሱ የይለፍ ቃል ይግቡ።", login: "ይግቡ", footer: "ከ18 ዓመት በላይ ብቻ። በኃላፊነት ይጫወቱ።",
  },
};

export default function ForgotPassword() {
  const router = useRouter();
  const { lang, toggle } = useLang();
  const s = T[lang];
  const [mounted, setMounted] = useState(false);
  const [method, setMethod] = useState<Method>("telegram");
  const [step, setStep] = useState<"ask" | "code" | "done">("ask");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [otp, setOtp] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [issues, setIssues] = useState<string[]>([]);

  useEffect(() => { setMounted(true); setIssues(configIssues()); }, []);
  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t); }, [wait]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setNote(null);
    try { await fn(); }
    catch (e: any) { setNote({ ok: false, text: e?.code === "form" ? e.message : failText(e, lang) }); }
    setBusy(false);
  };
  const bad = (message: string) => ({ code: "form", message });

  const ask = () => run(async () => {
    let body;
    if (method === "telegram") {
      const p = normalizePhone(phone);
      if (!p) throw bad(s.phoneBad);
      body = { method, phone: p };
    } else {
      const pr = emailProblem(email);
      if (pr) throw bad(MSG[lang][pr]);
      body = { method, email: email.trim() };
    }
    const r = await forgotStart(body);
    setChallengeId(r.challengeId);   // the server always answers the same way, whether or not an account exists
    setOtp("");
    setWait(30);
    setStep("code");
    setNote({ ok: true, text: s.sentText });
  });

  const save = () => run(async () => {
    if (!/^\d{6}$/.test(otp.trim())) throw bad(s.badCode);
    const pw = passwordProblem(password);
    if (pw) throw bad(MSG[lang][pw]);
    if (password !== confirm) throw bad(s.mismatch);
    await forgotConfirm({ challengeId, otp: otp.trim(), newPassword: password });
    setStep("done");
  });

  const submit = (e: FormEvent) => { e.preventDefault(); if (busy) return; if (step === "ask") ask(); else if (step === "code") save(); };

  if (!mounted) {
    return (
      <main className="wrap" style={{ paddingTop: 40 }}>
        <div className="top"><h1 className="brand-h1"><BrandLogo priority /></h1></div>
        <div className="card"><h3 style={{ marginTop: 0 }}>{T.en.title}</h3><p className="muted" style={{ margin: 0 }}>...</p></div>
      </main>
    );
  }

  return (
    <main className="wrap" style={{ paddingTop: 40 }}>
      <div className="top">
        <h1 className="brand-h1"><BrandLogo priority /></h1>
        <div className="row-wrap">
          <ThemeSwitch />
          <button className="btn small ghost" type="button" onClick={toggle}>{lang === "en" ? "አማርኛ" : "English"}</button>
        </div>
      </div>

      {issues.length > 0 && (
        <div className="card" style={{ marginBottom: 12 }}>
          <StatusNotice tone="coral" message={`Deployment problem: ${issues.join(" ")}`} />
        </div>
      )}

      <div className="card">
        {step === "done" ? (
          <>
            <h3 style={{ marginTop: 0 }}>{s.doneTitle}</h3>
            <p>{s.doneText}</p>
            <button className="btn block" type="button" onClick={() => router.replace("/")}>{s.login}</button>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            <h3 style={{ marginTop: 0 }}>{step === "ask" ? s.title : s.sentTitle}</h3>

            {step === "ask" ? (
              <>
                <div className="row-wrap" style={{ marginBottom: 12 }}>
                  <button type="button" className={`btn small${method === "telegram" ? "" : " ghost"}`} onClick={() => { setMethod("telegram"); setNote(null); }}>{s.byPhone}</button>
                  <button type="button" className={`btn small${method === "email" ? "" : " ghost"}`} onClick={() => { setMethod("email"); setNote(null); }}>{s.byEmail}</button>
                </div>
                <p className="muted">{method === "telegram" ? s.helpPhone : s.helpEmail}</p>
                {method === "telegram" ? (
                  <FormField label={s.phone} htmlFor="phone">
                    <input id="phone" className="input" type="tel" inputMode="tel" autoComplete="tel"
                      suppressHydrationWarning value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="09XXXXXXXX" />
                    <small className="muted">{s.phoneHint}</small>
                  </FormField>
                ) : (
                  <FormField label={s.email} htmlFor="email">
                    <input id="email" className="input" type="email" inputMode="email" autoComplete="email" autoCapitalize="none"
                      suppressHydrationWarning value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
                  </FormField>
                )}
                <button className="btn block" type="submit" disabled={busy}>{s.send}</button>
              </>
            ) : (
              <>
                <FormField label={s.code} htmlFor="otp">
                  <input id="otp" className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]*"
                    suppressHydrationWarning value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))} placeholder="123456" />
                </FormField>
                <FormField label={s.newPw} htmlFor="pw">
                  <input id="pw" className="input" type={show ? "text" : "password"} autoComplete="new-password"
                    suppressHydrationWarning value={password} onChange={(e) => setPassword(e.target.value)} />
                </FormField>
                <FormField label={s.confirm} htmlFor="pw2">
                  <input id="pw2" className="input" type={show ? "text" : "password"} autoComplete="new-password"
                    suppressHydrationWarning value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                </FormField>
                <label className="row muted">
                  <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> {s.show}
                </label>
                <button className="btn block" type="submit" disabled={busy || otp.length !== 6}>{s.save}</button>
                <button className="btn block ghost" type="button" style={{ marginTop: 10 }} disabled={busy || wait > 0} onClick={ask}>
                  {wait > 0 ? `${s.againIn} ${wait}s` : s.again}
                </button>
                <button className="linkbtn" type="button" onClick={() => { setStep("ask"); setNote(null); }}>{s.change}</button>
              </>
            )}

            <button className="linkbtn" type="button" onClick={() => router.push("/")}>{s.back}</button>
          </form>
        )}
        {note && step !== "done" && <div style={{ marginTop: 12 }}><StatusNotice tone={note.ok ? "emerald" : "coral"} message={note.text} /></div>}
      </div>
      <p className="muted">{s.footer}</p>
    </main>
  );
}
