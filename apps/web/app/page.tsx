"use client";
import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  createUserWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail,
  signInWithEmailAndPassword, signOut,
} from "firebase/auth";
import { auth, api, configIssues, explainError } from "../src/lib/firebase";
import { FormField, StatusNotice, ThemeSwitch, homeFor, useLang } from "../src/ui";
import { emailProblem, passwordProblem } from "../src/lib/authErrors";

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
  },
  am: {
    login: "\u12ed\u130d\u1261", register: "\u1218\u1208\u12eb \u134d\u1320\u122d", email: "\u12a2\u121c\u12ed\u120d", password: "\u12e8\u12ed\u1208\u134d \u1243\u120d", confirm: "\u12e8\u12ed\u1208\u134d \u1243\u120d \u12eb\u1228\u130b\u130d\u1321",
    show: "\u12e8\u12ed\u1208\u134d \u1243\u120d \u12a0\u1233\u12ed", forgot: "\u12e8\u12ed\u1208\u134d \u1243\u120d \u1228\u1231?", sendReset: "\u12e8\u1218\u1240\u12e8\u122a\u12eb \u120a\u1295\u12ad \u120b\u12ad", back: "\u12c8\u12f0 \u1218\u130d\u1262\u12eb \u1270\u1218\u1208\u1235",
    toRegister: "\u12a0\u12f2\u1235 \u1290\u12ce\u1275? \u1218\u1208\u12eb \u12ed\u134d\u1320\u1229", toLogin: "\u1218\u1208\u12eb \u12a0\u1208\u12ce\u1275? \u12ed\u130d\u1261",
    resetHelp: "\u12a2\u121c\u12ed\u120d\u12ce\u1295 \u12eb\u1235\u1308\u1261\u1364 \u12a0\u12f2\u1235 \u12e8\u12ed\u1208\u134d \u1243\u120d \u1208\u1218\u121d\u1228\u1325 \u120a\u1295\u12ad \u12a5\u1295\u120d\u12ad\u120d\u12ce\u1273\u1208\u1295\u1362",
    resetSent: "\u12ed\u1205 \u12a2\u121c\u12ed\u120d \u1218\u1208\u12eb \u12ab\u1208\u12cd\u1363 \u12e8\u12ed\u1208\u134d \u1243\u120d \u1218\u1240\u12e8\u122a\u12eb \u120a\u1295\u12ad \u120d\u12a8\u1293\u120d\u1362 \u12e8\u1308\u1262 \u1218\u120d\u12d5\u12ad\u1275 \u1233\u1325\u1295\u12ce\u1295 \u12a5\u1293 \u12e8\u12a0\u12ed\u1348\u1208\u130c \u1218\u120d\u12d5\u12ad\u1275 \u1233\u1325\u1295\u1295 \u12ed\u1218\u120d\u12a8\u1271\u1362",
    verifyTitle: "\u12a2\u121c\u12ed\u120d\u12ce\u1295 \u12ed\u1218\u120d\u12a8\u1271", cont: "\u1240\u1325\u120d", resend: "\u120a\u1295\u12a9\u1295 \u12a5\u1295\u12f0\u1308\u1293 \u120b\u12ad", resendIn: "\u12a5\u1295\u12f0\u1308\u1293 \u1208\u1218\u120b\u12ad",
    other: "\u120c\u120b \u1218\u1208\u12eb \u12ed\u1320\u1240\u1219", sentAgain: "\u120a\u1295\u12a9 \u1270\u120d\u12b3\u120d\u1362 \u12e8\u1308\u1262 \u1218\u120d\u12d5\u12ad\u1275 \u1233\u1325\u1295\u12ce\u1295 \u12a5\u1293 \u12e8\u12a0\u12ed\u1348\u1208\u130c \u1218\u120d\u12d5\u12ad\u1275 \u1233\u1325\u1295\u1295 \u12ed\u1218\u120d\u12a8\u1271\u1362",
    verifyText: "\u12a2\u121c\u12ed\u120d\u12ce\u1295 \u1208\u121b\u1228\u130b\u1308\u1325 \u120a\u1295\u12ad \u12c8\u12f0\u12da\u1205 \u120d\u12a8\u1293\u120d\u1366",
    verifyThen: "\u120a\u1295\u12a9\u1295 \u12ed\u12ad\u1348\u1271\u1363 \u12a8\u12da\u12eb \u1240\u1325\u120d \u12ed\u132b\u1291\u1362", footer: "\u12a818 \u12d3\u1218\u1275 \u1260\u120b\u12ed \u1265\u127b\u1362 \u1260\u1283\u120b\u134a\u1290\u1275 \u12ed\u132b\u12c8\u1271\u1362",
  },
};

type Mode = "login" | "register" | "reset" | "verify";

export default function Login() {
  const router = useRouter();
  const { lang, toggle } = useLang();
  const s = T[lang];
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [issues, setIssues] = useState<string[]>([]);

  useEffect(() => { setMounted(true); setIssues(configIssues()); }, []);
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

  async function enter() {
    try {
      const me = await api("/me");
      router.replace(homeFor(me.role));
    } catch (e: any) {
      if (e?.code === "EMAIL_NOT_VERIFIED") { setMode("verify"); return; }
      if (e?.status === 401) { await signOut(auth); setMode("login"); throw e; }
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
      console.error("[AKbet] login flow failed:", e?.code, e?.message, e);
      setNote({ ok: false, text: e?.code === "app/config" ? e.message : await explainError(e, lang) });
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
    if (passwordProblem(password)) throw { code: "auth/weak-password" };
    if (password !== confirm) throw { code: "app/mismatch" };
    const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
    try { await sendEmailVerification(cred.user); setWait(30); } catch {}
    // The account now exists: move to the "check your email" step first, so that a slow/unreachable API
    // cannot leave the person on the register form (where retrying would say "email already in use").
    setMode("verify");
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
          <button className="btn small ghost" type="button" onClick={toggle}>{lang === "en" ? "\u12a0\u121b\u122d\u129b" : "English"}</button>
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
