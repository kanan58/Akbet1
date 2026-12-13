"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/firebase";
import { fmt } from "../../ui";
import { KENO_DEFAULT_RISK, KENO_LABELS, KENO_MAX_PICKS, KENO_POOL, KENO_RISKS, type GameProps, type KenoRisk, type KenoRound, type KenoRow } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { buzz, calm } from "./zxkit";
import VerifyRound from "./VerifyRound";
import "./arcade.css";
import "./batch1.css";
import "./keno.css";

const REVEAL_MS = 45; // delay between drawn numbers: all 20 appear in about one second

export default function KenoGame({ amount, busy, disabled, lang, runBet }: GameProps) {
  const s = KENO_LABELS[lang];
  const { muted, toggle, play } = useSfx();
  const [picks, setPicks] = useState<number[]>([]);
  const [risk, setRisk] = useState<KenoRisk>(KENO_DEFAULT_RISK);
  const [odds, setOdds] = useState<Partial<Record<KenoRisk, Record<string, KenoRow[]>>>>({});
  const [round, setRound] = useState<KenoRound | null>(null); // the finished round the board is showing
  const [shown, setShown] = useState(0);                      // how many drawn numbers are revealed so far
  const [revealing, setRevealing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const asked = useRef<Set<string>>(new Set());

  useEffect(() => () => clearTimeout(timer.current), []);

  // One small request per risk level returns the ladders for every pick count (1-10); it is cached for the session.
  useEffect(() => {
    if (asked.current.has(risk)) return;
    asked.current.add(risk);
    api(`/games/keno/odds?risk=${risk}`)
      .then((o: any) => { if (o?.tables) setOdds((p) => ({ ...p, [risk]: o.tables })); })
      .catch(() => { asked.current.delete(risk); });
  }, [risk]);

  const locked = busy || revealing;
  const clearRound = () => { clearTimeout(timer.current); setRound(null); setShown(0); setRevealing(false); };

  const toggleNumber = (n: number) => {
    if (locked) return;
    if (round) clearRound();
    setPicks((p) => (p.includes(n) ? p.filter((x) => x !== n) : p.length >= KENO_MAX_PICKS ? p : [...p, n].sort((a, b) => a - b)));
    play("tick");
  };
  const quickPick = () => {
    if (locked) return;
    if (round) clearRound();
    const pool = Array.from({ length: KENO_POOL }, (_, i) => i + 1);
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j]!, pool[i]!]; }
    // Only a convenience for choosing numbers. The draw itself is always made by the server.
    setPicks(pool.slice(0, picks.length || 5).sort((a, b) => a - b));
    play("tap");
  };
  const clear = () => { if (locked) return; clearRound(); setPicks([]); play("tap"); };
  const chooseRisk = (r: KenoRisk) => { if (locked) return; if (round) clearRound(); setRisk(r); play("tap"); };

  const draw = async () => {
    if (locked || picks.length < 1) return;
    play("tap");
    clearRound();
    const r: KenoRound | undefined = await runBet("/games/keno", { amount, picks, risk });
    if (!r?.drawn) return;
    setRound(r);
    const finish = () => {
      setShown(r.drawn.length);
      setRevealing(false);
      play(r.payout > r.bet ? "win" : r.payout === r.bet ? "push" : "lose");
      if (r.payout > r.bet) buzz([20, 30, 20]);
    };
    if (calm()) { finish(); return; } // reduced motion or data saver: no animation, show the full draw at once
    setRevealing(true);
    let i = 0;
    const step = () => {
      i++;
      setShown(i);
      const n = r.drawn[i - 1]!;
      const isHit = r.hits.includes(n);
      play(isHit ? "gem" : "tick", r.hits.filter((h) => r.drawn.indexOf(h) < i).length);
      if (i < r.drawn.length) { timer.current = setTimeout(step, REVEAL_MS); return; }
      finish();
    };
    timer.current = setTimeout(step, REVEAL_MS);
  };

  const ladder = odds[risk]?.[String(picks.length)] ?? null;
  const drawnNow = round ? round.drawn.slice(0, shown) : [];
  const hitsNow = round ? round.hits.filter((h) => drawnNow.includes(h)).length : -1;
  const done = !!round && !revealing;
  const canDraw = !disabled && !locked && picks.length >= 1 && amount > 0;

  const message = revealing || busy ? s.drawing : picks.length === 0 ? s.pickFirst : s.hint;

  return (
    <div>
      <div className="kn2-head">
        <span className="kn2-spots">{s.spots}: <b>{picks.length}</b>/{KENO_MAX_PICKS}</span>
        <SfxToggle muted={muted} onToggle={toggle} lang={lang} />
      </div>

      <div className="kn2-risk" role="group" aria-label={s.risk}>
        {KENO_RISKS.map((r) => (
          <button key={r} type="button" className={r === risk ? "on" : ""} aria-pressed={r === risk} disabled={locked} onClick={() => chooseRisk(r)}>{s[r]}</button>
        ))}
      </div>

      <p className="kn2-msg muted" aria-live="polite">{done ? `${round!.hitCount}/${round!.picks.length} ${s.matched}` : message}</p>

      <div className="kn2-grid" role="group" aria-label={`1-${KENO_POOL}`}>
        {Array.from({ length: KENO_POOL }, (_, i) => i + 1).map((n) => {
          const isPick = picks.includes(n);
          const isDrawn = drawnNow.includes(n);
          const cls = "kn2-n" + (isPick && isDrawn ? " hit" : isDrawn ? " drawn" : isPick ? " pick" : "");
          return (
            <button key={n} type="button" className={cls} aria-pressed={isPick} aria-label={String(n)} disabled={locked} onClick={() => toggleNumber(n)}>{n}</button>
          );
        })}
      </div>

      <div className="kn2-legend" aria-hidden="true">
        <span><i className="p" />{s.legendPick}</span><span><i className="d" />{s.legendDrawn}</span><span><i className="h" />{s.legendHit}</span>
      </div>

      {ladder && (
        <>
          <div className="kn2-ladder-title">{s.ladder} · {picks.length} {s.spots.toLowerCase()}</div>
          <div className="kn2-ladder">
            {ladder.map((r) => (
              <div key={r.hits} className={(r.multiplier === 0 ? "zero " : "") + (r.hits === hitsNow ? "on" : "")}>
                <small>{r.hits} {s.hitsWord}</small>
                <b>{Number(r.multiplier).toFixed(2)}x</b>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="kn2-row">
        <button type="button" className="btn ghost" disabled={locked} onClick={quickPick}>🎲 {s.quick}</button>
        <button type="button" className="btn ghost" disabled={locked || picks.length === 0} onClick={clear}>✖ {s.clear}</button>
      </div>
      <button type="button" className="btn block" disabled={!canDraw} onClick={draw}>
        🎱 {revealing || busy ? s.drawing : `${s.draw} · ${fmt(amount)}`}
      </button>

      {done && round && (
        <>
          <div className={"kn2-banner " + (round.payout > round.bet ? "win" : round.payout === round.bet ? "push" : "lose")}>
            {round.payout > round.bet
              ? `${s.won} ${fmt(round.payout)} (${Number(round.multiplier).toFixed(2)}x)`
              : round.payout === round.bet ? s.push
              : round.payout > 0 ? `${s.back} ${fmt(round.payout)}` : s.noWin}
          </div>
          <details className="kn2-fair">
            <summary className="muted">{s.fair}</summary>
            <div><b>{s.roundId}:</b> {round.roundId}</div>
            {round.proof?.seedHash && <div><b>{s.seedHash}:</b> {round.proof.seedHash}</div>}
            {round.proof?.seed && <div><b>{s.seed}:</b> {round.proof.seed}</div>}
            {round.proof?.hmac && <div><b>{s.hmac}:</b> {round.proof.hmac}</div>}
          </details>
          <VerifyRound key={round.roundId} roundId={round.roundId} lang={lang} />
        </>
      )}
    </div>
  );
}
