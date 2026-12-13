"use client";
import { useState } from "react";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { useOdds, xf } from "./quickKit";
import "./quick.css";

type Risk = "low" | "medium" | "high";
const RISKS: Risk[] = ["low", "medium", "high"];

const TEXT = {
  en: {
    hint: "Pick 1 to 10 numbers", picks: "Picks", clear: "Clear", quick: "Quick pick", play: "Play Keno",
    low: "Low", medium: "Medium", high: "High", hits: "Hits", pays: "Pays", drawn: "Drawn numbers",
  },
  am: {
    hint: "ከ1 እስከ 10 ቁጥሮች ይምረጡ", picks: "የተመረጡ", clear: "አጽዳ", quick: "ፈጣን ምርጫ", play: "ኬኖ ተጫወት",
    low: "ዝቅተኛ", medium: "መካከለኛ", high: "ከፍተኛ", hits: "ግጥሚያ", pays: "ክፍያ", drawn: "የወጡ ቁጥሮች",
  },
};

export default function KenoGame({ amount, busy, disabled, lang, runBet }: GameProps) {
  const s = TEXT[lang];
  const { muted, toggle, play: sound } = useSfx();
  const [picks, setPicks] = useState<number[]>([]);
  const [risk, setRisk] = useState<Risk>("medium");
  const [res, setRes] = useState<any>(null);
  const odds = useOdds<any>(`/games/keno/odds?risk=${risk}`);
  const table = odds?.tables?.[String(picks.length)] as { multipliers: number[]; chances: number[] } | undefined;
  const drawn = new Set<number>(res?.drawn ?? []);
  const hits = new Set<number>(res?.hits ?? []);

  const toggleNum = (n: number) => {
    if (busy) return;
    setRes(null);
    sound("tap");
    setPicks((p) => (p.includes(n) ? p.filter((x) => x !== n) : p.length >= 10 ? p : [...p, n]));
  };
  // Quick pick only fills the selection on screen; the draw itself is always made by the server.
  const quick = () => {
    if (busy) return;
    const pool = Array.from({ length: 40 }, (_, i) => i + 1);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j]!, pool[i]!];
    }
    setRes(null);
    sound("tap");
    setPicks(pool.slice(0, picks.length || 5).sort((a, b) => a - b));
  };
  const play = async () => {
    setRes(null);
    const r = await runBet("/games/keno", { amount, picks, risk });
    if (r?.drawn) {
      setRes(r);
      sound(r.won ? "win" : "lose");
    }
  };

  return (
    <div>
      <div className="qk-bar">
        <span className="muted">{picks.length ? `${s.picks}: ${picks.length}/10` : s.hint}</span>
        <SfxToggle muted={muted} onToggle={toggle} lang={lang} />
      </div>

      <div className="qk-seg" role="group">
        {RISKS.map((r) => (
          <button key={r} type="button" className={risk === r ? "on" : ""} disabled={busy} onClick={() => { setRisk(r); setRes(null); }}>
            {s[r]}
          </button>
        ))}
      </div>

      <div className="qk-keno">
        {Array.from({ length: 40 }, (_, i) => i + 1).map((n) => {
          const picked = picks.includes(n);
          const cls = "qk-cell" + (hits.has(n) ? " hit" : drawn.has(n) ? " drawn" : picked ? " on" : "");
          return (
            <button key={n} type="button" className={cls} aria-pressed={picked} disabled={busy} onClick={() => toggleNum(n)}>
              {n}
            </button>
          );
        })}
      </div>

      <div className="row-wrap" style={{ marginBottom: 8 }}>
        <button type="button" className="btn small ghost" disabled={busy || picks.length === 0} onClick={() => { setPicks([]); setRes(null); }}>
          {s.clear}
        </button>
        <button type="button" className="btn small ghost" disabled={busy} onClick={quick}>🎲 {s.quick}</button>
      </div>

      {table && picks.length > 0 && (
        <div className="qk-pays" aria-label={s.pays}>
          {table.multipliers.map((m, h) =>
            m > 0 ? (
              <span key={h} className={"qk-pay" + (res && res.matches === h ? " on" : "")}>
                {h} {s.hits} · {xf(m)}x
              </span>
            ) : null,
          )}
        </div>
      )}

      {res && (
        <p className="qk-info muted">
          {s.hits}: <b>{res.matches}</b>/{picks.length} · {s.drawn}: {[...(res.drawn as number[])].sort((a, b) => a - b).join(" ")}
        </p>
      )}

      <button type="button" className="btn block" disabled={disabled || busy || picks.length === 0 || !(amount > 0)} onClick={play}>
        🎯 {s.play}
      </button>
    </div>
  );
}
