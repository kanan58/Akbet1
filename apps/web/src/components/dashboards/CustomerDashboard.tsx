"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "../../lib/firebase";
import { friendly } from "../../lib/authErrors";
import {
  Badge,
  CustomerShell,
  EmptyState,
  LangSwitch,
  MiniBarChart,
  StatusNotice,
  ThemeSwitch,
  fmt,
  logout,
  post,
  useLang,
} from "../../ui";
import dynamic from "next/dynamic";

const AccountProfileMenu = dynamic(() => import("../AccountProfileMenu"), { ssr: false });

const GAMES = [
  ["multi-hot-5", "🔥", "tone-gold"],
  ["dice", "🎲", "tone-cyan"],
  ["coinflip", "🪙", "tone-gold"],
  ["wheel", "🎡", "tone-violet"],
  ["plinko", "🔵", "tone-cyan"],
  ["crash", "🚀", "tone-emerald"],
  ["mines", "💣", "tone-coral"],
  ["limbo", "📈", "tone-emerald"],
  ["hilo", "🃏", "tone-violet"],
  ["rps", "✊", "tone-gold"],
  ["keno", "🎱", "tone-cyan"],
  ["scratch", "🎟️", "tone-coral"],
] as const;

const L = {
  en: {
    beforePlay: "Before you play",
    ageMsg: "Betting is for adults only. You can lose money. Never bet more than you can afford.",
    ageCheck: "I am 18 or older and I accept the",
    cont: "Continue",
    onBreak: "You are on a break",
    breakMsg: "Betting and deposits are off until",
    breakWd: "You can still withdraw.",
    recentActivity: "Recent activity",
    noActivity: "No recent bets or transactions yet.",
    staked: "Staked",
    returned: "Returned",
    withdrawable: "Withdrawable",
    bonusLocked: "Bonus",
  },
  am: {
    beforePlay: "ከመጫወትዎ በፊት",
    ageMsg: "ውርርድ ለአዋቂዎች ብቻ ነው። ገንዘብ ሊያጡ ይችላሉ። ከአቅምዎ በላይ አይጫወቱ።",
    ageCheck: "ዕድሜዬ 18 ወይም ከዚያ በላይ ነው፤ ደንቡን እቀበላለሁ",
    cont: "ቀጥል",
    onBreak: "እረፍት ላይ ነዎት",
    breakMsg: "ውርርድ እና ገንዘብ ማስገባት ታግዷል እስከ",
    breakWd: "ገንዘብ ማውጣት ግን ይችላሉ።",
    recentActivity: "የቅርብ ጊዜ እንቅስቃሴ",
    noActivity: "እስካሁን ምንም እንቅስቃሴ የለም።",
    staked: "የተወራረደ",
    returned: "የተመለሰ",
    withdrawable: "ማውጣት የሚቻል",
    bonusLocked: "ቦነስ",
  },
};

