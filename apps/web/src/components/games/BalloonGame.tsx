"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { BalloonLadderRow, BalloonRisk, BalloonRoundView } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { buzz, calm, floor2, money } from "./zxkit";
import { api, API_CONFIGURED } from "../../lib/firebase";
import * as fx from "./balloonSfx";
import "./balloon.css";

// Balloon (Pump): a pure SVG + CSS balloon, no images and no audio files. EVERY pump is decided by the server (one secret pop threshold
// fixed by the committed round seed, published pop chances). The balloon growing, the glow and the pop are only the picture of the
// answer the server already gave.

const RISKS: BalloonRisk[] = ["low", "medium", "high"];
const DEFAULT_MAX: Record<BalloonRisk, number> = { low: 40, medium: 30, high: 20 };
const SHARDS = Array.from({ length: 14 }, (_, i) => {
  const a = (i / 14) * Math.PI * 2, d = 70 + (i % 3) * 32;
  return { x: Math.round(Math.cos(a) * d), y: Math.round(Math.sin(a) * d - 24), r: (i % 2 ? 1 : -1) * (130 + i * 14) };
});
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const clamp = (n: number, lo: number, hi: number) => (n < lo ? lo : n > hi ? hi : n);

type Code = "en" | "am" | "om";
const TEXT: Record<Code, Record<string, string>> = {
  en: {
    title: "Balloon", play: "START", pump: "PUMP", cash: "CASH OUT", bet: "Bet", stake: "Stake", risk: "Risk", low: "Low", medium: "Medium", high: "High", upTo: "up to",
    next: "Next pump", pops: "pops", pays: "pays", pumpsLbl: "Pumps", value: "Cash-out value", recent: "Recent rounds", noRecent: "Your recent rounds appear here.",
    hint: "Each pump grows the balloon and the multiplier. Cash out any time after the first pump, before it pops.",
    note: "The server decides every pump with the odds shown. The balloon is for show only.", seed: "Seed hash (fixed before you play)",
    won: "CASHED OUT", full: "BALLOON FULL", capped: "MAX WIN REACHED", popped: "POP!", pumpNo: "Pump", half: "½", dbl: "2x", max: "Max", verify: "Use Verify below to check this round.",
  },
  am: {
    title: "ፊኛ", play: "ጀምር", pump: "ንፋ", cash: "ተቀበል", bet: "ውርርድ", stake: "መጠን", risk: "አደጋ", low: "ዝቅተኛ", medium: "መካከለኛ", high: "ከፍተኛ", upTo: "እስከ",
    next: "ቀጣይ ንፋት", pops: "ይፈነዳል", pays: "ይከፍላል", pumpsLbl: "ንፋቶች", value: "የሚቀበሉት", recent: "የቅርብ ጊዜ ዙሮች", noRecent: "የቅርብ ጊዜ ዙሮችዎ እዚህ ይታያሉ።",
    hint: "እያንዳንዱ ንፋት ፊኛውንና ብዜቱን ያሳድጋል። ከመጀመሪያው ንፋት በኋላ ከመፈንዳቱ በፊት በማንኛውም ጊዜ ይቀበሉ።",
    note: "እያንዳንዱን ንፋት ሰርቨሩ በሚታየው ዕድል ይወስናል። ፊኛው ለማሳያ ብቻ ነው።", seed: "የዘር ሃሽ (ከመጫወት በፊት የተወሰነ)",
    won: "ተቀብለዋል", full: "ፊኛው ሞላ", capped: "ከፍተኛ ሽልማት ደርሷል", popped: "ፈነዳ!", pumpNo: "ንፋት", half: "½", dbl: "2x", max: "ከፍተኛ", verify: "ይህን ዙር ለመፈተሽ ከታች «አረጋግጥ» ይጠቀሙ።",
  },
  om: {
    title: "Ballooni", play: "JALQABI", pump: "AFUUFI", cash: "FUDHADHU", bet: "Kaffaltii", stake: "Kaffaltii", risk: "Balaa", low: "Gad aanaa", medium: "Giddu galeessa", high: "Ol aanaa", upTo: "hanga",
    next: "Afuufa itti aanu", pops: "carraan cabuu", pays: "kaffala", pumpsLbl: "Afuufa", value: "Maallaqa fudhatamu", recent: "Taphoota dhiyoo", noRecent: "Taphoonni kee dhiyoo as mul'atu.",
    hint: "Afuufni hundi ballooniinii fi baay'ina guddisa. Afuufa jalqabaa booda osoo hin cabin yeroo kamiyyuu fudhachuu ni dandeessa.",
    note: "Afuufa hunda sarvariin carraa agarsiifameen murteessa. Ballooniin mul'isuuf qofa.", seed: "Hash sanaa (osoo hin taphatin murtaa'e)",
    won: "FUDHATAME", full: "BALLOONIIN guutame", capped: "KAFFALTIIN ol'aanaan ga'e", popped: "CABE!", pumpNo: "Afuufa", half: "½", dbl: "2x", max: "Max", verify: "Taphni kun sirrii ta'uu mirkaneessuuf 'Mirkaneessi' jedhu gadii fayyadami.",
  },
};
const codeOf = (lang: string): Code => {
  if (lang === "am") return "am";
  try { if (typeof document !== "undefined" && document.documentElement.lang?.toLowerCase().startsWith("om")) return "om"; } catch { /* ignore */ }
  return "en";
};

