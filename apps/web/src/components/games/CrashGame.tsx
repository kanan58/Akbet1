"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { post } from "../../ui";
import { SfxToggle } from "./sfx";
import { H, MILESTONES, W, cashedAt, crashAt, makeFx, makeLayers, render, resetFx, update, type Fx, type Labels } from "./crashFx";
import * as snd from "./crashSfx";
import "./crash.css";

interface CrashProps {
  amount: number;
  busy: boolean;
  disabled: boolean;
  lang: "en" | "am";
  activeRound: any;
  lastOut: any;
  onStart: () => Promise<void>;
  onCashout: () => Promise<void>;
  onStatusResolved: (res: any) => void;
  onError?: (err: any) => void;
  balance?: string | null;
  onSelectStake?: (v: number) => void;
}

const TEXT = {
  en: {
    bet: "BET", cashout: "CASH OUT", take: "TAKE", ready: "Ready for launch", crashed: "CRASHED!", cashed: "CASHED OUT",
    check: "Check status", half: "½", dbl: "2x", max: "Max", autoBet: "Auto-bet", autoCash: "Auto cash-out (x)", off: "off",
    board: "My rides", you: "You", noRides: "No rides yet. Place a bet to launch.", history: "Recent crashes", alt: "Rocket flight graph",
    lowBal: "Auto-bet stopped: balance too low", running: "In flight. Cash out before it crashes!", won: "Cashed out", lost: "Crashed",
    autoStopped: "Auto-bet finished 25 rounds",
  },
  am: {
    bet: "ተወራረድ", cashout: "ገንዘብ ተቀበል", take: "ውሰድ", ready: "ለማስነሳት ዝግጁ", crashed: "ተከሰከሰ!", cashed: "ተቀብለዋል",
    check: "ሁኔታ አረጋግጥ", half: "½", dbl: "2x", max: "ከፍተኛ", autoBet: "ራስ-ውርርድ", autoCash: "ራስ-ተቀበል (x)", off: "ጠፍቷል",
    board: "የእኔ ጉዞዎች", you: "እርስዎ", noRides: "እስካሁን ጉዞ የለም። ለመጀመር ይወራረዱ።", history: "የቅርብ ጊዜ ውጤቶች", alt: "የሮኬት በረራ ግራፍ",
    lowBal: "ራስ-ውርርድ ቆሟል፡ ቀሪ ሂሳብ በቂ አይደለም", running: "በበረራ ላይ። ሳይከሰከስ ገንዘብ ይቀበሉ!", won: "ተቀብለዋል", lost: "ተከሰከሰ",
    autoStopped: "ራስ-ውርርድ 25 ዙር ጨርሷል",
  },
};

type Pill = { m: number; w: boolean };
type Ride = { amount: number; mult: number; won: boolean; payout: number };

const K_HIST = "akbet.crash.hist";
const K_MUTE = "akbet.crash.mute";
const K_AUTO = "akbet.crash.autocash";
const MAX_AUTO_ROUNDS = 25;

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, v: unknown) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode / quota */ }
}
const f2 = (n: number) => Math.floor(n * 100) / 100;
const num = (v: unknown, d: number) => { const n = Number(v); return Number.isFinite(n) ? n : d; };

