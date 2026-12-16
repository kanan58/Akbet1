"use client";
import { useEffect, useRef, useState } from "react";
import { post } from "../../ui";
import { api, API_CONFIGURED } from "../../lib/firebase";
import { SfxToggle, useSfx } from "./sfx";
import { buzz, calm, money } from "./zxkit";
import { createScene, type Phase, type Quality, type Scene } from "./crashFx";
import * as Snd from "./crashSfx";
import {
  cashValue, chipStake, milestoneLevel, milestonesCrossed, multAt, multColor, normalizeLive, parseTarget, pillOf, pushRecent, roundEnd, secsFor,
  type LivePlayer, type RoundEnd,
} from "./crashKit";
import "./crash.css";

// Crash: a neon cyber-space rocket. WHAT HAPPENS IN A ROUND IS DECIDED ONLY BY THE SERVER: it keeps the crash point secret, runs the
// clock, and pays at its own multiplier when you cash out. Everything here is presentation: the rocket, particles and sound follow the
// server's clock (startedAt + growth), and the page asks the server for the real result (status poll, cash-out) to show the crash.
// Auto cash-out and auto-bet are conveniences that send the same normal requests; the server still decides every outcome.

export interface CrashRound { roundId: string; startedAt: number; growth: number; offset: number; seedHash?: string }

interface CrashProps {
  amount: number;
  busy: boolean;
  disabled: boolean;
  lang: "en" | "am";
  activeRound: CrashRound | null;
  lastOut: any;
  onStart: () => Promise<void>;
  onCashout: () => Promise<void>;
  onStatusResolved: (res: any) => void;
  onError?: (err: any) => void;
  /** Wallet balance and the hub's stake setter (the Crash screen owns its own stake input, like Plinko). */
  balance?: string | number | null;
  onSelectStake?: (v: number) => void;
}

const TEXT = {
  en: {
    bet: "BET", cash: "CASH OUT", take: "TAKE", stake: "Stake", half: "½", double: "2x", max: "Max", unit: "coins",
    crashed: "CRASHED!", cashed: "CASHED OUT", crashedAt: "Crashed at", wonAmount: "You got",
    autoBet: "Auto-bet", autoCash: "Auto cash-out at", autoHint: "Auto-bet repeats your stake for up to 10 rounds and stops on any error. Auto cash-out asks the server at that multiplier; the server's own clock decides the payout.",
    check: "Check status", live: "Live board", riding: "On the ride", cashedLbl: "Cashed", boom: "Crashed", you: "You", none: "Nobody else is flying right now.",
    recent: "Recent crashes", noRecent: "Recent crash points appear here.", fair: "Fairness", seedHint: "Seed hash, fixed before launch. After the round use Verify in your history.",
    reconnecting: "Reconnecting…", running: "In flight. Tap CASH OUT before it crashes.", idle: "Place a bet and launch the rocket.",
    seed: "Seed hash", revealed: "Revealed seed", hmac: "HMAC", flying: "flying", note2: "Milestone",
  },
  am: {
    bet: "ተወራረድ", cash: "ገንዘብ ተቀበል", take: "ተቀበል", stake: "መጠን", half: "½", double: "2x", max: "ከፍተኛ", unit: "ሳንቲም",
    crashed: "ተከሰከሰ!", cashed: "ተቀብለዋል", crashedAt: "የተከሰከሰው በ", wonAmount: "ያገኙት",
    autoBet: "ራስ-ሰር ውርርድ", autoCash: "ራስ-ሰር ተቀበል በ", autoHint: "ራስ-ሰር ውርርድ መጠንዎን እስከ 10 ዙር ይደግማል፣ ስህተት ሲኖርም ይቆማል። ራስ-ሰር መቀበል በዚያ ብዜት ሰርቨሩን ይጠይቃል፤ ክፍያውን የሰርቨሩ ሰዓት ይወስናል።",
    check: "ሁኔታ አረጋግጥ", live: "የቀጥታ ሰሌዳ", riding: "በበረራ ላይ", cashedLbl: "ተቀብሏል", boom: "ተከሰከሰ", you: "እርስዎ", none: "አሁን ሌላ የሚበር ሰው የለም።",
    recent: "የቅርብ ጊዜ ብልሽቶች", noRecent: "የቅርብ ጊዜ የብልሽት ነጥቦች እዚህ ይታያሉ።", fair: "ፍትሃዊነት", seedHint: "የዘር ሃሽ ከመነሳቱ በፊት የተወሰነ ነው። ከዙሩ በኋላ በታሪክዎ ውስጥ ያረጋግጡ።",
    reconnecting: "እንደገና በመገናኘት ላይ…", running: "በበረራ ላይ። ሳይከሰከስ «ገንዘብ ተቀበል» ይጫኑ።", idle: "ተወራርደው ሮኬቱን ያስነሱ።",
    seed: "የዘር ሃሽ", revealed: "የተገለጠ ዘር", hmac: "HMAC", flying: "በበረራ", note2: "ምዕራፍ",
  },
} as const;

