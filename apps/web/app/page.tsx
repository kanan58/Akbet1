"use client";
import { useEffect, useState, type FormEvent } from "react";
import BrandLogo from "../src/components/BrandLogo";
import { useRouter } from "next/navigation";
import {
  GoogleAuthProvider, sendEmailVerification, signInWithEmailAndPassword, signInWithPopup, signOut,
} from "firebase/auth";
import { auth, api, configIssues, explainError } from "../src/lib/firebase";
import { FormField, StatusNotice, ThemeSwitch, homeFor, useLang } from "../src/ui";
import { loginEmailFor } from "../src/lib/authApi";

// Sign-up and password reset now live on their own screens (/register and /forgot-password, both with a 6-digit code).
// This page only logs in: with a phone number (accounts made with Telegram) or an email, plus Google.
const T = {
  en: {
    login: "Log in", id: "Phone number or email", idHint: "For example 0912345678 or name@example.com",
    idBad: "Enter your email, or an Ethiopian mobile number (09... or 07...).",
    password: "Password", show: "Show password", forgot: "Forgot password?", toRegister: "New here? Create an account",
    verifyTitle: "Check your email", cont: "Continue", resend: "Send link again", resendIn: "Send again in",
    other: "Use a different account", sentAgain: "Link sent. Check your inbox and spam folder.",
    verifyText: "We sent a link to confirm your email address to", verifyThen: "Open it, then tap Continue.",
    footer: "18+ only. Play responsibly.", google: "Continue with Google", or: "or",
    inApp: "Google sign-in does not work inside some apps (Telegram, Facebook, Instagram). If it fails, open this page in Safari or Chrome.",
  },
  am: {
    login: "ይግቡ", id: "ስልክ ቁጥር ወይም ኢሜይል", idHint: "ለምሳሌ 0912345678 ወይም name@example.com",
    idBad: "ኢሜይልዎን ወይም የኢትዮጵያ ሞባይል ቁጥር ያስገቡ (09... ወይም 07...)።",
    password: "የይለፍ ቃል", show: "የይለፍ ቃል አሳይ", forgot: "የይለፍ ቃል ረሱ?", toRegister: "አዲስ ነዎት? መለያ ይፍጠሩ",
    verifyTitle: "ኢሜይልዎን ይመልከቱ", cont: "ቀጥል", resend: "ሊንኩን እንደገና ላክ", resendIn: "እንደገና ለመላክ",
    other: "ሌላ መለያ ይጠቀሙ", sentAgain: "ሊንኩ ተልኳል። የገቢ መልዕክት ሳጥንዎን እና የአይፈለጌ መልዕክት ሳጥንን ይመልከቱ።",
    verifyText: "ኢሜይልዎን ለማረጋገጥ ሊንክ ወደዚህ ልከናል፦", verifyThen: "ሊንኩን ይክፈቱ፣ ከዚያ ቀጥል ይጫኑ።",
    footer: "ከ18 ዓመት በላይ ብቻ። በኃላፊነት ይጫወቱ።", google: "በ Google ይቀጥሉ", or: "ወይም",
    inApp: "Google መግቢያ በአንዳንድ መተግበሪያዎች (ቴሌግራም፣ ፌስቡክ፣ ኢንስታግራም) ውስጥ አይሰራም። ካልሰራ፣ ይህን ገጽ በ Safari ወይም Chrome ይክፈቱ።",
  },
};

type Mode = "login" | "verify";

export default function Login() {
  const router = useRouter();
  const { lang, toggle } = useLang();
  const s = T[lang];
  const [mode, setMode] = useState<Mode>("login");
  const [ident, setIdent] = useState("");
  const [password, setPassword] = useState("");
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
        try { await enter(); } catch (e: any) { setNote({ ok: false, text: await explainError(e, lang) }); }
      }
    })();
  }, []);

  // Customers with an unconfirmed email get in ("limited mode"). Staff still need a confirmed email, so for them the API
  // answers EMAIL_NOT_VERIFIED and the "check your email" step shows. Phone-only accounts are marked verified at sign-up.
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
    const loginEmail = loginEmailFor(ident);
    if (!loginEmail) throw { code: "app/msg", message: s.idBad };
    if (!password) throw { code: "auth/missing-password" };
    await signInWithEmailAndPassword(auth, loginEmail, password);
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

  const otherAccount = async () => { await signOut(auth); setMode("login"); setPassword(""); setNote(null); };

  const submit = (e: FormEvent) => { e.preventDefault(); if (!busy) doLogin(); };

  if (!mounted) {
    return (
      <main className="wrap" style={{ paddingTop: 40 }}>
        <div className="top">
          <h1 className="brand-h1"><BrandLogo priority /></h1>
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
        {mode === "verify" ? (
          <>
            <h3 style={{ marginTop: 0 }}>{s.verifyTitle}</h3>
            <p>{s.verifyText} <b>{auth.currentUser?.email ?? ""}</b>. {s.verifyThen}</p>
            <button className="btn emerald block" type="button" disabled={busy} onClick={doContinue}>{s.cont}</button>
            <button className="btn block ghost" type="button" style={{ marginTop: 10 }} disabled={busy || wait > 0} onClick={doResend}>
              {wait > 0 ? `${s.resendIn} ${wait}s` : s.resend}
            </button>
            <button className="linkbtn" type="button" onClick={otherAccount}>{s.other}</button>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            <h3 style={{ marginTop: 0 }}>{s.login}</h3>

            <FormField label={s.id} htmlFor="ident">
              <input
                id="ident"
                className="input"
                type="text"
                inputMode="email"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                suppressHydrationWarning
                value={ident}
                onChange={(e) => setIdent(e.target.value)}
                placeholder="09XXXXXXXX / name@example.com"
              />
              <small className="muted">{s.idHint}</small>
            </FormField>

            <FormField label={s.password} htmlFor="pw">
              <input
                id="pw"
                className="input"
                type={show ? "text" : "password"}
                suppressHydrationWarning
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </FormField>

            <label className="row muted">
              <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> {s.show}
            </label>

            <button className="btn block" type="submit" disabled={busy}>{s.login}</button>

            <p className="muted" style={{ textAlign: "center", margin: "12px 0" }}>{s.or}</p>
            <button className="btn block ghost" type="button" disabled={busy} onClick={doGoogle}>{s.google}</button>
            {inApp && <p className="muted" style={{ marginTop: 8 }}>{s.inApp}</p>}

            <button className="linkbtn" type="button" onClick={() => router.push("/forgot-password")}>{s.forgot}</button>
            <div>
              <button className="linkbtn" type="button" onClick={() => router.push("/register")}>{s.toRegister}</button>
            </div>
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
