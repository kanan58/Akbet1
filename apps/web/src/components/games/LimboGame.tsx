"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/firebase";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { buzz, calm, floor2, money } from "./zxkit";
import "./batch1.css";
import "./zx.css";

// Rocket Launch Limbo. The game itself is unchanged and stays on the server: POST /games/limbo { amount, target } rolls the
// multiplier from the committed round seed, settles the bet and returns { roll, target, win, payout, ... }. The page only
// shows that answer: the rocket climbs to the rolled multiplier and the counter climbs with it. A bet wins when the roll is at
// least the target. The odds shown come from GET /games/limbo/quote (win chance = RTP / target), so the screen never invents a
// number. Everything is inline SVG + CSS (no image requests) and the animation is skipped for reduced motion / data saver.

const TEXT = {
  en: {
    target: "Target", chance: "Win chance", payout: "Payout", bet: "Bet", betAmount: "Bet amount",
    half: "½", double: "2×", max: "Max", launching: "Launching…", won: "WIN", lost: "MISS", rolled: "rolled", targetIs: "TARGET",
    hint: "Win if the rocket reaches your target", auto: "Auto", rounds: "rounds", startAuto: "Start auto", stopAuto: "Stop auto", left: "left",
    history: "Recent rolls", autoNote: "Auto stops on any error, when you press Stop, or after the rounds you choose.",
  },
  am: {
    target: "ዒላማ", chance: "የማሸነፍ ዕድል", payout: "ክፍያ", bet: "ውርርድ", betAmount: "የውርርድ መጠን",
    half: "½", double: "2×", max: "ከፍተኛ", launching: "በማምጠቅ ላይ…", won: "አሸነፉ", lost: "ሳቱ", rolled: "የወጣው", targetIs: "ዒላማ",
    hint: "ሮኬቱ ዒላማዎ ላይ ከደረሰ ያሸንፋሉ", auto: "አውቶ", rounds: "ዙሮች", startAuto: "አውቶ ጀምር", stopAuto: "አውቶ አቁም", left: "ቀሩ",
    history: "የቅርብ ጊዜ ውጤቶች", autoNote: "አውቶ በማንኛውም ስህተት፣ አቁም ሲሉ ወይም ከመረጡት ዙሮች በኋላ ይቆማል።",
  },
};
const PRESETS = [1.5, 2, 3, 5, 10, 50];
const AUTO_ROUNDS = [5, 10, 25];
const MIN = 1.1, MAX = 100;
const clampTarget = (v: number) => Math.min(MAX, Math.max(MIN, Math.round(v * 100) / 100));
// The slider moves on a log scale so 1.1x-10x gets as much room as 10x-100x.
const toPos = (t: number) => Math.round((Math.log(t / MIN) / Math.log(MAX / MIN)) * 1000);
const fromPos = (p: number) => clampTarget(MIN * Math.pow(MAX / MIN, p / 1000));

// Stage geometry (viewBox 320 x 210): the rocket's base sits on the pad at BASE_Y and climbs RANGE units; its nose is NOSE above the base.
const BASE_Y = 178, RANGE = 86, NOSE = 70, ROCKET_X = 84;

// A fixed field of stars (same on every phone, nothing random at render time).
const STARS: [number, number, number][] = (() => {
  let s = 7;
  const out: [number, number, number][] = [];
  for (let i = 0; i < 30; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff; const x = s % 320;
    s = (s * 1103515245 + 12345) & 0x7fffffff; const y = s % 150;
    out.push([x, y, 0.5 + (s % 3) * 0.45]);
  }
  return out;
})();

