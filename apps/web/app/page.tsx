"use client";
import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  createUserWithEmailAndPassword, GoogleAuthProvider, sendEmailVerification, sendPasswordResetEmail,
  signInWithEmailAndPassword, signInWithPopup, signOut,
} from "firebase/auth";
import { auth, api, configIssues, explainError } from "../src/lib/firebase";
import { FormField, StatusNotice, ThemeSwitch, homeFor, useLang } from "../src/ui";
import { emailProblem, passwordProblem } from "../src/lib/authErrors";
import { PENDING_PHONE_KEY, normalizePhone } from "../src/lib/phone";

const T = {
  en: {
    login: "Log in", register: "Create account", email: "Email", password: "Password", confirm: "Confirm password",
    show: "Show password", forgot: "Forgot password?", sendReset: "Send reset link", back: "Back to log in",
    toRegister: "New here? Create an account", toLogin: "Already have an account? Log in",
    resetHelp: "Enter your email and we will send you a link to choose a new password.",
    resetSent: "If this email has an account, we sent a link to reset the password. Check your inbox and spam folder.",
    verifyTitle: "Check your email", cont: "Continue", resend: "Send link again", resendIn: "Send again in",
    other: "Use a different account", sentAgain: "Link sent. Check your inbox and spam folder.",
    verifyText: "We sent a link to confirm your email address to",
    verifyThen: "Open it, then tap Continue.", footer: "18+ only. Play responsibly.",
    phone: "Phone number", phoneHint: "Ethiopian mobile, for example 0912345678",
    phoneBad: "Enter a valid Ethiopian mobile number (09... or 07...).",
    google: "Continue with Google", or: "or",
    inApp: "Google sign-in does not work inside some apps (Telegram, Facebook, Instagram). If it fails, open this page in Safari or Chrome.",
  },
  am: {
    login: "ይግቡ", register: "መለያ ፍጠር", email: "ኢሜይል", password: "የይለፍ ቃል", confirm: "የይለፍ ቃል ያረጋግጡ",
    show: "የይለፍ ቃል አሳይ", forgot: "የይለፍ ቃል ረሱ?", sendReset: "የመቀየሪያ ሊንክ ላክ", back: "ወደ መግቢያ ተመለስ",
    toRegister: "አዲስ ነዎት? መለያ ይፍጠሩ", toLogin: "መለያ አለዎት? ይግቡ",
    resetHelp: "ኢሜይልዎን ያስገቡ፤ አዲስ የይለፍ ቃል ለመምረጥ ሊንክ እንልክልዎታለን።",
    resetSent: "ይህ ኢሜይል መለያ ካለው፣ የይለፍ ቃል መቀየሪያ ሊንክ ልከናል። የገቢ መልዕክት ሳጥንዎን እና የአይፈለጌ መልዕክት ሳጥንን ይመልከቱ።",
    verifyTitle: "ኢሜይልዎን ይመልከቱ", cont: "ቀጥል", resend: "ሊንኩን እንደገና ላክ", resendIn: "እንደገና ለመላክ",
    other: "ሌላ መለያ ይጠቀሙ", sentAgain: "ሊንኩ ተልኳል። የገቢ መልዕክት ሳጥንዎን እና የአይፈለጌ መልዕክት ሳጥንን ይመልከቱ።",
    verifyText: "ኢሜይልዎን ለማረጋገጥ ሊንክ ወደዚህ ልከናል፦",
    verifyThen: "ሊንኩን ይክፈቱ፣ ከዚያ ቀጥል ይጫኑ።", footer: "ከ18 ዓመት በላይ ብቻ። በኃላፊነት ይጫወቱ።",
    phone: "ስልክ ቁጥር", phoneHint: "የኢትዮጵያ ሞባይል ቁጥር፣ ለምሳሌ 0912345678",
    phoneBad: "ትክክለኛ የኢትዮጵያ ሞባይል ቁጥር ያስገቡ (09... ወይም 07...)።",
    google: "በ Google ይቀጥሉ", or: "ወይም",
    inApp: "Google መግቢያ በአንዳንድ መተግበሪያዎች (ቴሌግራም፣ ፌስቡክ፣ ኢንስታግራም) ውስጥ አይሰራም። ካልሰራ፣ ይህን ገጽ በ Safari ወይም Chrome ይክፈቱ።",
  },
};

