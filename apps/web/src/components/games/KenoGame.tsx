"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/firebase";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { buzz, calm, money } from "./zxkit";
import "./batch1.css";
import "./zx.css";
import "./kenoscratch.css";

const TEXT = {
  en: {
    pickHint: "Pick 1 to 10 numbers", picked: "Picked", quick: "Quick pick", clear: "Clear", play: "Play Keno", drawing: "Drawing",
    pays: "Pays by hits", hits: "hits", of: "of", win: "You win", lose: "No win this time", back: "Stake back",
    pickFirst: "Pick at least 1 number", paysNote: "Match the drawn numbers. More picks, bigger prizes.",
  },
  am: {
    pickHint: "ከ1 እስከ 10 ቁጥሮች ይምረጡ", picked: "የተመረጡ", quick: "በዘፈቀደ", clear: "አጽዳ", play: "ኬኖ ጫወት", drawing: "በመሳብ ላይ",
    pays: "በተመታ ቁጥር ክፍያ", hits: "ተመታ", of: "ከ", win: "አሸንፈዋል", lose: "በዚህ ጊዜ አላሸነፉም", back: "ውርርድ ተመልሷል",
    pickFirst: "ቢያንስ 1 ቁጥር ይምረጡ", paysNote: "ከወጡት ቁጥሮች ጋር ያገናኙ። ብዙ ምርጫ፣ ትልቅ ሽልማት።",
  },
};
const MAX = 10, POOL = 40;

export default function KenoGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const { muted, toggle, play } = useSfx();
  const [picks, setPicks] = useState<number[]>([]);
  const [table, setTable] = useState<Record<string, number[]> | null>(null);
  const [res, setRes] = useState<any>(null);          // the settled round being shown
  const [shown, setShown] = useState(0);              // how many drawn numbers are revealed so far

  useEffect(() => {
    let live = true;
    api("/games/keno/paytable").then((p: any) => { if (live) setTable(p.paytable); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const wasBusy = useRef(false);
  useEffect(() => { if (busy && !wasBusy.current) play("tap"); wasBusy.current = busy; }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps

  // A new settled round arrives: reveal the drawn numbers one by one (all at once for reduced motion / data saver).
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    if (lastOut?.game !== "keno" || busy || !Array.isArray(lastOut.draw)) return;
    setRes(lastOut);
    setPicks((p) => (p.length ? p : lastOut.picks));   // show the played picks even after the screen was re-opened
    const draw: number[] = lastOut.draw;
    const finish = () => {
      setShown(draw.length);
      play(lastOut.status === "won" ? "win" : lastOut.status === "push" ? "push" : "lose");
      if (lastOut.status === "won") buzz([20, 30, 20]);
    };
    if (timer.current) clearInterval(timer.current);
    if (calm()) { finish(); return; }
    setShown(0);
    let i = 0;
    timer.current = setInterval(() => {
      i++;
      setShown(i);
      const hit = (lastOut.picks as number[]).includes(draw[i - 1]!);
      play(hit ? "gem" : "tick", i);
      if (i >= draw.length) { clearInterval(timer.current!); timer.current = null; finish(); }
    }, 130);
    return () => { if (timer.current) { clearInterval(timer.current); timer.current = null; } };
  }, [lastOut]); // eslint-disable-line react-hooks/exhaustive-deps

  const revealing = !!res && shown < (res.draw?.length ?? 0);
  const locked = busy || revealing;
  const toggleNum = (n: number) => {
    if (locked) return;
    setRes(null);
    setPicks((p) => (p.includes(n) ? p.filter((x) => x !== n) : p.length >= MAX ? p : [...p, n]));
    play("tick");
  };
  const quick = () => {
    if (locked) return;
    setRes(null);
    const n = picks.length || 5;
    const pool = Array.from({ length: POOL }, (_, i) => i + 1);
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j]!, pool[i]!]; }
    setPicks(pool.slice(0, n));
    play("tap");
  };
  const clear = () => { if (!locked) { setRes(null); setPicks([]); } };

  const drawnNow: number[] = res ? (res.draw as number[]).slice(0, shown) : [];
  const finished = !!res && !revealing;
  const cur = finished ? res.hitCount : drawnNow.filter((n) => picks.includes(n)).length;
  const row = table?.[String(picks.length)];
  const status = finished ? res.status : null;

  return (
    <div className="zx">
      <div className="zx-head"><span className="zx-tag">Keno</span><SfxToggle muted={muted} onToggle={toggle} lang={lang} /></div>
      <div className="zx-panel">
        {finished && (
          <div className={"zx-banner " + (status === "won" ? "win" : status === "push" ? "push" : "lose")} role="status">
            <span>{status === "won" ? s.win : status === "push" ? s.back : s.lose}<small>{res.hitCount} {s.of} {res.picks.length} {s.hits}{res.multiplier > 0 ? ` · ${res.multiplier}x` : ""}</small></span>
            <span className="amt">{money(Number(res.payout ?? 0))}</span>
          </div>
        )}
        <div className="ks-top">
          <span className="ks-count">{s.picked} <b>{picks.length}/{MAX}</b>{revealing ? ` · ${s.drawing}…` : ""}</span>
          <span className="ks-tools">
            <button type="button" className="zx-chip" disabled={locked} onClick={quick}>🎲 {s.quick}</button>
            <button type="button" className="zx-chip" disabled={locked || !picks.length} onClick={clear}>{s.clear}</button>
          </span>
        </div>
        <div className="ks-board" role="group" aria-label="Keno">
          {Array.from({ length: POOL }, (_, i) => i + 1).map((n) => {
            const isPick = picks.includes(n);
            const isDrawn = drawnNow.includes(n);
            const cls = "ks-n" + (isDrawn && isPick ? " hit" : isDrawn ? " drawn" : isPick && finished ? " miss" : isPick ? " pick" : "");
            return <button key={n} type="button" className={cls} disabled={locked} aria-pressed={isPick} onClick={() => toggleNum(n)}>{n}</button>;
          })}
        </div>
        {row ? (
          <>
            <div className="zx-k" style={{ marginBottom: 4 }}>{s.pays}</div>
            <div className="ks-pay">
              {row.map((m, h) => h === 0 && m === 0 && row.slice(0, 2).every((x) => x === 0) ? null : (
                <div key={h} className={"ks-p" + (m === 0 ? " zero" : "") + ((res || drawnNow.length) && h === cur ? " on" : "")}>
                  <small>{h} {s.hits}</small><b>{m > 0 ? `${m}x` : "—"}</b>
                </div>
              ))}
            </div>
          </>
        ) : <p className="zx-note">{picks.length ? s.paysNote : s.pickHint}</p>}
        <button type="button" className="zx-cta start" disabled={disabled || locked || !picks.length || !(amount > 0)}
          onClick={() => { setRes(null); runBet("/games/keno", { amount, picks }); }}>
          🎯 {picks.length ? s.play : s.pickFirst}
        </button>
      </div>
    </div>
  );
}