const AUTO_MAX = 10;                       // auto-bet stops after this many automatic rounds
const POLL_FIRST_MS = 2200;                // first status check after launch, then about every 3 s (about 20 requests a minute)
const POLL_MS = 3000;

export default function CrashGame({ amount, busy, disabled, lang, activeRound, lastOut, onStart, onCashout, onStatusResolved, onError, balance, onSelectStake }: CrashProps) {
  const s = TEXT[lang];
  const { muted, toggle } = useSfx();
  const [ended, setEnded] = useState<RoundEnd | null>(null);
  const [autoCash, setAutoCash] = useState(false);
  const [targetStr, setTargetStr] = useState("2.00");
  const [autoBet, setAutoBet] = useState(false);
  const [autoLeft, setAutoLeft] = useState(AUTO_MAX);
  const [players, setPlayers] = useState<LivePlayer[]>([]);
  const [recent, setRecent] = useState<number[]>([]);
  const [liveTick, setLiveTick] = useState(0);
  const [reconnecting, setReconnecting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState("");

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const multRef = useRef<HTMLDivElement | null>(null);
  const valRef = useRef<HTMLSpanElement | null>(null);
  const xRef = useRef<HTMLSpanElement | null>(null);
  const autoTimer = useRef<number>(0);

  // mutable state shared with the animation loop (kept in a ref so the loop never causes a React re-render)
  const R = useRef({
    round: null as CrashRound | null, phase: "idle" as Phase, lastPhase: "idle" as Phase, secs: 0, mult: 1, prev: 1, growth: 0.12,
    amount: 0, target: null as number | null, autoFired: false, lastRound: "", handled: "", txt: "", col: "", val: "", xt: "",
    autoBet: false, autoLeft: AUTO_MAX, onCash: onCashout, onStart, onStatus: onStatusResolved, muted: false,
  });
  const target = autoCash ? parseTarget(targetStr) : null;
  const r = R.current;
  r.round = activeRound; r.amount = amount; r.target = target; r.autoBet = autoBet; r.autoLeft = autoLeft;
  r.onCash = onCashout; r.onStart = onStart; r.onStatus = onStatusResolved; r.muted = muted;

  const flying = !!activeRound;
  const bal = balance === null || balance === undefined || balance === "" ? null : Number(balance);

  // ---- a new round (or a resumed one) starts: reset the picture
  useEffect(() => {
    if (!activeRound?.roundId) return;
    const q = R.current;
    q.lastRound = activeRound.roundId;
    q.growth = activeRound.growth > 0 ? activeRound.growth : 0.12;
    if (q.phase !== "flying") { q.phase = "flying"; q.prev = 1; q.autoFired = false; setEnded(null); }
  }, [activeRound?.roundId]);

  // ---- the server told us how the round ended (cash-out answer or a closed status answer)
  useEffect(() => {
    const end = roundEnd(lastOut);
    const id: string = typeof lastOut?.roundId === "string" ? lastOut.roundId : "";
    const q = R.current;
    if (!end || !id || id !== q.lastRound || q.handled === id) return;
    q.handled = id;
    const m = end.kind === "crashed" ? Math.max(1, end.crashPoint ?? q.mult) : Math.max(1, end.multiplier);
    q.mult = m; q.secs = secsFor(q.growth, m); q.phase = end.kind;
    setEnded(end);
    if (end.crashPoint) setRecent((p) => pushRecent(p, end.crashPoint as number));
    setNote(end.kind === "crashed" ? `${s.crashedAt} ${m.toFixed(2)}x` : `${s.cashed} ${m.toFixed(2)}x`);
    setLiveTick((n) => n + 1);
    // auto-bet: place the next round a moment later; it stops itself when a round cannot start
    if (q.autoBet) {
      window.clearTimeout(autoTimer.current);
      if (q.autoLeft <= 0) { setAutoBet(false); return; }
      autoTimer.current = window.setTimeout(async () => {
        const z = R.current;
        if (!z.autoBet || z.round) return;
        z.autoLeft -= 1; setAutoLeft(z.autoLeft);
        try { await z.onStart(); } catch { /* the hub shows the error */ }
        window.setTimeout(() => { if (!R.current.round) setAutoBet(false); }, 1500);
      }, 1800);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastOut]);

  useEffect(() => () => window.clearTimeout(autoTimer.current), []);
  useEffect(() => { if (!autoBet) window.clearTimeout(autoTimer.current); }, [autoBet]);

  // ---- ask the server how the round is going: that is how the crash is revealed (the crash point is secret until then)
  useEffect(() => {
    const id = activeRound?.roundId;
    if (!id) { setReconnecting(false); return; }
    let stop = false, fails = 0, timer = 0;
    const tick = async () => {
      if (stop) return;
      if (!document.hidden) {
        try {
          const res = await post("/games/crash/status", { roundId: id });
          if (stop) return;
          fails = 0; setReconnecting(false);
          if (res && res.open === false) R.current.onStatus(res);       // still open: nothing to do, the local clock keeps going
        } catch {
          if (++fails >= 2) setReconnecting(true);
        }
      }
      if (!stop) timer = window.setTimeout(tick, POLL_MS + Math.random() * 400);
    };
    timer = window.setTimeout(tick, POLL_FIRST_MS);
    const vis = () => { if (!document.hidden) { window.clearTimeout(timer); timer = window.setTimeout(tick, 150); } };
    document.addEventListener("visibilitychange", vis);
    return () => { stop = true; window.clearTimeout(timer); document.removeEventListener("visibilitychange", vis); };
  }, [activeRound?.roundId]);

  // ---- live board and recent crash points (read-only, anonymous)
  useEffect(() => {
    if (!API_CONFIGURED) return;
    let stop = false, timer = 0;
    const load = async () => {
      try {
        const n = normalizeLive(await api("/games/crash/live"));
        if (!stop) { setPlayers(n.players); if (n.recent.length) setRecent(n.recent); }
      } catch { /* the board is optional */ }
      if (!stop) timer = window.setTimeout(load, document.hidden ? 20000 : 7000);
    };
    load();
    return () => { stop = true; window.clearTimeout(timer); };
  }, [liveTick]);

  // ---- sound follows the mute button
  useEffect(() => {
    Snd.setMuted(muted);
    if (!muted && R.current.phase === "flying") Snd.engineStart();
  }, [muted]);

  // ---- canvas, animation loop, audio hooks
  useEffect(() => {
    const canvas = canvasRef.current, wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory;
    const quality: Quality = calm() ? 0 : (navigator.hardwareConcurrency ?? 4) <= 4 || (mem !== undefined && mem <= 2) ? 1 : 2;
    const scene: Scene | null = createScene(canvas, quality);
    const fit = () => { if (scene) scene.resize(wrap.clientWidth, wrap.clientHeight, window.devicePixelRatio || 1); };
    fit();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    ro?.observe(wrap);
    const unlock = () => { Snd.unlock(); };
    window.addEventListener("pointerdown", unlock, { once: true, passive: true });

    let raf = 0, last = performance.now();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const q = R.current;
      const active = q.phase === "flying" || !!scene?.busy();
      if (!active && now - last < 90) return;                       // idle: about 11 fps, saves battery
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      // where is the rocket? flying: the server's clock; otherwise frozen at the end of the round
      if (q.phase === "flying" && q.round) {
        const secs = Math.max(0, (Date.now() + q.round.offset - q.round.startedAt) / 1000);
        q.secs = secs; q.mult = multAt(q.round.growth, secs); q.growth = q.round.growth;
      }
      const phase = q.phase;
      if (phase !== q.lastPhase) {
        if (phase === "flying") { Snd.sound("launch"); Snd.engineStart(); }
        else if (phase === "crashed") { Snd.engineStop(); Snd.sound("crash"); scene?.explode(); buzz([70, 40, 140]); }
        else if (phase === "cashed") { Snd.engineStop(); Snd.sound("cashout"); buzz(45); }
        q.lastPhase = phase;
      }
      if (phase === "flying") {
        for (const ms of milestonesCrossed(q.prev, q.mult)) {
          const lvl = milestoneLevel(ms);
          scene?.firework(lvl); Snd.sound("chime", lvl); setNote(`Milestone ${ms}x`);
        }
        q.prev = q.mult;
        Snd.engineSet(q.mult);
        if (q.target !== null && !q.autoFired && q.mult >= q.target) {   // auto cash-out: the normal request, the server decides the payout
          q.autoFired = true;
          void q.onCash();
          window.setTimeout(() => { q.autoFired = false; }, 1500);      // if it did not go through and we are still flying, try again
        }
      }
      scene?.frame(dt, { phase, mult: q.mult, secs: q.secs, growth: q.growth });

      // DOM text is written here, only when it changed
      const m = q.mult;
      const txt = m.toFixed(2) + "x";
      const el = multRef.current;
      if (el) {
        if (txt !== q.txt) { el.textContent = txt; q.txt = txt; }
        const col = phase === "crashed" ? "#ff4d3d" : phase === "cashed" ? "#3cffb0" : phase === "idle" ? "#bcd0ff" : multColor(m);
        if (col !== q.col) { el.style.color = col; q.col = col; }
      }
      if (phase === "flying") {
        const v = money(cashValue(q.amount, m));
        if (valRef.current && v !== q.val) { valRef.current.textContent = v; q.val = v; }
        const xt = "x" + m.toFixed(2);
        if (xRef.current && xt !== q.xt) { xRef.current.textContent = xt; q.xt = xt; }
      }
    };
    raf = requestAnimationFrame(loop);

    const vis = () => {
      if (document.hidden) Snd.engineStop();
      else if (R.current.phase === "flying" && !R.current.muted) Snd.engineStart();
    };
    document.addEventListener("visibilitychange", vis);
    return () => {
      cancelAnimationFrame(raf); ro?.disconnect(); Snd.engineStop();
      window.removeEventListener("pointerdown", unlock); document.removeEventListener("visibilitychange", vis);
    };
  }, []);

  const checkStatus = async () => {
    if (!activeRound?.roundId || checking) return;
    setChecking(true);
    try { onStatusResolved(await post("/games/crash/status", { roundId: activeRound.roundId })); }
    catch (e) { onError?.(e); }
    finally { setChecking(false); }
  };

  // ---- view model
  const proof = lastOut?.game === "crash" ? lastOut.proof : null;
  const seedHash: string = activeRound?.seedHash ?? proof?.seedHash ?? "";
  const stakeLocked = flying || busy;
  const youRow: LivePlayer | null = flying
    ? { tag: s.you, me: true, bet: amount, state: "riding", multiplier: null }
    : ended ? { tag: s.you, me: true, bet: amount, state: ended.kind === "cashed" ? "cashed" : "crashed", multiplier: ended.kind === "cashed" ? ended.multiplier : null } : null;
  const rows = [...(youRow ? [youRow] : []), ...players.filter((p) => !p.me)];
  const ridingN = rows.filter((p) => p.state === "riding").length;
  const cashedN = rows.filter((p) => p.state === "cashed").length;
  const inv = autoCash && target === null;

  return (
    <div className={"cz" + (flying ? " flying" : "")}>
      <div className="cz-hist" role="list" aria-label={s.recent}>
        {recent.length === 0 && <span className="cz-hist-empty">{s.noRecent}</span>}
        {recent.map((v, i) => <span key={i + ":" + v} role="listitem" className={"cz-pill " + pillOf(v)}>{v.toFixed(2)}x</span>)}
      </div>

      <div className="cz-stage" ref={wrapRef}>
        <canvas ref={canvasRef} aria-hidden="true" />
        <div className="cz-top">
          <span>{flying ? s.running : s.idle}</span>
          <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
            {reconnecting && <span className="cz-net" role="status">{s.reconnecting}</span>}
            <SfxToggle muted={muted} onToggle={toggle} lang={lang} />
          </span>
        </div>
        <div className="cz-center">
          <div className="cz-mult" ref={multRef} aria-hidden="true" suppressHydrationWarning />
          {ended && (
            <div className={"cz-banner " + ended.kind} role="status">
              {ended.kind === "crashed"
                ? <>💥 {s.crashed}<small>{s.crashedAt} {(ended.crashPoint ?? 1).toFixed(2)}x</small></>
                : <>{s.cashed} · {ended.multiplier.toFixed(2)}x<small>{s.wonAmount} {money(ended.payout)} {s.unit}</small></>}
            </div>
          )}
        </div>
      </div>

      <div className="cz-side">
        <div className="cz-board">
          {onSelectStake && (
            <div>
              <div className="cz-lab">{s.stake} ({s.unit})</div>
              <div className="cz-stake">
                <button type="button" className="cz-chip" disabled={stakeLocked} onClick={() => onSelectStake(chipStake("half", amount, bal))}>{s.half}</button>
                <input className="cz-input" type="number" inputMode="decimal" min={0} step="0.01" aria-label={s.stake} disabled={stakeLocked}
                  value={Number.isFinite(amount) ? amount : ""} onChange={(e) => onSelectStake(Number(e.target.value))} />
                <button type="button" className="cz-chip" disabled={stakeLocked} onClick={() => onSelectStake(chipStake("double", amount, bal))}>{s.double}</button>
                <button type="button" className="cz-chip max" disabled={stakeLocked} onClick={() => onSelectStake(chipStake("max", amount, bal))}>{s.max}</button>
              </div>
            </div>
          )}

          {!flying ? (
            <button key="bet" type="button" className="cz-go" disabled={disabled || busy || !(amount > 0)} onClick={() => { Snd.unlock(); void onStart(); }}>
              <span className="t">🚀 {s.bet}</span>
              <span className="v">{money(amount)} {s.unit}</span>
            </button>
          ) : (
            <button key="cash" type="button" className="cz-go cash" disabled={busy || checking} onClick={() => { Snd.unlock(); void onCashout(); }}>
              <span className="t">{s.cash}</span>
              <span className="v"><span ref={valRef} suppressHydrationWarning /> {s.unit}</span>
              <span className="x" ref={xRef} suppressHydrationWarning>{s.take}</span>
            </button>
          )}

          <div className="cz-auto">
            <label className="cz-tog">
              <input type="checkbox" checked={autoBet} onChange={(e) => { setAutoBet(e.target.checked); if (e.target.checked) setAutoLeft(AUTO_MAX); }} />
              <span>{s.autoBet}{autoBet ? ` (${autoLeft})` : ""}</span>
            </label>
            <div className="cz-target">
              <label className="cz-tog">
                <input type="checkbox" checked={autoCash} onChange={(e) => setAutoCash(e.target.checked)} />
                <span>{s.autoCash}</span>
              </label>
              <input className="cz-input" inputMode="decimal" aria-label={s.autoCash} aria-invalid={inv} disabled={!autoCash} value={targetStr}
                onChange={(e) => setTargetStr(e.target.value)} style={{ maxWidth: 76 }} />
              <span>x</span>
            </div>
          </div>
          <p className="cz-note">{s.autoHint}</p>
          {flying && <button type="button" className="cz-ghost" disabled={busy || checking} onClick={checkStatus}>{checking ? "..." : s.check}</button>}
        </div>

        <div className="cz-live">
          <h4><span>{s.live}</span><span>{ridingN} {s.flying} · {cashedN} {s.cashedLbl}</span></h4>
          <div className="cz-rows" role="list">
            {rows.length === 0 && <div className="cz-empty">{s.none}</div>}
            {rows.map((p, i) => (
              <div key={p.tag + i} role="listitem" className={"cz-row " + p.state + (p.me ? " me" : "")}>
                <span className="cz-tag">{p.me ? s.you : p.tag}</span>
                <span>{money(p.bet)}</span>
                <span className="cz-st"><i className="cz-dot" aria-hidden="true" />
                  {p.state === "cashed" ? (p.multiplier ? p.multiplier.toFixed(2) + "x" : s.cashedLbl) : p.state === "riding" ? s.riding : s.boom}
                </span>
              </div>
            ))}
          </div>
        </div>

        {(seedHash || proof) && (
          <details className="cz-fair">
            <summary>{s.fair}</summary>
            <p style={{ margin: "4px 0" }}>{s.seedHint}</p>
            {seedHash && <code>{s.seed}: {seedHash}</code>}
            {proof?.seed && <code>{s.revealed}: {String(proof.seed)}</code>}
            {proof?.hmac && <code>{s.hmac}: {String(proof.hmac)}</code>}
          </details>
        )}
      </div>
      <p className="cz-sr" aria-live="polite">{note}</p>
    </div>
  );
}