export default function CrashGame(props: CrashProps) {
  const { amount, busy, disabled, lang, activeRound, lastOut, balance, onSelectStake } = props;
  const s = TEXT[lang];
  const P = useRef(props);
  P.current = props;

  const rid: string | undefined = activeRound?.roundId || undefined;
  const open = !!rid;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fxRef = useRef<Fx | null>(null);
  const activeRef = useRef<any>(null);
  activeRef.current = activeRound;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const amountRef = useRef(amount);
  amountRef.current = amount;
  const labelsRef = useRef<Labels>({ ready: s.ready, crashed: s.crashed, cashed: s.cashed });
  labelsRef.current = { ready: s.ready, crashed: s.crashed, cashed: s.cashed };

  const [live, setLive] = useState(1);
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  const [muted, setMuted] = useState<boolean>(() => load(K_MUTE, false));
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const [autoCash, setAutoCash] = useState<string>(() => load(K_AUTO, ""));
  const av = parseFloat(String(autoCash).replace(",", "."));
  const autoRef = useRef(0);
  autoRef.current = Number.isFinite(av) && av >= 1.01 ? Math.min(av, 1000) : 0;
  const [autoBet, setAutoBet] = useState(false);
  const autoBetRef = useRef(false);
  autoBetRef.current = autoBet;
  const autoCount = useRef(0);
  const lastEnd = useRef(0);
  const [vis, setVis] = useState(0);
  const [hist, setHist] = useState<Pill[]>(() => load<Pill[]>(K_HIST, []).filter((p) => p && Number.isFinite(p.m)).slice(0, 14));
  const histRef = useRef<Pill[]>(hist);
  const [rides, setRides] = useState<Ride[]>([]);
  const [note, setNote] = useState("");
  const [sr, setSr] = useState("");

  const fxRound = useRef<string>("");
  const firedRef = useRef<{ id: string; at: number } | null>(null);
  const stakeRef = useRef(amount);
  const handled = useRef<any>(lastOut); // a result that was already there on mount must not animate

  // ---------- canvas loop: requestAnimationFrame, clamped dt, pooled particles ----------
  useEffect(() => {
    const cv = canvasRef.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx) return;
    const conn = (navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    const low = (navigator.hardwareConcurrency || 4) <= 2 || !!conn?.saveData || /(^|-)2g$/.test(conn?.effectiveType || "");
    const reduced = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const sc = low ? 1 : Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(W * sc);
    cv.height = Math.round(H * sc);
    const layers = makeLayers(sc);
    const fx = makeFx(low, reduced, labelsRef.current);
    fxRef.current = fx;

    let raf = 0, last = performance.now(), acc = 0, noRound = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dtRaw = Math.min(0.25, (now - last) / 1000);
      last = now;
      if (document.hidden) return;
      const ar = activeRef.current;
      const flying = !!ar?.roundId;
      fx.labels = labelsRef.current;

      // idle and calm end-of-round frames only need ~30fps
      let dt = dtRaw;
      if (!flying && (fx.phase === "idle" || fx.clock - fx.phaseAt > 3.2)) {
        acc += dtRaw;
        if (acc < 1 / 30) return;
        dt = acc;
        acc = 0;
      } else acc = 0;

      let t = fx.t, mult = fx.mult, growth = fx.growth;
      if (flying) {
        if (fxRound.current !== ar.roundId) { // a new (or resumed) round
          fxRound.current = ar.roundId;
          resetFx(fx);
          firedRef.current = null;
          stakeRef.current = amountRef.current;
          if (!mutedRef.current) snd.roarStart();
        }
        growth = num(ar.growth, 0.1);
        t = Math.max(0, (Date.now() + num(ar.offset, 0) - num(ar.startedAt, Date.now())) / 1000);
        mult = Math.max(1, Math.exp(growth * t));
        noRound = 0;
      } else if (fx.phase === "flying") {
        noRound += dtRaw; // the round vanished without a result: do not leave the rocket hanging
        if (noRound > 2.5) { resetFx(fx); snd.roarStop(); noRound = 0; }
      } else noRound = 0;

      const ev = update(fx, dt, flying, t, mult, growth);
      for (const e of ev) {
        if (e.type === "milestone" && !mutedRef.current) snd.chime(Math.max(0, (MILESTONES as readonly number[]).indexOf(e.level)));
      }
      render(ctx, fx, layers, sc);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); snd.roarStop(); fxRef.current = null; };
  }, []);

  // ---------- round result (cash-out win or crash), from the hub's lastOut ----------
  useEffect(() => {
    const o = lastOut;
    if (!o || o === handled.current) return;
    if (o.game !== "crash" || o.open === true || o.status === "open") return;
    handled.current = o;
    const fx = fxRef.current;
    snd.roarStop();
    lastEnd.current = Date.now();
    const won = !!(o.won || o.push);
    const m = num(o.multiplier, NaN);
    const cp = num(o.crashPoint, NaN);
    const payout = num(o.payout, 0);
    const stake = stakeRef.current;
    if (won) {
      const shown = Number.isFinite(m) && m >= 1 ? m : fx?.mult ?? 1;
      if (fx) cashedAt(fx, shown, fx.growth, "+" + payout.toFixed(2) + " ETB");
      if (!mutedRef.current) snd.cashout();
      pushHist(shown, true);
      setRides((r) => [{ amount: stake, mult: shown, won: true, payout }, ...r].slice(0, 6));
      setSr(s.cashed + " " + shown.toFixed(2) + "x");
    } else {
      const shown = Number.isFinite(cp) && cp >= 1 ? cp : Number.isFinite(m) && m >= 1 ? m : fx?.mult ?? 1;
      if (fx) crashAt(fx, shown, fx.growth);
      if (!mutedRef.current) snd.explode();
      pushHist(shown, false);
      setRides((r) => [{ amount: stake, mult: shown, won: false, payout: 0 }, ...r].slice(0, 6));
      setSr(s.crashed + " " + shown.toFixed(2) + "x");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastOut]);

  function pushHist(m: number, w: boolean) {
    const n = [{ m, w }, ...histRef.current].slice(0, 14);
    histRef.current = n;
    setHist(n);
    save(K_HIST, n);
  }

  // ---------- server status poll: the crash point is secret until the server settles the round ----------
  const checkStatus = useCallback(async (manual: boolean) => {
    const ar = activeRef.current;
    if (!ar?.roundId || checkingRef.current) return;
    checkingRef.current = true;
    if (manual) setChecking(true);
    try {
      const res = await post("/games/crash/status", { roundId: ar.roundId });
      if (activeRef.current?.roundId === ar.roundId && (manual || res?.open === false)) P.current.onStatusResolved(res);
    } catch (e) {
      if (manual) P.current.onError?.(e); // background polls fail silently and retry on the next tick
    } finally {
      checkingRef.current = false;
      if (manual) setChecking(false);
    }
  }, []);

  useEffect(() => {
    if (!rid) return;
    const id = setInterval(() => {
      if (document.hidden || busyRef.current) return;
      void checkStatus(false);
    }, 1500);
    return () => clearInterval(id);
  }, [rid, checkStatus]);

  // ---------- live value for the button + client-side auto cash-out (the server still decides the final multiplier) ----------
  useEffect(() => {
    if (!rid) { setLive(1); return; }
    const id = setInterval(() => {
      const ar = activeRef.current;
      if (!ar?.roundId) return;
      const secs = Math.max(0, (Date.now() + num(ar.offset, 0) - num(ar.startedAt, Date.now())) / 1000);
      const m = Math.max(1, f2(Math.exp(num(ar.growth, 0.1) * secs)));
      setLive(m);
      if (!mutedRef.current) snd.roarSet(m);
      const ac = autoRef.current, f = firedRef.current;
      if (ac > 0 && m >= ac && !busyRef.current && (!f || f.id !== ar.roundId || Date.now() - f.at > 3000)) {
        firedRef.current = { id: ar.roundId, at: Date.now() };
        Promise.resolve(P.current.onCashout()).catch(() => {});
      }
    }, 100);
    return () => clearInterval(id);
  }, [rid]);

  // ---------- auto-bet ----------
  useEffect(() => {
    const h = () => setVis((v) => v + 1);
    document.addEventListener("visibilitychange", h);
    return () => document.removeEventListener("visibilitychange", h);
  }, []);

  useEffect(() => {
    if (!autoBet || rid || busy || document.hidden) return;
    if (disabled || !(amount > 0)) { setAutoBet(false); return; }
    const bal = Number(balance);
    if (balance != null && Number.isFinite(bal) && bal < amount) { setAutoBet(false); setNote(s.lowBal); return; }
    if (autoCount.current >= MAX_AUTO_ROUNDS) { setAutoBet(false); setNote(s.autoStopped); return; }
    const wait = lastEnd.current ? Math.max(300, 2200 - (Date.now() - lastEnd.current)) : 700;
    let dog = 0;
    const tm = setTimeout(() => {
      if (!autoBetRef.current || activeRef.current?.roundId || busyRef.current) return;
      autoCount.current++;
      Promise.resolve(P.current.onStart())
        .catch(() => {})
        .finally(() => {
          // no round started (error, low balance on the server): stop instead of retrying forever
          dog = window.setTimeout(() => { if (autoBetRef.current && !activeRef.current?.roundId) setAutoBet(false); }, 1500);
        });
    }, wait);
    return () => { clearTimeout(tm); clearTimeout(dog); };
  }, [autoBet, rid, busy, disabled, amount, balance, vis, s.lowBal, s.autoStopped]);

  // ---------- handlers ----------
  const start = () => {
    snd.unlockAudio();
    setNote("");
    Promise.resolve(P.current.onStart()).catch(() => {});
  };
  const cash = () => { Promise.resolve(P.current.onCashout()).catch(() => {}); };
  const toggleMute = () => {
    const nm = !muted;
    setMuted(nm);
    mutedRef.current = nm;
    save(K_MUTE, nm);
    if (nm) snd.roarStop();
    else { snd.unlockAudio(); if (activeRef.current?.roundId) snd.roarStart(); }
  };
  const toggleAuto = () => {
    if (!autoBet) { autoCount.current = 0; lastEnd.current = 0; snd.unlockAudio(); }
    setNote("");
    setAutoBet(!autoBet);
  };
  const onAutoCash = (v: string) => {
    const clean = v.replace(/[^0-9.,]/g, "").slice(0, 7);
    setAutoCash(clean);
    save(K_AUTO, clean);
  };

  const balN = balance != null && Number.isFinite(Number(balance)) ? Number(balance) : null;
  const locked = open || busy || !onSelectStake;
  const half = () => onSelectStake?.(Math.max(1, f2(amount / 2)));
  const dbl = () => onSelectStake?.(Math.max(1, balN != null ? Math.min(f2(amount * 2), f2(balN)) : f2(amount * 2)));
  const max = () => { if (balN != null && balN >= 1) onSelectStake?.(f2(balN)); };

  const shownAmt = Number.isFinite(amount) ? amount : 0;
  const potential = f2(shownAmt * live);
  const cls = (m: number) => (m >= 10 ? "cr-gold" : m >= 2 ? "cr-vio" : "cr-blue");

  return (
    <div className="cr">
      <div className="cr-top">
        <div className="cr-ribbon" role="list" aria-label={s.history}>
          {hist.length === 0 ? (
            <span className="cr-pill cr-blue">1.00x</span>
          ) : (
            hist.map((h, i) => (
              <span key={i} role="listitem" className={"cr-pill " + cls(h.m) + (h.w ? " cr-won" : "")}>{h.m.toFixed(2)}x</span>
            ))
          )}
        </div>
        <SfxToggle muted={muted} onToggle={toggleMute} lang={lang} />
      </div>

      <div className="cr-stage">
        <canvas ref={canvasRef} className="cr-canvas" role="img" aria-label={s.alt} />
      </div>
      <div className="cr-sr" aria-live="polite">{sr}</div>

      <div className="cr-panel">
        <div className="cr-chips">
          <button type="button" className="cr-chip" disabled={locked} onClick={half}>{s.half}</button>
          <button type="button" className="cr-chip" disabled={locked} onClick={dbl}>{s.dbl}</button>
          <button type="button" className="cr-chip" disabled={locked || balN == null || balN < 1} onClick={max}>{s.max}</button>
        </div>

        {!open ? (
          <button type="button" className="cr-cta" disabled={disabled || busy || !(amount > 0)} onClick={start}>
            <span>🚀 {s.bet} {shownAmt} ETB</span>
          </button>
        ) : (
          <button type="button" className="cr-cta take" disabled={busy || checking} onClick={cash}>
            <span>{s.cashout} {potential.toFixed(2)} ETB</span>
            <span className="cr-cta-sub">{s.take} x{live.toFixed(2)}</span>
          </button>
        )}

        <div className="cr-row">
          <button type="button" role="switch" aria-checked={autoBet} className="cr-switch" onClick={toggleAuto}>
            <span>{s.autoBet}</span>
            <span className="cr-knob" />
          </button>
          <label className="cr-field">
            <span>{s.autoCash}</span>
            <input className="cr-input" inputMode="decimal" placeholder={s.off} value={autoCash} onChange={(e) => onAutoCash(e.target.value)} />
          </label>
        </div>

        {open && <p className="cr-hint">{s.running}</p>}
        {open && (
          <button type="button" className="cr-link" disabled={busy || checking} onClick={() => void checkStatus(true)}>
            {checking ? "..." : s.check}
          </button>
        )}
        {note && <p className="cr-note" role="status">{note}</p>}
      </div>

      {/* Honest board: the backend has no multiplayer, so this lists only the player's own rides. */}
      <div className="cr-board">
        <h4>{s.board}</h4>
        <ul className="cr-list">
          {open && (
            <li className="live">
              <span>{s.you}</span>
              <b>{shownAmt} ETB</b>
              <i>x{live.toFixed(2)}</i>
            </li>
          )}
          {rides.map((r, i) => (
            <li key={i} className={r.won ? "win" : "lose"}>
              <span>{r.won ? s.won : s.lost}</span>
              <b>{r.amount} ETB</b>
              <i>{r.won ? "+" + r.payout.toFixed(2) + " " : ""}x{r.mult.toFixed(2)}</i>
            </li>
          ))}
          {!open && rides.length === 0 && <li className="cr-empty">{s.noRides}</li>}
        </ul>
      </div>
    </div>
  );
}