const fmtX = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)}k` : m >= 100 ? m.toFixed(0) : m.toFixed(2)) + "x";
const tierOf = (m: number) => (m >= 10 ? "gold" : m >= 2 ? "purple" : "blue");

interface Props {
  amount: number; busy: boolean; disabled: boolean; lang: "en" | "am"; lastOut?: unknown;
  round: BalloonRoundView | null;
  onStart: (risk: BalloonRisk) => Promise<any>;
  onPump: () => Promise<any>;
  onCashout: () => Promise<any>;
  balance?: string | number | null;
  onSelectStake?: (v: number) => void;
}
type Banner = { kind: "win" | "lose"; text: string; sub?: string } | null;
type Pill = { k: "win" | "pop"; m: number; at?: number };

function BalloonArt() {
  return (
    <svg viewBox="0 0 200 232" aria-hidden="true">
      <defs>
        <radialGradient id="bpg" cx="36%" cy="30%" r="75%">
          <stop offset="0" style={{ stopColor: "hsl(var(--h) 95% 78%)" }} />
          <stop offset="0.45" style={{ stopColor: "hsl(var(--h) 90% 56%)" }} />
          <stop offset="1" style={{ stopColor: "hsl(var(--h) 85% 34%)" }} />
        </radialGradient>
      </defs>
      <path d="M100 24c40 0 66 30 66 68 0 42-30 70-66 84-36-14-66-42-66-84 0-38 26-68 66-68z" fill="url(#bpg)" stroke="rgba(0,0,0,.28)" strokeWidth="2" />
      <ellipse cx="70" cy="62" rx="13" ry="22" fill="#fff" opacity="0.45" transform="rotate(-24 70 62)" />
      <path d="M100 176l-8 10h16z" style={{ fill: "hsl(var(--h) 85% 32%)" }} />
      <path d="M100 186c-9 14 9 24 0 40" fill="none" stroke="#dfe6ff" strokeWidth="2.2" strokeLinecap="round" opacity="0.85" />
    </svg>
  );
}

export default function BalloonGame({ amount, busy, disabled, lang, round, onStart, onPump, onCashout, balance, onSelectStake }: Props) {
  const code = codeOf(lang);
  const tx = TEXT[code] ?? TEXT.en;
  const { muted, toggle } = useSfx();
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const snd = (f: () => void) => { if (!mutedRef.current) f(); };

  const [risk, setRisk] = useState<BalloonRisk>("medium");
  const [shown, setShown] = useState({ pumps: 0, mult: 0, popped: false });
  const [pumpKey, setPumpKey] = useState(0);        // restarts the pump handle and the squash animation
  const [banner, setBanner] = useState<Banner>(null);
  const [acting, setActing] = useState(false);
  const [recent, setRecent] = useState<Pill[]>([]);
  const [ladders, setLadders] = useState<Record<string, BalloonLadderRow[]> | null>(null);
  const actingRef = useRef(false);
  const open = round && round.status === "open" ? round : null;
  const curRisk: BalloonRisk = open?.risk ?? risk;
  const lock = busy || acting;
  const maxP = open?.maxPumps ?? ladders?.[curRisk]?.length ?? DEFAULT_MAX[curRisk];

  // Published odds (one small request, once): they label the risk buttons.
  useEffect(() => {
    if (!API_CONFIGURED) return;
    let off = false;
    api("/games/balloon/config").then((c: any) => { if (!off && c?.ladders) setLadders(c.ladders); }).catch(() => {});
    return () => { off = true; };
  }, []);

  // A resumed or reloaded round: show where it stands.
  useEffect(() => {
    if (open && !actingRef.current) { setShown({ pumps: open.pumps, mult: open.multiplier, popped: false }); setBanner(null); setRisk(open.risk); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open?.roundId, open?.pumps]);

  const finish = async (r: any) => {
    if (r.end === "pop") {
      const at = Number(r.popAt ?? shown.pumps + 1);
      setShown((s) => ({ ...s, popped: true }));
      snd(fx.pop);
      buzz([40, 30, 90]);
      setBanner({ kind: "lose", text: `💥 ${tx.popped}`, sub: `${tx.pumpNo} ${at}` });
      setRecent((p) => [{ k: "pop" as const, m: 0, at }, ...p].slice(0, 14));
      return;
    }
    const pumps = Number(r.pumps ?? shown.pumps);
    setShown({ pumps, mult: Number(r.multiplier) || 0, popped: false });
    await sleep(r.end === "clear" || r.end === "cap" ? 350 : 0);
    snd(fx.cash);
    buzz([20, 30, 20]);
    const text = r.end === "clear" ? tx.full : r.end === "cap" ? tx.capped : tx.won;
    setBanner({ kind: "win", text: `+${money(Number(r.payout))}`, sub: `${text} · ${r.multiplier}x` });
    setRecent((p) => [{ k: "win" as const, m: Number(r.multiplier) || 0 }, ...p].slice(0, 14));
  };

  const act = async (fn: () => Promise<any>, kind: "start" | "pump" | "cash") => {
    if (lock || disabled) return;
    fx.unlock();
    actingRef.current = true;
    setActing(true);
    try {
      if (kind === "start") { setBanner(null); setShown({ pumps: 0, mult: 0, popped: false }); }
      if (kind === "pump") { snd(() => fx.pump((shown.pumps + 1) / maxP)); buzz(8); setPumpKey((k) => k + 1); }   // instant feedback, the server answer follows
      const r = await fn();
      if (!r?.roundId) return;
      if (kind === "start") { snd(fx.tick); return; }
      if (r.status === "open") {
        setShown({ pumps: Number(r.pumps), mult: Number(r.multiplier) || 0, popped: false });
        if (Number(r.pumps) / maxP > 0.5) snd(() => fx.creak(Number(r.pumps) / maxP));
      } else await finish(r);
    } finally {
      actingRef.current = false;
      setActing(false);
    }
  };

  const bal = balance === null || balance === undefined ? null : Number(balance);
  const cap = (v: number) => (bal !== null && Number.isFinite(bal) ? Math.min(v, floor2(bal)) : v);
  const stake = (v: number) => onSelectStake?.(Math.max(1, floor2(cap(v))));
  const stakeLocked = !!open || lock;
  const t = clamp(shown.pumps / maxP, 0, 1);
  const hue = Math.round(150 - 145 * t);                      // green -> gold -> red as the tension builds
  const cashVal = open ? floor2(open.bet * shown.mult) : 0;
  const calmMode = typeof window !== "undefined" && calm();
  const sceneVars = { "--h": hue, "--t": t.toFixed(3), "--s": (0.5 + 0.85 * t).toFixed(3) } as CSSProperties;

  return (
    <div className="bp">
      <div className="bp-head">
        <span className="bp-title">🎈 {tx.title}</span>
        <span className="bp-live" data-zero={shown.mult > 0 && !shown.popped ? "0" : "1"} aria-live="polite">{shown.mult > 0 && !shown.popped ? `${shown.mult.toFixed(2)}x` : "—"}</span>
        <SfxToggle muted={muted} onToggle={toggle} lang={lang} />
      </div>

      <div className="bp-hist" role="list" aria-label={tx.recent}>
        {recent.length === 0 && <span className="bp-hist-empty">{tx.noRecent}</span>}
        {recent.map((p, i) => (
          <span key={i} role="listitem" className={"bp-pill " + (p.k === "pop" ? "pop" : tierOf(p.m))}>{p.k === "pop" ? `💥 ${p.at ?? ""}` : fmtX(p.m)}</span>
        ))}
      </div>

      <div className="bp-risks" role="group" aria-label={tx.risk}>
        {RISKS.map((r) => {
          const rows = ladders?.[r];
          const top = rows && rows.length ? rows[rows.length - 1].multiplier : 0;
          return (
            <button key={r} type="button" className="bp-risk" aria-pressed={curRisk === r} disabled={stakeLocked} onClick={() => setRisk(r)}>
              {tx[r]}{top ? <small>{tx.upTo} {fmtX(top)}</small> : null}
            </button>
          );
        })}
      </div>

      <div className="bp-scene" style={sceneVars} data-calm={calmMode ? 1 : 0} data-pop={shown.popped ? 1 : 0} data-tense={open && t > 0.6 && !shown.popped ? 1 : 0}
        role="img" aria-label={`${tx.title}: ${shown.pumps}/${maxP}`}>
        <div className="bp-ground" />
        <div key={`b${pumpKey}`} className={"bp-balloon" + (pumpKey ? " sq" : "")}>
          <BalloonArt />
          <div className="bp-bm">{shown.mult > 0 ? `${shown.mult.toFixed(2)}x` : ""}</div>
        </div>
        {shown.popped && (
          <>
            <i className="bp-flash" />
            {SHARDS.map((s, i) => <i key={i} className="bp-shard" style={{ "--x": `${s.x}px`, "--y": `${s.y}px`, "--r": `${s.r}deg` } as CSSProperties} />)}
          </>
        )}
        <svg className="bp-pumpsvg" viewBox="0 0 104 74" aria-hidden="true">
          <rect x="14" y="62" width="76" height="9" rx="4" fill="#394a7c" />
          <rect x="38" y="28" width="28" height="36" rx="5" fill="#5d76c2" stroke="#27345e" strokeWidth="2" />
          <path d="M46 28l3-14h6l3 14z" fill="#ff9f1c" stroke="#8a4b00" strokeWidth="1.5" />
          <g key={`h${pumpKey}`} className={"bp-handle" + (pumpKey ? " go" : "")}>
            <path d="M66 42l22-8" stroke="#c9d3ff" strokeWidth="4" strokeLinecap="round" />
            <circle cx="90" cy="33" r="6" fill="#ffd24a" stroke="#8a6a00" strokeWidth="1.5" />
          </g>
        </svg>
        {banner && <div className={`bp-banner ${banner.kind}`} role="status">{banner.text}{banner.sub && <small>{banner.sub}</small>}</div>}
      </div>

      {open ? (
        <>
          <div className="bp-info">
            <span>{tx.pumpsLbl} <b>{open.pumps}/{open.maxPumps}</b></span>
            <span>{tx.bet} <b>{money(open.bet)}</b></span>
            {open.next && <span>{tx.next}: {tx.pops} <b>{open.next.popChance}%</b> · {tx.pays} <b>{open.next.multiplier}x</b></span>}
          </div>
          <div className="bp-actions">
            <button type="button" className="bp-btn bp-pump" disabled={lock || disabled || !open.next} onClick={() => act(onPump, "pump")}>{tx.pump}</button>
            <button type="button" className="bp-btn bp-cash" disabled={lock || disabled || !open.canCashout} onClick={() => act(onCashout, "cash")}>
              {tx.cash}<small>{open.canCashout ? money(cashVal) : tx.value}</small>
            </button>
          </div>
          <div className="bp-note">{tx.hint}</div>
          <div className="bp-note">{tx.seed}: {open.seedHash}</div>
        </>
      ) : (
        <div className="bp-stake">
          <div className="bp-chips">
            {[10, 50, 100, 500].map((v) => <button key={v} type="button" className="bp-chip" aria-pressed={amount === v} disabled={lock} onClick={() => stake(v)}>{v}</button>)}
          </div>
          <div className="bp-chips">
            <button type="button" className="bp-chip" disabled={lock} onClick={() => stake(amount / 2)}>{tx.half}</button>
            <button type="button" className="bp-chip" disabled={lock} onClick={() => stake(amount * 2)}>{tx.dbl}</button>
            <button type="button" className="bp-chip" disabled={lock || bal === null} onClick={() => stake(bal ?? amount)}>{tx.max}</button>
          </div>
          <input className="bp-input" type="number" inputMode="decimal" min={0} step="0.01" aria-label={tx.stake} value={Number.isFinite(amount) ? amount : ""} disabled={lock}
            onChange={(e) => onSelectStake?.(Number(e.target.value))} />
          <div className="bp-actions">
            <button type="button" className="bp-btn bp-play" disabled={lock || disabled || !(amount > 0)} onClick={() => act(() => onStart(risk), "start")}>
              🎈 {tx.play}<small>{money(amount)}</small>
            </button>
          </div>
          <div className="bp-note">{tx.hint}</div>
          <div className="bp-note">{tx.note}</div>
          {banner && <div className="bp-note">{tx.verify}</div>}
        </div>
      )}
    </div>
  );
}
