"use client";
// Agent dashboard -> "Agent Coin": each 5% deposit commission, progress toward 50,000, current cycle and lifetime totals.
import { AcyStyle, L, LedgerView, useLedger } from "./agentCycleKit";
import { useLang } from "../ui";

export default function AgentCoinCycle() {
  const { lang } = useLang();
  const l = L[lang];
  const ledger = useLedger("/agent/cycle/commission");
  return (
    <section className="acy" aria-label={l.title}>
      <AcyStyle />
      <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
        <div><h2 className="acy-h" style={{ margin: 0 }}>{l.title}</h2><p className="acy-sub">{l.sub}</p></div>
        <button type="button" className="acy-btn acy-ghost" onClick={ledger.load}>{l.refresh}</button>
      </div>
      <LedgerView ledger={ledger} />
    </section>
  );
}
