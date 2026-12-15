"use client";
import { useEffect, useState, type FormEvent } from "react";
import BrandLogo from "../../src/components/BrandLogo";
import { useRouter } from "next/navigation";
import { signInWithCustomToken } from "firebase/auth";
import { auth, configIssues } from "../../src/lib/firebase";
import { FormField, StatusNotice, ThemeSwitch, homeFor, useLang } from "../../src/ui";
import { MSG, emailProblem, passwordProblem } from "../../src/lib/authErrors";
import { normalizePhone } from "../../src/lib/phone";
import { failText, registerStart, registerVerify, type Method } from "../../src/lib/authApi";
import { normalizePromptCode, promptCodeProblem } from "../../src/lib/promptCode";

const T = {
  en: {
    title: "Create account", byPhone: "Phone number", byEmail: "Email",
    name: "Full name (optional)", phone: "Phone number", phoneHint: "Ethiopian mobile, for example 0912345678",
    phoneBad: "Enter a valid Ethiopian mobile number (09... or 07...).",
    email: "Email", phoneOpt: "Phone number (optional)", password: "Password", confirm: "Confirm password", show: "Show password",
    mismatch: "The two passwords are not the same.",
    next: "Continue", toLogin: "Already have an account? Log in",
    tgTitle: "Confirm your phone on Telegram", tg1: "Tap the button to open Telegram, then tap Start.",
    tg2: "Tap \"Share my phone number\". The bot sends you a 6-digit code.", tg3: "Come back here and type the code.",
    openTg: "Open Telegram", emailTitle: "Check your email", emailSent: "We sent a 6-digit code to",
    code: "6-digit code", finish: "Create my account", back: "Change details", again: "Start again", againIn: "Start again in",
    resend: "Send a new code", footer: "18+ only. Play responsibly.",
    badCode: "Enter the 6 digits.",
    ak: "AK invite code", akHint: "Required. New here? Ask an existing customer or your inviter (agent) for their code. It looks like AK1234567.",
    akRequired: "Enter the AK invite code to continue.", akBad: "The code must be AK followed by 7 digits, for example AK1234567.",
  },
  am: {
    title: "መለያ ፍጠር", byPhone: "ስልክ ቁጥር", byEmail: "ኢሜይል",
    name: "ሙሉ ስም (አማራጭ)", phone: "ስልክ ቁጥር", phoneHint: "የኢትዮጵያ ሞባይል ቁጥር፣ ለምሳሌ 0912345678",
    phoneBad: "ትክክለኛ የኢትዮጵያ ሞባይል ቁጥር ያስገቡ (09... ወይም 07...)።",
    email: "ኢሜይል", phoneOpt: "ስልክ ቁጥር (አማራጭ)", password: "የይለፍ ቃል", confirm: "የይለፍ ቃል ያረጋግጡ", show: "የይለፍ ቃል አሳይ",
    mismatch: "ሁለቱ የይለፍ ቃሎች አይመሳሰሉም።",
    next: "ቀጥል", toLogin: "መለያ አለዎት? ይግቡ",
    tgTitle: "ስልክዎን በቴሌግራም ያረጋግጡ", tg1: "ቁልፉን ተጭነው ቴሌግራም ይክፈቱ፣ ከዚያ Start ይጫኑ።",
    tg2: "«ስልክ ቁጥሬን አጋራ» ይጫኑ። ቦቱ ባለ 6 አሃዝ ኮድ ይልክልዎታል።", tg3: "ወደዚህ ተመልሰው ኮዱን ያስገቡ።",
    openTg: "ቴሌግራም ክፈት", emailTitle: "ኢሜይልዎን ይመልከቱ", emailSent: "ባለ 6 አሃዝ ኮድ ወደዚህ ልከናል፦",
    code: "ባለ 6 አሃዝ ኮድ", finish: "መለያዬን ፍጠር", back: "መረጃ ቀይር", again: "እንደገና ጀምር", againIn: "እንደገና ለመጀመር",
    resend: "አዲስ ኮድ ላክ", footer: "ከ18 ዓመት በላይ ብቻ። በኃላፊነት ይጫወቱ።",
    badCode: "6 አሃዞችን ያስገቡ።",
    ak: "የAK መጋበዣ ኮድ", akHint: "ግዴታ ነው። አዲስ ነዎት? ከነባር ደንበኛ ወይም ከጋባዥዎ (ወኪል) ኮዳቸውን ይጠይቁ። ለምሳሌ AK1234567።",
    akRequired: "ለመቀጠል የAK መጋበዣ ኮድ ያስገቡ።", akBad: "ኮዱ AK እና 7 አሃዞች መሆን አለበት፣ ለምሳሌ AK1234567።",
  },
};