export default function CustomerDashboard() {
  const { t, lang } = useLang();
  const l = L[lang];
  const [wallet, setWallet] = useState<any>(null);
  const [rg, setRg] = useState<any>(null);
  const [hist, setHist] = useState<any>(null);
  const [agree, setAgree] = useState(false);
  const [err, setErr] = useState("");

  const load = () => {
    setErr("");
    Promise.all([
      api("/wallet").then(setWallet),
      api("/rg/status").then(setRg),
      api("/history").then(setHist),
    ]).catch((e) => setErr(friendly(e, lang)));
  };

  useEffect(() => { load(); }, []);

  const totalBet = (hist?.rounds ?? []).slice(0, 10).reduce((s: number, r: any) => s + Number(r.bet), 0);
  const totalPay = (hist?.rounds ?? []).slice(0, 10).reduce((s: number, r: any) => s + Number(r.payout), 0);

  return (
    <CustomerShell>
      <div className="top">
        <h1>AKbet</h1>
        <div className="row-wrap">
          <button type="button" className="btn small ghost" onClick={load}>{t("refresh")}</button>
          <ThemeSwitch />
          <LangSwitch />
          <button type="button" className="btn small ghost" onClick={logout}>{t("logout")}</button>
          <AccountProfileMenu />
        </div>
      </div>

      {err && <StatusNotice tone="coral" message={err} />}

      {rg && !rg.ageConfirmed && (
        <div className="card" style={{ borderColor: "var(--accent-gold)" }}>
          <b>{l.beforePlay}</b>
          <p className="muted">{l.ageMsg}</p>
          <label className="row">
            <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
            <span>{l.ageCheck} <Link href="/terms">{t("terms")}</Link>.</span>
          </label>
          <button
            type="button"
            className="btn block"
            disabled={!agree}
            onClick={async () => {
              await post("/rg/confirm-age", { confirm: true });
              setRg({ ...rg, ageConfirmed: true });
            }}
          >
            {l.cont}
          </button>
        </div>
      )}

      {rg?.excludedUntil && (
        <StatusNotice
          tone="gold"
          badge={l.onBreak}
          message={`${l.breakMsg} ${new Date(rg.excludedUntil).toDateString()}. ${l.breakWd}`}
        />
      )}

      <div className="card hero">
        <div className="top" style={{ marginBottom: 4 }}>
          <span className="muted">{t("balance")}</span>
          {wallet && (
            <span className="muted tabular" style={{ fontSize: 12 }}>
              {l.withdrawable}: <b style={{ color: "#6ee7b7" }}>{fmt(wallet.withdrawableBalance)}</b>
              {Number(wallet.bonusBalance ?? 0) > 0 && (
                <> · {l.bonusLocked}: <b style={{ color: "#ddd6fe" }}>{fmt(wallet.bonusBalance)}</b></>
              )}
            </span>
          )}
        </div>
        <div className="big tabular">{wallet === null ? "..." : fmt(wallet.balance)}</div>
        <div className="grid2">
          <Link className="btn emerald" href="/wallet?tab=deposit">{t("deposit")}</Link>
          <Link className="btn cyan" href="/wallet?tab=withdraw">{t("withdraw")}</Link>
        </div>
      </div>

      <h3>{t("popular")}</h3>
      <div className="grid3">
        {GAMES.map(([g, ic, tone]) => (
          <Link key={g} href={g === "multi-hot-5" ? "/games/multi-hot-5" : `/games?g=${g}`} className={`tile ${tone}`}>
            <span className="ic">{ic}</span>
            <span>{t(g)}</span>
          </Link>
        ))}
      </div>

      <h3 style={{ marginTop: 18 }}>{l.recentActivity}</h3>
      <div className="card">
        {(!hist || (hist.rounds.length === 0 && hist.transactions.length === 0)) ? (
          <EmptyState message={l.noActivity} />
        ) : (
          <>
            {hist.rounds.length > 0 && (
              <MiniBarChart
                height={70}
                bars={[
                  { label: l.staked, value: totalBet, color: "var(--accent-cyan)" },
                  { label: l.returned, value: totalPay, color: "var(--accent-emerald)" },
                ]}
              />
            )}
            {hist.rounds.slice(0, 4).map((r: any) => (
              <div key={r.id} className="item">
                <span className="row-wrap">{t(r.game_id)} <Badge s={r.status} /></span>
                <span className="tabular">{fmt(r.bet)} → <b>{fmt(r.payout)}</b></span>
              </div>
            ))}
            {hist.transactions.slice(0, 3).map((x: any, i: number) => (
              <div key={i} className="item">
                <span>{x.type}</span>
                <b className={"tabular " + (x.outgoing ? "err" : "ok")}>{x.outgoing ? "-" : "+"}{fmt(x.amount)}</b>
              </div>
            ))}
          </>
        )}
      </div>

      <p className="muted" style={{ textAlign: "center", marginTop: 16 }}>
        18+ · <Link href="/responsible">{t("responsible")}</Link> · <Link href="/terms">{t("terms")}</Link>
      </p>
    </CustomerShell>
  );
}