type Mode = "login" | "register" | "reset" | "verify";

export default function Login() {
  const router = useRouter();
  const { lang, toggle } = useLang();
  const s = T[lang];
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [issues, setIssues] = useState<string[]>([]);
  const [inApp, setInApp] = useState(false);

  useEffect(() => {
    setMounted(true);
    setIssues(configIssues());
    // Best-effort guess: Google refuses sign-in inside many in-app browsers.
    setInApp(/FBAN|FBAV|Instagram|Telegram|Snapchat|TikTok|Line\/|MicroMessenger|; wv\)/i.test(navigator.userAgent));
  }, []);
  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t); }, [wait]);

  useEffect(() => {
    (async () => {
      await auth.authStateReady();
      if (auth.currentUser) {
        setEmail(auth.currentUser.email ?? "");
        try { await enter(); } catch (e: any) { setNote({ ok: false, text: await explainError(e, lang) }); }
      }
    })();
  }, []);

  // Customers with an unconfirmed email now get in ("limited mode": they can look around but not deposit, bet or withdraw).
  // Staff still need a confirmed email, so for them the API answers EMAIL_NOT_VERIFIED and the "check your email" step shows.
  async function enter() {
    try {
      const me = await api("/me");
      router.replace(homeFor(me.role));
    } catch (e: any) {
      if (e?.code === "EMAIL_NOT_VERIFIED") { setMode("verify"); return; }
      if (e?.status === 401 && e?.code !== "APP_CHECK_REQUIRED" && e?.code !== "APP_CHECK_FAILED") {
        await signOut(auth);
        setMode("login");
        throw e;
      }
      throw e;
    }
  }

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setNote(null);
    try {
      const problems = configIssues();   // missing/wrong NEXT_PUBLIC_* values: say so instead of a vague network error
      if (problems.length) { setIssues(problems); throw { code: "app/config", message: problems.join(" ") }; }
      await fn();
    } catch (e: any) {
      console.warn("[AKbet] login flow failed:", e?.code, e?.message, e);
      const own = e?.code === "app/config" || e?.code === "app/msg";   // texts we wrote ourselves
      setNote({ ok: false, text: own ? e.message : await explainError(e, lang) });
    }
    setBusy(false);
  };

  const doLogin = () => run(async () => {
    if (emailProblem(email)) throw { code: "auth/invalid-email" };
    if (!password) throw { code: "auth/missing-password" };
    await signInWithEmailAndPassword(auth, email.trim(), password);
    await enter();
  });

  const doRegister = () => run(async () => {
    if (emailProblem(email)) throw { code: "auth/invalid-email" };
    const phoneOk = normalizePhone(phone);
    if (!phoneOk) throw { code: "app/msg", message: s.phoneBad };   // checked BEFORE the account is created
    if (passwordProblem(password)) throw { code: "auth/weak-password" };
    if (password !== confirm) throw { code: "app/mismatch" };
    const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
    // The phone is saved to the account only after the email is confirmed (so nobody can park someone else's
    // number with an unconfirmed account). Until then it waits on this device; the banner saves it.
    try { localStorage.setItem(PENDING_PHONE_KEY, phoneOk); } catch {}
    try { await sendEmailVerification(cred.user); setWait(30); } catch {}
    // The account now exists: signed in automatically. If the API is slow or unreachable the person must not be
    // left on the register form (retrying would say "email already in use").
    setMode("verify");
    await enter();
  });

  const doGoogle = () => run(async () => {
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
    } catch (e: any) {
      if (e?.code === "auth/popup-closed-by-user" || e?.code === "auth/cancelled-popup-request") return;   // person changed their mind
      throw e;
    }
    await enter();
  });

  const doReset = () => run(async () => {
    if (emailProblem(email)) throw { code: "auth/invalid-email" };
    try { await sendPasswordResetEmail(auth, email.trim()); }
    catch (e: any) { if (e?.code !== "auth/user-not-found") throw e; }
    setNote({ ok: true, text: s.resetSent });
  });

  const doContinue = () => run(async () => {
    const u = auth.currentUser;
    if (!u) { setMode("login"); return; }
    await u.reload();
    await u.getIdToken(true);
    if (!u.emailVerified) throw { code: "app/not-verified" };
    await enter();
  });

  const doResend = () => run(async () => {
    const u = auth.currentUser;
    if (!u) { setMode("login"); return; }
    await sendEmailVerification(u);
    setWait(30);
    setNote({ ok: true, text: s.sentAgain });
  });

  const otherAccount = async () => { await signOut(auth); setMode("login"); setPassword(""); setConfirm(""); setNote(null); };
  const go = (m: Mode) => { setMode(m); setNote(null); };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (mode === "login") doLogin(); else if (mode === "register") doRegister(); else if (mode === "reset") doReset();
  };

  if (!mounted) {
    return (
      <main className="wrap" style={{ paddingTop: 40 }}>
        <div className="top">
          <h1 style={{ fontSize: 34, margin: 0 }}>AKbet</h1>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>{T.en.login}</h3>
          <p className="muted" style={{ margin: 0 }}>...</p>
        </div>
        <p className="muted">{T.en.footer}</p>
      </main>
    );
  }

  return (
    <main className="wrap" style={{ paddingTop: 40 }}>
      <div className="top">
        <h1 style={{ fontSize: 34, margin: 0 }}>AKbet</h1>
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
        {mode === "verify" ? (
          <>
            <h3 style={{ marginTop: 0 }}>{s.verifyTitle}</h3>
            <p>{s.verifyText} <b>{auth.currentUser?.email ?? email}</b>. {s.verifyThen}</p>
            <button className="btn emerald block" type="button" disabled={busy} onClick={doContinue}>{s.cont}</button>
            <button className="btn block ghost" type="button" style={{ marginTop: 10 }} disabled={busy || wait > 0} onClick={doResend}>
              {wait > 0 ? `${s.resendIn} ${wait}s` : s.resend}
            </button>
            <button className="linkbtn" type="button" onClick={otherAccount}>{s.other}</button>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            <h3 style={{ marginTop: 0 }}>{mode === "login" ? s.login : mode === "register" ? s.register : s.forgot}</h3>
            {mode === "reset" && <p className="muted">{s.resetHelp}</p>}

            <FormField label={s.email} htmlFor="email">
              <input
                id="email"
                className="input"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                suppressHydrationWarning
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
              />
            </FormField>

            {mode === "register" && (
              <FormField label={s.phone} htmlFor="phone">
                <input
                  id="phone"
                  className="input"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  suppressHydrationWarning
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="09XXXXXXXX"
                />
                <small className="muted">{s.phoneHint}</small>
              </FormField>
            )}

            {mode !== "reset" && (
              <FormField label={s.password} htmlFor="pw">
                <input
                  id="pw"
                  className="input"
                  type={show ? "text" : "password"}
                  suppressHydrationWarning
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </FormField>
            )}

            {mode === "register" && (
              <FormField label={s.confirm} htmlFor="pw2">
                <input
                  id="pw2"
                  className="input"
                  type={show ? "text" : "password"}
                  autoComplete="new-password"
                  suppressHydrationWarning
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </FormField>
            )}

            {mode !== "reset" && (
              <label className="row muted">
                <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> {s.show}
              </label>
            )}

            <button className="btn block" type="submit" disabled={busy}>
              {mode === "login" ? s.login : mode === "register" ? s.register : s.sendReset}
            </button>

            {mode !== "reset" && (
              <>
                <p className="muted" style={{ textAlign: "center", margin: "12px 0" }}>{s.or}</p>
                <button className="btn block ghost" type="button" disabled={busy} onClick={doGoogle}>{s.google}</button>
                {inApp && <p className="muted" style={{ marginTop: 8 }}>{s.inApp}</p>}
              </>
            )}

            {mode === "login" && <button className="linkbtn" type="button" onClick={() => go("reset")}>{s.forgot}</button>}
            {mode === "reset" && <button className="linkbtn" type="button" onClick={() => go("login")}>{s.back}</button>}
            {mode !== "reset" && (
              <div>
                <button className="linkbtn" type="button" onClick={() => go(mode === "login" ? "register" : "login")}>
                  {mode === "login" ? s.toRegister : s.toLogin}
                </button>
              </div>
            )}
          </form>
        )}
        {note && (
          <div style={{ marginTop: 12 }}>
            <StatusNotice tone={note.ok ? "emerald" : "coral"} message={note.text} />
          </div>
        )}
      </div>
      <p className="muted">{s.footer}</p>
    </main>
  );
}