export default function Register() {
  const router = useRouter();
  const { lang, toggle } = useLang();
  const s = T[lang];
  const [mounted, setMounted] = useState(false);
  const [method, setMethod] = useState<Method>("telegram");
  const [step, setStep] = useState<"form" | "code">("form");
  const [fullName, setFullName] = useState("");
  const [promptCode, setPromptCode] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [challengeId, setChallengeId] = useState("");
  const [deepLink, setDeepLink] = useState("");
  const [otp, setOtp] = useState("");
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

  const start = () => run(async () => {
    const phoneOk = normalizePhone(phone);
    const akProblem = promptCodeProblem(promptCode);          // the server checks it again; this only saves a round trip
    if (akProblem) throw bad(akProblem === "required" ? s.akRequired : s.akBad);
    const ak = normalizePromptCode(promptCode);
    if (method === "telegram" && !phoneOk) throw bad(s.phoneBad);
    if (method === "email") {
      const p = emailProblem(email);
      if (p) throw bad(MSG[lang][p]);
      if (phone.trim() && !phoneOk) throw bad(s.phoneBad);
    }
    const pw = passwordProblem(password);
    if (pw) throw bad(MSG[lang][pw]);
    if (password !== confirm) throw bad(s.mismatch);
    const r = await registerStart(method === "telegram"
      ? { method, phone: phoneOk!, password, fullName: fullName.trim() || undefined, promptCode: ak }
      : { method, email: email.trim(), phone: phoneOk ?? undefined, password, fullName: fullName.trim() || undefined, promptCode: ak });
    setChallengeId(r.challengeId);
    setDeepLink(r.deepLink ?? "");
    setOtp("");
    setWait(30);
    setStep("code");
  });

  const finish = () => run(async () => {
    if (!/^\d{6}$/.test(otp.trim())) throw bad(s.badCode);
    const r = await registerVerify({ challengeId, otp: otp.trim(), password });
    await signInWithCustomToken(auth, r.customToken);
    router.replace(homeFor(r.user.role));
  });

  const submit = (e: FormEvent) => { e.preventDefault(); if (busy) return; if (step === "form") start(); else finish(); };
  const change = (m: Method) => { setMethod(m); setNote(null); };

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
        <form onSubmit={submit} noValidate>
          {step === "form" ? (
            <>
              <h3 style={{ marginTop: 0 }}>{s.title}</h3>
              <div className="row-wrap" style={{ marginBottom: 12 }}>
                <button type="button" className={`btn small${method === "telegram" ? "" : " ghost"}`} onClick={() => change("telegram")}>{s.byPhone}</button>
                <button type="button" className={`btn small${method === "email" ? "" : " ghost"}`} onClick={() => change("email")}>{s.byEmail}</button>
              </div>

              <FormField label={s.ak + " *"} htmlFor="ak">
                <input id="ak" className="input" required aria-required="true" autoComplete="off" autoCapitalize="characters" spellCheck={false}
                  maxLength={14} inputMode="text" suppressHydrationWarning value={promptCode} placeholder="AK1234567"
                  onChange={(e) => setPromptCode(e.target.value.toUpperCase())} style={{ letterSpacing: 1, fontWeight: 600 }} />
                <small className="muted">{s.akHint}</small>
              </FormField>

              <FormField label={s.name} htmlFor="name">
                <input id="name" className="input" autoComplete="name" suppressHydrationWarning value={fullName} onChange={(e) => setFullName(e.target.value)} />
              </FormField>

              {method === "email" && (
                <FormField label={s.email} htmlFor="email">
                  <input id="email" className="input" type="email" inputMode="email" autoComplete="email" autoCapitalize="none"
                    suppressHydrationWarning value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
                </FormField>
              )}

              <FormField label={method === "telegram" ? s.phone : s.phoneOpt} htmlFor="phone">
                <input id="phone" className="input" type="tel" inputMode="tel" autoComplete="tel"
                  suppressHydrationWarning value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="09XXXXXXXX" />
                <small className="muted">{s.phoneHint}</small>
              </FormField>

              <FormField label={s.password} htmlFor="pw">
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

              <button className="btn block" type="submit" disabled={busy}>{s.next}</button>
              <button className="linkbtn" type="button" onClick={() => router.push("/")}>{s.toLogin}</button>
            </>
          ) : (
            <>
              <h3 style={{ marginTop: 0 }}>{method === "telegram" ? s.tgTitle : s.emailTitle}</h3>
              {method === "telegram" ? (
                <>
                  <ol className="muted" style={{ paddingLeft: 20, marginTop: 0 }}>
                    <li>{s.tg1}</li><li>{s.tg2}</li><li>{s.tg3}</li>
                  </ol>
                  {deepLink && <a className="btn emerald block" href={deepLink} target="_blank" rel="noopener noreferrer">{s.openTg}</a>}
                </>
              ) : (
                <p>{s.emailSent} <b>{email.trim()}</b></p>
              )}

              <FormField label={s.code} htmlFor="otp">
                <input id="otp" className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]*"
                  suppressHydrationWarning value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))} placeholder="123456" />
              </FormField>
              <button className="btn block" type="submit" disabled={busy || otp.length !== 6}>{s.finish}</button>
              <button className="btn block ghost" type="button" style={{ marginTop: 10 }} disabled={busy || wait > 0} onClick={start}>
                {wait > 0 ? `${s.againIn} ${wait}s` : method === "telegram" ? s.again : s.resend}
              </button>
              <button className="linkbtn" type="button" onClick={() => { setStep("form"); setNote(null); }}>{s.back}</button>
            </>
          )}
        </form>
        {note && <div style={{ marginTop: 12 }}><StatusNotice tone={note.ok ? "emerald" : "coral"} message={note.text} /></div>}
      </div>
      <p className="muted">{s.footer}</p>
    </main>
  );
}