export default function LimboGame({ amount, busy, disabled, lang, lastOut, runBet, balance, onSelectStake }: GameProps) {
  const s = TEXT[lang];
  const { muted, toggle, play } = useSfx();
  const [text, setText] = useState("2.00");
  const [quote, setQuote] = useState<{ chance: number; maxPayout?: number; target: number } | null>(null);
  const [chanceText, setChanceText] = useState<string | null>(null);   // set while the win chance box is being typed in
  const [shown, setShown] = useState<number | null>(null);             // multiplier on the counter while the rocket climbs
  const [seen, setSeen] = useState("");                                // round whose climb has started
  const [flying, setFlying] = useState(false);
  const [hist, setHist] = useState<{ roll: number; win: boolean }[]>([]);
  const [doneN, setDoneN] = useState(0);                               // counts finished climbs (drives Auto)
  const [autoMode, setAutoMode] = useState(false);
  const [autoN, setAutoN] = useState(10);
  const [auto, setAuto] = useState({ on: false, left: 0 });
  const autoRef = useRef({ on: false, left: 0 });
  const betRef = useRef<() => Promise<any>>(async () => undefined);

  const num = Number(text);
  const valid = Number.isFinite(num) && num >= MIN && num <= MAX;
  const target = valid ? clampTarget(num) : 0;
  const tgt = valid ? target : 2;

  // Odds from the server (debounced). rtpEst = RTP in percent, learned from the quote (chance = RTP / target).
  useEffect(() => {
    if (!valid) { setQuote(null); return; }
    let live = true;
    const h = setTimeout(() => {
      api(`/games/limbo/quote?target=${target}`).then((q: any) => { if (live) setQuote({ chance: Number(q.chance), maxPayout: q.maxPayout, target }); }).catch(() => { if (live) setQuote(null); });
    }, 250);
    return () => { live = false; clearTimeout(h); };
  }, [target, valid]);
  const [rtpEst, setRtpEst] = useState<number | null>(null);
  useEffect(() => { if (quote && Number.isFinite(quote.chance)) setRtpEst(quote.chance * quote.target); }, [quote]);

  // Recent rolls strip: seeded once from the player's own history, then every finished climb is added at the front.
  useEffect(() => {
    let live = true;
    api("/games/history?limit=30").then((rows: any[]) => {
      if (!live || !Array.isArray(rows)) return;
      const mine = rows.filter((r) => r.game === "limbo" && Number.isFinite(Number(r.outcome?.roll))).slice(0, 10)
        .map((r) => ({ roll: Number(r.outcome.roll), win: !!r.outcome.win }));
      setHist((h) => (h.length ? h : mine));
    }).catch(() => {});
    return () => { live = false; };
  }, []);

  const last = lastOut?.game === "limbo" ? lastOut : null;

  // A tap sound when the request starts.
  const wasBusy = useRef(false);
  useEffect(() => { if (busy && !wasBusy.current) play("tap"); wasBusy.current = busy; }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps

  // The server answered: the rocket climbs to the roll (skipped for reduced motion / data saver), then the result sound.
  const raf = useRef(0);
  useEffect(() => {
    if (!last || busy) return;
    const end = Number(last.roll);
    if (!Number.isFinite(end)) return;
    const hit = !!last.win;
    setSeen(String(last.roundId ?? ""));
    const finish = () => {
      setShown(end);
      setFlying(false);
      play(hit ? (end >= 10 ? "fanfare" : "chime") : "thud");
      buzz(hit ? [20, 30, 20] : 40);
      setHist((h) => [{ roll: end, win: hit }, ...h].slice(0, 10));
      setDoneN((n) => n + 1);
    };
    if (calm()) { finish(); return; }
    setFlying(true);
    setShown(1);
    if (end <= 1.01) { const t = setTimeout(finish, 450); return () => clearTimeout(t); }   // fizzles on the pad
    play("whoosh");
    const t0 = performance.now();
    const dur = Math.min(2400, 900 + Math.log10(end) * 500);
    const lnEnd = Math.log(end);
    let lastTick = 0;
    const step = (now: number) => {
      const p = Math.max(0, Math.min(1, (now - t0) / dur)); // a frame stamp can land a hair before t0
      const e = 1 - Math.pow(1 - p, 2.2);
      setShown(Math.exp(lnEnd * e));
      const k = Math.floor(p * 10);
      if (k > lastTick && p < 1) { lastTick = k; play("tick", k); }
      if (p < 1) raf.current = requestAnimationFrame(step); else finish();
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [lastOut]); // eslint-disable-line react-hooks/exhaustive-deps

  // What the stage shows right now.
  const started = !!last && seen === String(last.roundId ?? "");
  const climbing = flying || (!!last && !busy && !started);          // the answer is in, the climb has not finished
  const phase: "idle" | "wait" | "fly" | "win" | "miss" = busy ? "wait" : climbing ? "fly" : last && shown !== null ? (last.win ? "win" : "miss") : "idle";
  const m = phase === "wait" || phase === "idle" ? 1 : phase === "fly" ? (started ? shown ?? 1 : 1) : shown ?? 1;
  const roll = last ? Number(last.roll) : 1;
  const scale = Math.max(tgt * 1.25, last && !busy ? roll * 1.08 : 0, 2);
  const hOf = (x: number) => Math.max(0, Math.min(1, Math.log(Math.max(1, x)) / Math.log(scale)));
  const baseY = BASE_Y - hOf(m) * RANGE;
  const lineY = BASE_Y - NOSE - hOf(tgt) * RANGE;
  const passed = m >= tgt - 1e-9 && phase !== "idle" && phase !== "wait";
  const green = phase === "win" || (phase === "fly" && passed);
  const counterColor = green ? "#22e58a" : phase === "miss" ? "#ff5d6c" : "#eaf0ff";
  const label = `${m.toFixed(2)}x`;
  const fs = label.length <= 5 ? 44 : label.length <= 6 ? 38 : label.length <= 7 ? 32 : label.length <= 8 ? 27 : 22;
  const payout = last && phase === "win" ? Number(last.payout ?? 0) : 0;
  const sub = phase === "wait" ? s.launching
    : phase === "win" ? `${s.won}  +${money(payout)}`
    : phase === "miss" ? `${s.lost} · ${s.targetIs} ${Number(last?.target ?? tgt).toFixed(2)}x`
    : `${s.targetIs} ${tgt.toFixed(2)}x`;
  const flameOn = phase === "wait" || phase === "fly";

  // Odds that follow the target at once (from the RTP learned from the quote), replaced by the server's number when it arrives.
  const localChance = rtpEst && valid ? Math.floor((rtpEst / target) * 10000) / 10000 : null;
  const chance = quote && valid && quote.target === target ? quote.chance : localChance;
  const payoutEst = valid ? Math.min(amount * target, quote?.maxPayout ?? Infinity) : 0;

  const onChance = (v: string) => {
    setChanceText(v);
    const c = Number(v);
    if (rtpEst && Number.isFinite(c) && c > 0) setText(clampTarget(rtpEst / c).toFixed(2));
  };

  const canBet = !disabled && !busy && !flying && valid && amount > 0;
  betRef.current = () => runBet("/games/limbo", { amount, target });

  const stopAuto = () => { autoRef.current = { on: false, left: 0 }; setAuto({ on: false, left: 0 }); };
  const bet = async () => { await betRef.current(); };
  const startAuto = async () => {
    if (!canBet) return;
    autoRef.current = { on: true, left: autoN - 1 };
    setAuto(autoRef.current);
    const r = await betRef.current();
    if (!r) stopAuto();
  };
  // Auto: after each finished climb place the next bet, until the rounds are used up, an error stops it, or the player presses Stop.
  useEffect(() => {
    if (!doneN || !autoRef.current.on) return;
    if (autoRef.current.left <= 0) { stopAuto(); return; }
    const t = setTimeout(async () => {
      if (!autoRef.current.on) return;
      autoRef.current = { on: true, left: autoRef.current.left - 1 };
      setAuto(autoRef.current);
      const r = await betRef.current();
      if (!r) stopAuto();
    }, 650);
    return () => clearTimeout(t);
  }, [doneN]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { autoRef.current = { on: false, left: 0 }; }, []);

  const bal = Number(balance);
  const stakeLocked = busy || flying || auto.on || !onSelectStake;
  const setStake = (v: number) => { if (onSelectStake && v > 0) { play("tick"); onSelectStake(v); } };

  const cta = auto.on ? `${s.stopAuto} · ${auto.left} ${s.left}` : autoMode ? `${s.startAuto} · ${autoN} ${s.rounds}` : s.bet;
  const onCta = auto.on ? stopAuto : autoMode ? startAuto : bet;

  return (
    <div className={"zx lb"}>
      <style>{CSS}</style>
      <div className="zx-head"><span className="zx-tag">Limbo</span><SfxToggle muted={muted} onToggle={toggle} lang={lang} /></div>
      <div className="zx-panel">
        <div className="lb-hist" role="list" aria-label={s.history}>
          {hist.length === 0 && <span className="lb-pill l" role="listitem">1.00x</span>}
          {hist.map((h, i) => <span key={i} role="listitem" className={"lb-pill " + (h.win ? "w" : "l")}>{h.roll.toFixed(2)}x</span>)}
        </div>

        <div className={"lb-stage lb-" + phase} aria-live="polite">
          <svg viewBox="0 0 320 210" role="img" aria-label={`${label} · ${sub}`}>
            <defs>
              <linearGradient id="lbSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#04060f" /><stop offset=".6" stopColor="#0b1230" /><stop offset="1" stopColor="#1b2254" /></linearGradient>
              <linearGradient id="lbBody" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#9aa6c9" /><stop offset=".35" stopColor="#ffffff" /><stop offset=".7" stopColor="#e1e7f6" /><stop offset="1" stopColor="#7f8bb3" /></linearGradient>
              <linearGradient id="lbFlame" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff6b0" /><stop offset=".45" stopColor="#ffb02e" /><stop offset="1" stopColor="#ff4d1a" stopOpacity=".15" /></linearGradient>
              <radialGradient id="lbPlanet" cx=".35" cy=".3" r=".8"><stop offset="0" stopColor="#c9a6ff" /><stop offset="1" stopColor="#3a2a86" /></radialGradient>
              <radialGradient id="lbMoon" cx=".35" cy=".3" r=".8"><stop offset="0" stopColor="#ffd9a0" /><stop offset="1" stopColor="#9a5b34" /></radialGradient>
            </defs>
            <rect width="320" height="210" fill="url(#lbSky)" />
            <g fill="#fff" style={{ transform: `translateY(${(hOf(m) * 20).toFixed(1)}px)` }}>
              {STARS.map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} opacity={0.35 + (i % 4) * 0.15} />)}
            </g>
            <circle cx="262" cy="44" r="15" fill="url(#lbPlanet)" />
            <ellipse cx="262" cy="44" rx="27" ry="6" fill="none" stroke="#cdb2ff" strokeOpacity=".55" strokeWidth="2" transform="rotate(-18 262 44)" />
            <circle cx="30" cy="40" r="8" fill="url(#lbMoon)" opacity=".9" />
            <circle cx="140" cy="24" r="3.5" fill="#6f7fd8" opacity=".7" />
            {/* rocky crater silhouettes */}
            <path d="M0 210 L0 164 L26 148 L52 168 L88 142 L124 168 L160 154 L200 172 L240 144 L280 168 L320 150 L320 210 Z" fill="#0c1230" />
            <path d="M0 210 L0 190 Q60 176 120 190 T240 186 T320 184 L320 210 Z" fill="#171f45" />
            <ellipse cx="244" cy="196" rx="22" ry="4" fill="#0c1230" opacity=".8" />
            <ellipse cx="290" cy="200" rx="14" ry="3" fill="#0c1230" opacity=".8" />
            <ellipse cx={ROCKET_X} cy="183" rx="42" ry="6" fill="#262f5c" />
            {/* target line: the rocket's nose has to cross it */}
            <g style={{ transform: `translateY(${lineY.toFixed(1)}px)`, transition: phase === "fly" ? "none" : "transform .5s ease" }}>
              <line x1="0" x2="320" y1="0" y2="0" stroke={green ? "#22e58a" : "#f5b718"} strokeWidth="1.5" strokeDasharray="5 4" opacity=".75" />
              <text x="316" y="-4" textAnchor="end" fontSize="9" fontWeight="800" fill={green ? "#22e58a" : "#f5b718"}>{tgt.toFixed(2)}x</text>
            </g>
            {/* launch smoke */}
            <g fill="#b9c2e6">
              <circle className="lb-puff" cx={ROCKET_X - 14} cy="180" r="9" style={{ animationDelay: "0s" }} />
              <circle className="lb-puff" cx={ROCKET_X + 2} cy="184" r="12" style={{ animationDelay: ".35s" }} />
              <circle className="lb-puff" cx={ROCKET_X + 16} cy="180" r="9" style={{ animationDelay: ".7s" }} />
            </g>
            {/* the rocket */}
            <g style={{ transform: `translate(${ROCKET_X}px, ${baseY.toFixed(1)}px)`, transition: phase === "fly" ? "none" : "transform .35s ease-out" }}>
              <g className="lb-rocket">
                <g className="lb-flame" opacity={flameOn ? 1 : 0}>
                  <path d="M-7 0 C-8 14 -3 30 0 40 C3 30 8 14 7 0 Z" fill="url(#lbFlame)" />
                  <path d="M-3.5 0 C-4 8 -1.5 16 0 22 C1.5 16 4 8 3.5 0 Z" fill="#fff3b0" />
                </g>
                <path d="M-12 -26 C-22 -18 -27 -6 -28 6 L-12 -6 Z" fill="#e8394d" />
                <path d="M12 -26 C22 -18 27 -6 28 6 L12 -6 Z" fill="#e8394d" />
                <path d="M0 -72 C13 -60 15 -34 12 -8 L-12 -8 C-15 -34 -13 -60 0 -72 Z" fill="url(#lbBody)" stroke="#7f8bb3" strokeWidth=".6" />
                <path d="M0 -72 C6 -67 9.5 -58 11 -50 L-11 -50 C-9.5 -58 -6 -67 0 -72 Z" fill="#e8394d" />
                <rect x="-12.6" y="-22" width="25.2" height="5" fill="#e8394d" />
                <circle cx="0" cy="-36" r="7.5" fill="#1c3d9e" stroke="#cfe0ff" strokeWidth="2" />
                <circle cx="-2" cy="-38" r="2.2" fill="#9cc4ff" opacity=".85" />
                <path d="M-8 -8 L8 -8 L6.5 0 L-6.5 0 Z" fill="#55618a" />
              </g>
            </g>
            {/* the multiplier */}
            <text x="238" y="104" textAnchor="middle" fontSize={fs} fontWeight="900" fill={counterColor} stroke="#04060f" strokeWidth="5" paintOrder="stroke" className={phase === "win" ? "lb-pop" : undefined}>{label}</text>
            <text x="238" y="127" textAnchor="middle" fontSize="11" fontWeight="800" fill={phase === "win" ? "#22e58a" : phase === "miss" ? "#ff8a96" : "#9fb0e6"} stroke="#04060f" strokeWidth="3" paintOrder="stroke">{sub}</text>
          </svg>
        </div>
        <p className="zx-note" style={{ textAlign: "center", margin: "6px 0" }}>{phase === "miss" && last ? `${s.rolled} ${Number(last.roll).toFixed(2)}x` : s.hint}</p>

        <div className="lb-amt">
          <span className="lb-k">{s.betAmount}</span><b className="tabular">{money(amount)}</b>
          <div className="lb-mini">
            <button type="button" className="lb-chip" disabled={stakeLocked} onClick={() => setStake(Math.max(0.01, floor2(amount / 2)))}>{s.half}</button>
            <button type="button" className="lb-chip" disabled={stakeLocked} onClick={() => setStake(floor2(amount * 2))}>{s.double}</button>
            <button type="button" className="lb-chip" disabled={stakeLocked || !(bal > 0)} onClick={() => setStake(floor2(bal))}>{s.max}</button>
          </div>
        </div>

        <div className="lb-row">
          <div className="lb-card">
            <label className="lb-k" htmlFor="lb-target">{s.target}</label>
            <input id="lb-target" className={"lb-inp" + (valid ? "" : " bad")} type="number" inputMode="decimal" min={MIN} max={MAX} step="0.01" value={text}
              onChange={(e) => { setChanceText(null); setText(e.target.value); }}
              onBlur={() => valid && setText(clampTarget(num).toFixed(2))} />
          </div>
          <div className="lb-card">
            <label className="lb-k" htmlFor="lb-chance">{s.chance} %</label>
            <input id="lb-chance" className="lb-inp" type="number" inputMode="decimal" step="0.01" readOnly={!rtpEst}
              value={chanceText ?? (chance !== null ? chance.toFixed(2) : "")}
              onChange={(e) => onChance(e.target.value)} onBlur={() => setChanceText(null)} />
          </div>
          <div className="lb-card">
            <span className="lb-k">{s.payout}</span>
            <b className="lb-em tabular">{valid && amount > 0 ? money(payoutEst) : "—"}</b>
          </div>
        </div>
        <div className="zx-chancebar"><i style={{ width: `${chance !== null ? Math.min(100, chance) : 0}%` }} /></div>

        <input className="zx-range" type="range" min={0} max={1000} value={valid ? toPos(target) : 0} onChange={(e) => { setChanceText(null); setText(fromPos(Number(e.target.value)).toFixed(2)); }} aria-label={s.target} />
        <div className="lb-chips">
          {PRESETS.map((p) => (
            <button key={p} type="button" className={"lb-chip" + (valid && target === p ? " on" : "")} onClick={() => { play("tick"); setChanceText(null); setText(p.toFixed(2)); }}>{p}x</button>
          ))}
        </div>

        <div className="lb-auto">
          <button type="button" className={"lb-chip" + (autoMode ? " on" : "")} aria-pressed={autoMode} disabled={auto.on} onClick={() => { play("tap"); setAutoMode((v) => !v); }}>{s.auto}</button>
          {autoMode && AUTO_ROUNDS.map((n) => (
            <button key={n} type="button" className={"lb-chip" + (autoN === n ? " on" : "")} disabled={auto.on} onClick={() => setAutoN(n)}>{n}</button>
          ))}
        </div>
        {autoMode && <p className="zx-note">{s.autoNote}</p>}

        <button type="button" className={"lb-bet" + (auto.on ? " stop" : "")} disabled={auto.on ? false : !canBet} onClick={onCta}>{cta}</button>
      </div>
    </div>
  );
}

// Plain CSS. The motion below only runs while a bet is in flight and is switched off for reduced motion.
const CSS = `
.lb-hist{display:flex;gap:5px;overflow-x:auto;padding:1px 0 8px;scrollbar-width:none;min-height:30px}
.lb-hist::-webkit-scrollbar{display:none}
.lb-pill{flex:none;padding:3px 9px;border-radius:999px;font:800 12px/1.3 system-ui,sans-serif;font-variant-numeric:tabular-nums;border:1px solid}
.lb-pill.w{color:#05261a;background:#22e58a;border-color:#22e58a}
.lb-pill.l{color:#ffa3ad;background:rgba(255,93,108,.14);border-color:rgba(255,93,108,.4)}
.lb-stage{position:relative;border-radius:16px;overflow:hidden;border:1px solid #28336a;box-shadow:inset 0 0 26px rgba(0,0,0,.55);background:#070b1d;aspect-ratio:320/210}
.lb-stage svg{display:block;width:100%;height:100%}
.lb-flame{transform-box:fill-box;transform-origin:50% 0}
.lb-fly .lb-flame{animation:lbFlick .12s linear infinite}
.lb-wait .lb-flame{animation:lbFlickS .09s linear infinite}
.lb-wait .lb-rocket{animation:lbShake .08s linear infinite}
.lb-puff{opacity:0;transform-box:fill-box;transform-origin:center}
.lb-wait .lb-puff,.lb-fly .lb-puff{animation:lbPuff 1.2s ease-out infinite}
.lb-pop{transform-box:fill-box;transform-origin:center;animation:lbPop .4s ease-out}
@keyframes lbFlick{0%,100%{transform:scale(1,1)}50%{transform:scale(.88,1.3)}}
@keyframes lbFlickS{0%,100%{transform:scale(.7,.5)}50%{transform:scale(.6,.8)}}
@keyframes lbShake{0%,100%{transform:translate(0,0)}25%{transform:translate(-1px,.6px)}75%{transform:translate(1px,-.6px)}}
@keyframes lbPuff{0%{opacity:.7;transform:scale(.4)}100%{opacity:0;transform:scale(1.9) translateY(-6px)}}
@keyframes lbPop{0%{transform:scale(1.3)}100%{transform:scale(1)}}
@media (prefers-reduced-motion:reduce){.lb *{animation:none!important;transition:none!important}}
.lb-k{display:block;font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--zx-muted,#94a3b8)}
.lb-amt{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:6px 0}
.lb-amt .lb-k{flex:none}
.lb-amt b{flex:1;min-width:70px;font-size:16px}
.lb-mini{display:flex;gap:6px}
.lb-row{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:6px 0}
.lb-card{min-width:0;padding:6px 8px;border-radius:12px;background:var(--zx-panel2,#182340);border:1px solid var(--zx-line,#243356)}
.lb-card:focus-within{border-color:#22e58a}
.lb-inp{display:block;width:100%;min-width:0;margin:2px 0 0;padding:0;border:0;outline:0;background:transparent;color:inherit;font:800 17px/1.25 system-ui,sans-serif;font-variant-numeric:tabular-nums}
.lb-inp.bad{color:#ff8a96}
.lb-em{display:block;margin-top:2px;font-size:17px;line-height:1.25;color:#22e58a;overflow:hidden;text-overflow:ellipsis}
.lb-chips,.lb-auto{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}
.lb-chip{flex:1 1 0;min-width:42px;padding:8px 6px;border-radius:10px;border:1px solid var(--zx-line,#243356);background:var(--zx-panel2,#182340);color:inherit;font-weight:800;font-size:13px;cursor:pointer;-webkit-tap-highlight-color:transparent}
.lb-chip.on{border-color:#22e58a;color:#22e58a;background:rgba(34,229,138,.1)}
.lb-chip:disabled{opacity:.45;cursor:not-allowed}
.lb-chip:active:not(:disabled){transform:scale(.96)}
.lb-bet{position:relative;display:block;width:100%;margin-top:8px;padding:15px 12px;border:0;border-radius:14px;cursor:pointer;overflow:hidden;color:#04210f;font:900 20px/1 system-ui,sans-serif;letter-spacing:.04em;background:linear-gradient(#63f7ab,#1fc46c 55%,#14a355);box-shadow:0 5px 0 #0c6a38,0 10px 18px rgba(34,229,138,.28),inset 0 2px 0 rgba(255,255,255,.55);transition:transform .06s,box-shadow .06s;-webkit-tap-highlight-color:transparent}
.lb-bet:active:not(:disabled){transform:translateY(4px);box-shadow:0 1px 0 #0c6a38,0 4px 8px rgba(34,229,138,.2),inset 0 2px 0 rgba(255,255,255,.4)}
.lb-bet:disabled{filter:grayscale(.55) brightness(.8);cursor:not-allowed}
.lb-bet.stop{color:#fff;background:linear-gradient(#ff8a96,#e5384c 55%,#b82437);box-shadow:0 5px 0 #7d1624,0 10px 18px rgba(229,56,76,.28),inset 0 2px 0 rgba(255,255,255,.4)}
.lb-bet:focus-visible,.lb-chip:focus-visible{outline:2px solid #fff;outline-offset:2px}
`;
