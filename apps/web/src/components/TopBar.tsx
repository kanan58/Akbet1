"use client";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import BrandLogo from "./BrandLogo";
import { auth } from "../lib/firebase";
import { codeOf, lb } from "../lib/lobbyI18n";
import { useBalance } from "../lib/walletBalance";

// Compact sticky app bar. Signed in: logo, live balance pill (opens the wallet), 1-tap Deposit, account button (the existing My Account drawer).
// Signed out (public pages such as /terms): logo + Log in / Register. It only reads the balance; it never changes anything.
const Account = dynamic(() => import("./AccountProfileMenu"), { ssr: false, loading: () => <span className="appbar-av" /> });
const money = (n: number) => new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);

function SignedIn({ code }: { code: ReturnType<typeof codeOf> }) {
  const bal = useBalance();
  return (
    <>
      <Link href="/wallet" className="bal-pill" aria-label={lb(code, "balance")}>
        <small>{lb(code, "balance")}</small>
        {bal === null ? <span className="sk sk-pill" role="status" aria-busy="true" /> : <b className="tabular">{money(bal)}</b>}
      </Link>
      <Link href="/wallet?tab=deposit" className="dep-btn">+ {lb(code, "deposit")}</Link>
      <Account />
    </>
  );
}

export default function TopBar({ lang }: { lang?: string }) {
  const code = codeOf(lang ?? "");
  const [who, setWho] = useState<"checking" | "in" | "out">("checking");
  useEffect(() => {
    let alive = true;
    auth.authStateReady().then(() => { if (alive) setWho(auth.currentUser ? "in" : "out"); }).catch(() => { if (alive) setWho("out"); });
    return () => { alive = false; };
  }, []);
  return (
    <header className="appbar">
      <div className="appbar-in">
        <Link href={who === "in" ? "/home" : "/"} className="appbar-logo" aria-label={lb(code, "homeAria")}><BrandLogo size="xs" priority /></Link>
        <span className="appbar-sp" />
        {who === "in" && <SignedIn code={code} />}
        {who === "out" && (
          <>
            <Link href="/" className="btn small ghost">{lb(code, "login")}</Link>
            <Link href="/register" className="dep-btn">{lb(code, "register")}</Link>
          </>
        )}
      </div>
    </header>
  );
}
