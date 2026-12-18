"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { RoadLadderRow, RoadRisk, RoadRoundView } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { buzz, calm, floor2, money } from "./zxkit";
import { api, API_CONFIGURED } from "../../lib/firebase";
import * as fx from "./roadCrossSfx";
import RoadCrossLogo from "./RoadCrossLogo";
import "./roadCross.css";

// Road Cross ("Chicken Cross"): a CSS lane strip, no images and no audio files. EVERY lane is decided by the server (fixed odds,
// rolled from the round's committed seed). The cars and the hop are only the picture of the answer the server already gave.

const LANES = 20;
const RISKS: RoadRisk[] = ["easy", "medium", "hard", "hardcore"];
const COLORS = ["#e5484d", "#3e8cff", "#f5a524", "#8e5cf0", "#19b7a6", "#f06fb0"];
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Code = "en" | "am" | "om";
const TEXT: Record<Code, Record<string, string>> = {
  en: {
    title: "Road Cross", play: "PLAY", go: "GO", cash: "CASH OUT", lane: "Lane", next: "Next lane", survive: "safe", pays: "pays", bet: "Bet",
    value: "Cash-out value", hint: "Press GO to cross the next lane. Cash out after any lane, or push on into faster traffic.",
    note: "The server decides every lane with the odds shown. The cars are for show only.", seed: "Seed hash (fixed before you play)",
    won: "CASHED OUT", cleared: "ALL LANES CLEARED", capped: "MAX WIN REACHED", hit: "HIT BY A CAR", again: "PLAY AGAIN", verify: "Use Verify below to check this round.",
    easy: "Easy", medium: "Medium", hard: "Hard", hardcore: "Hardcore", half: "½", dbl: "2x", max: "Max", risk: "Risk", start: "Start", upto: "up to", hitShort: "HIT",
  },
  am: {
    title: "መንገድ ማቋረጥ", play: "ጀምር", go: "ሂድ", cash: "ተቀበል", lane: "መስመር", next: "ቀጣይ መስመር", survive: "ደህና", pays: "ይከፍላል", bet: "ውርርድ",
    value: "የሚቀበሉት", hint: "ቀጣዩን መስመር ለማቋረጥ «ሂድ» ይጫኑ። ከማንኛውም መስመር በኋላ መቀበል ወይም ወደ ፈጣን ትራፊክ መግባት ይችላሉ።",
    note: "እያንዳንዱን መስመር ሰርቨሩ በሚታየው ዕድል ይወስናል። መኪኖቹ ለማሳያ ብቻ ናቸው።", seed: "የዘር ሃሽ (ከመጫወት በፊት የተወሰነ)",
    won: "ተቀብለዋል", cleared: "ሁሉም መስመሮች ተሻግረዋል", capped: "ከፍተኛ ሽልማት ደርሷል", hit: "መኪና ገጨዎት", again: "እንደገና ተጫወት", verify: "ይህን ዙር ለመፈተሽ ከታች «ማረጋገጥ»ን ይጠቀሙ።",
    easy: "ቀላል", medium: "መካከለኛ", hard: "ከባድ", hardcore: "እጅግ ከባድ", half: "½", dbl: "2x", max: "ከፍተኛ", risk: "አደጋ", start: "ጀምር", upto: "እስከ", hitShort: "ተመታ",
  },
  om: {
    title: "Karaa Qaxxaamuru", play: "JALQABI", go: "GAA", cash: "FUDHADHU", lane: "Karaa", next: "Karaa itti aanu", survive: "nageenya", pays: "kaffala", bet: "Kaffaltii",
    value: "Maallaqa fudhatamu", hint: "Karaa itti aanu darbuuf GAA tuqi. Karaa kamiiyyuu booda fudhachuu ni dandeessa, yookaan tiraafikii ariifataa seeni.",
    note: "Karaa hunda sarvariin carraa agarsiifameen murteessa. Konkolaattonni mul'isuuf qofa.", seed: "Hash sanaa (osoo hin taphatin murtaa'e)",
    won: "FUDHATAME", cleared: "KARAALEE HUNDA DARBE", capped: "KAFFALTIIN ol'aanaan ga'e", hit: "KONKOLAATTAAN DEEBISE", again: "DHUFI TAPHADHU", verify: "Taphni kun sirrii ta'uu mirkaneessuuf 'Mirkaneessi' gad jiru fayyadami.",
    easy: "Salphaa", medium: "Giddu galeessa", hard: "Cimaa", hardcore: "Baay'ee cimaa", half: "½", dbl: "2x", max: "Max", risk: "Balaa", start: "Jalqabi", upto: "hanga", hitShort: "DEEBISE",
  },
};
const codeOf = (lang: string): Code => {
  if (lang === "am") return "am";
  try { if (typeof document !== "undefined" && document.documentElement.lang?.toLowerCase().startsWith("om")) return "om"; } catch { /* ignore */ }
  return "en";
};

