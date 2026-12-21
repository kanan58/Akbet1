"use client";
import InstallButton from "../../src/components/InstallButton";
import { useEffect, useState } from "react";
import { api } from "../../src/lib/firebase";
import { friendly } from "../../src/lib/authErrors";
import {
  Badge,
  CustomerShell,
  EmptyState,
  LangSwitch,
  LoadingState,
  StatusNotice,
  ThemeSwitch,
  fmt,
  useGuard,
  useLang,
} from "../../src/ui";

const L = {
  en: { noneTx: "No transactions yet.", noneRounds: "No casino rounds yet." },
  am: { noneTx: "እስካሁን ምንም የገንዘብ እንቅስቃሴ የለም።", noneRounds: "እስካሁን ምንም የጨዋታ ዙር የለም።" },
};

export default function History() {
  const me = useGuard(["customer"]);
  const { t, lang } = useLang();
  const l = L[lang];
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState("");

  const load = () => {
    setErr("");
    api("/history").then(setD).catch((e) => setErr(friendly(e, lang)));
  };
  useEffect(() => { if (me) load(); }, [me]);
  // Deep links from the account drawer: /history#payments and /history#bets (the sections only exist once the data has loaded).
  useEffect(() => {
    if (d && location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [d]);

  if (!me || (!d && !err)) return <CustomerShell><LoadingState message={t("loading")} /></CustomerShell>;

  return (
    <CustomerShell>
      <div className="top">
        <h1>{t("history")}</h1>
        <div className="row-wrap">
          <button type="button" className="btn small ghost" onClick={load}>{t("refresh")}</button>
          <InstallButton /><ThemeSwitch />
          <LangSwitch />
        </div>
      </div>
      {err && <StatusNotice tone="coral" message={err} />}
      {d && (
        <>
          <h3 id="payments">{t("transactions")}</h3>
          <div className="card">
            {d.transactions.length === 0 && <EmptyState message={l.noneTx} />}
            {d.transactions.map((x: any, i: number) => (
              <div key={i} className="item">
                <span>{x.type} <span className="muted" style={{ fontSize: 11 }}>{new Date(x.created_at).toLocaleDateString()}</span></span>
                <b className={"tabular " + (x.outgoing ? "err" : "ok")}>{x.outgoing ? "-" : "+"}{fmt(x.amount)}</b>
              </div>
            ))}
          </div>
          <h3 id="bets">{t("games")}</h3>
          <div className="card">
            {d.rounds.length === 0 && <EmptyState message={l.noneRounds} />}
            {d.rounds.map((r: any) => (
              <div key={r.id} className="item">
                <div>
                  <span className="row-wrap">{t(r.game_id)} <Badge s={r.status} /></span>
                  {r.round_proof?.seedHash && (
                    <details style={{ fontSize: 11, marginTop: 2 }}>
                      <summary className="muted">{t("verifyRound")}</summary>
                      <div style={{ maxWidth: 260, wordBreak: "break-all" }}>
                        <div><b>RTP:</b> {r.rtp_used}%</div>
                        <div><b>Hash:</b> {r.round_proof.seedHash}</div>
                        <div><b>Seed:</b> {r.round_proof.seed}</div>
                        <div><b>HMAC:</b> {r.round_proof.hmac}</div>
                      </div>
                    </details>
                  )}
                </div>
                <span className="tabular">{fmt(r.bet)} → <b>{fmt(r.payout)}</b> ({r.multiplier}x)</span>
              </div>
            ))}
          </div>
        </>
      )}
    </CustomerShell>
  );
}