const fmtCoin = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)}k` : m >= 100 ? `${m.toFixed(0)}x` : `${m.toFixed(2)}x`);
const CONF = Array.from({ length: 16 }, (_, k) => ({ x: (k * 37) % 100, c: COLORS[k % COLORS.length], d: (k % 5) * 0.12 }));

interface Props {
  amount: number; busy: boolean; disabled: boolean; lang: "en" | "am"; lastOut?: unknown;
  round: RoadRoundView | null;
  onStart: (risk: RoadRisk) => Promise<any>;
  onAdvance: () => Promise<any>;
  onCashout: () => Promise<any>;
  balance?: string | number | null;
  onSelectStake?: (v: number) => void;
}
type Banner = { kind: "win" | "lose"; text: string; sub?: string } | null;

function Chicken() {
  return (
    <svg viewBox="0 0 48 56" width="100%" height="100%" aria-hidden="true">
      <path d="M17 44v8M29 44v8M13 52h8M25 52h8" stroke="#ff9f1c" strokeWidth="3" strokeLinecap="round" fill="none" />
      <ellipse cx="22" cy="31" rx="15" ry="15" fill="#fff" />
      <path d="M8 30c4-3 9-2 11 4-5 5-11 3-11-4z" fill="#e7ecf7" />
      <circle cx="33" cy="16" r="10" fill="#fff" />
      <path d="M28 8c0-5 3-6 4-3 1-4 5-3 4 2" fill="#ff4d5a" />
      <path d="M42 15l6 3-6 3z" fill="#ff9f1c" />
      <circle cx="35" cy="14" r="1.8" fill="#111" />
      <path d="M33 23c1 4 4 4 5 0" fill="#ff4d5a" />
    </svg>
  );
}

export default function RoadCrossGame({ amount, busy, disabled, lang, round, onStart, onAdvance, onCashout, balance, onSelectStake }: Props) {
  const code = codeOf(lang);
  const tx = TEXT[code] ?? TEXT.en;
  const { muted, toggle } = useSfx();
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const snd = (f: () => void) => { if (!mutedRef.current) f(); };

  const [risk, setRisk] = useState<RoadRisk>("medium");
  const [shown, setShown] = useState({ lane: 0, hit: false });
  const [hopKey, setHopKey] = useState(0);
  const [banner, setBanner] = useState<Banner>(null);
  const [acting, setActing] = useState(false);
  const [over, setOver] = useState(false);
  const [hist, setHist] = useState<{ w: boolean; t: string }[]>([]);
  const [ladders, setLadders] = useState<Record<string, RoadLadderRow[]> | null>(null);
  const actingRef = useRef(false);
  const open = round && round.status === "open" ? round : null;
  const curRisk: RoadRisk = open?.risk ?? risk;
  const lock = busy || acting;

  // Published odds (one small request, once): they label the lane tiles.
  useEffect(() => {
    if (!API_CONFIGURED) return;
    let off = false;
    api("/games/roadcross/config").then((c: any) => { if (!off && c?.ladders) setLadders(c.ladders); }).catch(() => {});
    return () => { off = true; };
  }, []);

  // A resumed or reloaded round: show where it stands.
  useEffect(() => {
    if (open && !actingRef.current) { setShown({ lane: open.lane, hit: false }); setBanner(null); setOver(false); setRisk(open.risk); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open?.roundId, open?.lane]);

  // Traffic hum only while a round is open and sound is on.
  useEffect(() => {
    if (open && !muted) fx.trafficStart(); else fx.trafficStop();
    return () => fx.trafficStop();
  }, [!!open, muted]); // eslint-disable-line react-hooks/exhaustive-deps

  const hopTo = (n: number) => {
    setShown({ lane: n, hit: false });
    setHopKey((k) => k + 1);
    snd(() => fx.hop(n));
    snd(fx.whoosh);
    buzz(8);
  };

  const finish = async (r: any, wasHit: boolean) => {
    setOver(true);
    if (wasHit) {
      const steps: { lane: number }[] = Array.isArray(r.steps) ? r.steps : [];
      const hitLane = steps.length ? steps[steps.length - 1].lane : shown.lane + 1;
      hopTo(hitLane);
      await sleep(400);
      setShown({ lane: hitLane, hit: true });
      snd(fx.hit);
      buzz([30, 40, 60]);
      setBanner({ kind: "lose", text: tx.hit, sub: `${tx.lane} ${hitLane}` });
      setHist((h) => [{ w: false, t: tx.hitShort }, ...h].slice(0, 12));
      return;
    }
    const cleared = Number(r.cleared ?? shown.lane);
    if (r.end === "clear" || r.end === "cap") { hopTo(cleared); await sleep(350); }
    snd(fx.win);
    buzz([20, 30, 20]);
    const text = r.end === "clear" ? tx.cleared : r.end === "cap" ? tx.capped : tx.won;
    setBanner({ kind: "win", text: `+${money(Number(r.payout))}`, sub: `${text} · ${r.multiplier}x` });
    setHist((h) => [{ w: true, t: `${r.multiplier}x` }, ...h].slice(0, 12));
  };

  const act = async (fn: () => Promise<any>, kind: "start" | "go" | "cash") => {
    if (lock || disabled) return;
    fx.unlockAudio();
    actingRef.current = true;
    setActing(true);
    try {
      if (kind === "start") { setBanner(null); setOver(false); setShown({ lane: 0, hit: false }); }
      const r = await fn();
      if (!r?.roundId) return;
      if (kind === "start") { snd(fx.tick); return; }
      if (r.status === "open") hopTo(r.lane);
      else await finish(r, r.end === "loss");
    } finally {
      actingRef.current = false;
      setActing(false);
    }
  };

  const bal = balance === null || balance === undefined ? null : Number(balance);
  const cap = (v: number) => (bal !== null && Number.isFinite(bal) ? Math.min(v, floor2(bal)) : v);
  const stake = (v: number) => onSelectStake?.(Math.max(1, floor2(cap(v))));
  const stakeLocked = !!open || lock;
  const ladder = ladders?.[curRisk] ?? null;
  const mult = open?.multiplier ?? 0;
  const cashVal = open ? floor2(open.bet * mult) : 0;
  const stepBy = (d: number) => stake(amount + d * (amount >= 100 ? 50 : 10));
  const row1 = ladder?.[0] ?? null;
  const calmMode = typeof window !== "undefined" && calm();

  const cells = [<div key="pad" className="rc-pad" />];
  for (let i = 0; i <= LANES + 1; i++) {
    if (i === 0) { cells.push(<div key={i} className="rc-cell walk"><b>{tx.start}</b></div>); continue; }
    if (i === LANES + 1) { cells.push(<div key={i} className="rc-cell goal" />); continue; }
    const near = Math.abs(i - shown.lane) <= 4;
    const speed = Math.max(1.1, 3.6 - i * 0.12);
    const isHit = shown.hit && i === shown.lane;
    const cls = ["rc-cell", "lane", i <= shown.lane && !isHit ? "done" : "", i === shown.lane + 1 ? "cur" : "", i % 2 ? "up" : "", isHit ? "slam" : ""].join(" ");
    const row = ladder?.[i - 1];
    cells.push(
      <div key={i} className={cls}>
        {row && <span className="rc-coin">{fmtCoin(row.multiplier)}</span>}
        {near && !isHit && [0, 1].map((k) => (
          <i key={k} className="rc-car" style={{ "--c": COLORS[(i + k * 3) % COLORS.length], "--t": `${(speed + k * 0.7).toFixed(2)}s`, "--d": `-${((i * 0.37 + k * 1.3) % speed).toFixed(2)}s` } as CSSProperties} />
        ))}
        {isHit && <i className="rc-car s" style={{ "--c": COLORS[i % COLORS.length] } as CSSProperties} />}
        {isHit && <span className="rc-boom" aria-hidden="true">💥</span>}
      </div>,
    );
  }

  return (
    <div className="rc">
      <div className="rc-head">
        <span className="rc-title"><RoadCrossLogo variant="mark" size={26} /> {tx.title}</span>
        <span className="rc-live" data-zero={open && mult > 0 ? "0" : "1"} aria-live="polite">{open && mult > 0 ? `${mult.toFixed(2)}x` : "—"}</span>
        <SfxToggle muted={muted} onToggle={toggle} lang={lang} />
      </div>

      <div className="rc-risks" role="group" aria-label={tx.risk}>
        {RISKS.map((r) => {
          const top = ladders?.[r]?.[LANES - 1];
          return (
            <button key={r} type="button" className="rc-risk" data-r={r} aria-pressed={curRisk === r} disabled={stakeLocked} onClick={() => setRisk(r)}>
              {tx[r]}<small>{top ? `${tx.upto} ${fmtCoin(top.multiplier)}` : "\u00a0"}</small>
            </button>
          );
        })}
      </div>

      <div className="rc-scene" data-calm={calmMode ? 1 : 0} data-hit={shown.hit ? 1 : 0}>
        <div className="rc-track" style={{ "--lane": shown.lane } as CSSProperties}>{cells}</div>
        <div className="rc-chickwrap">
          <div key={hopKey} className={"rc-chick" + (shown.hit ? " is-hit" : hopKey ? " hop" : "")}><Chicken /></div>
        </div>
        {banner?.kind === "win" && (
          <div className="rc-conf" aria-hidden="true">
            {CONF.map((c, k) => <i key={k} style={{ "--x": c.x, "--c": c.c, "--d": `${c.d}s` } as CSSProperties} />)}
          </div>
        )}
        {banner && <div className={`rc-banner ${banner.kind}`} role="status">{banner.text}{banner.sub && <small>{banner.sub}</small>}</div>}
      </div>

      <div className="rc-prog" style={{ "--p": (shown.lane / LANES) * 100 } as CSSProperties}><i /></div>

      {hist.length > 0 && (
        <div className="rc-hist" aria-hidden="true">
          {hist.map((h, k) => <span key={k} className={"rc-h " + (h.w ? "w" : "l")}>{h.t}</span>)}
        </div>
      )}

      {open ? (
        <>
          <div className="rc-info">{tx.lane} <b>{open.lane}/{open.lanes}</b> · {tx.bet} <b>{money(open.bet)}</b></div>
          <div className="rc-stats">
            <div className="rc-stat win"><span>{tx.value}</span><b>{open.canCashout ? money(cashVal) : "—"}</b></div>
            <div className="rc-stat">
              <span>{tx.next}</span>
              <b>{open.next ? `${open.next.multiplier}x` : "—"}</b>
              {open.next && <small>{open.next.surviveChance}% {tx.survive}</small>}
            </div>
          </div>
          <div className="rc-actions">
            <button type="button" className="rc-btn rc-go" disabled={lock || disabled || !open.next} onClick={() => act(onAdvance, "go")}>{tx.go}</button>
            <button type="button" className="rc-btn rc-cash" disabled={lock || disabled || !open.canCashout} onClick={() => act(onCashout, "cash")}>
              {tx.cash}<small>{open.canCashout ? money(cashVal) : tx.value}</small>
            </button>
          </div>
          <div className="rc-note">{tx.hint}</div>
          <div className="rc-note">{tx.seed}: {open.seedHash}</div>
        </>
      ) : (
        <div className="rc-stake">
          {row1 && <div className="rc-info">{tx.lane} 1: <b>{row1.surviveChance}%</b> {tx.survive} · {tx.pays} <b>{row1.multiplier}x</b></div>}
          <div className="rc-stepper">
            <button type="button" className="rc-step" aria-label="−" disabled={lock} onClick={() => stepBy(-1)}>−</button>
            <input className="rc-input" type="number" inputMode="decimal" min={0} step="0.01" aria-label={tx.bet} value={Number.isFinite(amount) ? amount : ""} disabled={lock} onChange={(e) => onSelectStake?.(Number(e.target.value))} />
            <button type="button" className="rc-step" aria-label="+" disabled={lock} onClick={() => stepBy(1)}>+</button>
          </div>
          <div className="rc-chips">
            <button type="button" className="rc-chip q" disabled={lock} onClick={() => stake(amount / 2)}>{tx.half}</button>
            <button type="button" className="rc-chip q" disabled={lock} onClick={() => stake(amount * 2)}>{tx.dbl}</button>
            <button type="button" className="rc-chip q" disabled={lock || bal === null} onClick={() => stake(bal ?? amount)}>{tx.max}</button>
            {[10, 50, 100, 500].map((v) => <button key={v} type="button" className="rc-chip" aria-pressed={amount === v} disabled={lock} onClick={() => stake(v)}>{v}</button>)}
          </div>
          <div className="rc-actions">
            <button type="button" className="rc-btn rc-play" disabled={lock || disabled || !(amount > 0)} onClick={() => act(() => onStart(risk), "start")}>
              {over ? tx.again : tx.play} · {money(amount)}
            </button>
          </div>
          <div className="rc-note">{over ? tx.verify : tx.hint}</div>
          <div className="rc-note">{tx.note}</div>
        </div>
      )}
    </div>
  );
}
