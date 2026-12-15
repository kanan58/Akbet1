"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/firebase";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { buzz, calm, money } from "./zxkit";
import "./batch1.css";
import "./zx.css";
import "./keno-scratch.css";

// Scratch Match: a winning-number strip on top and a 3 x 3 player grid below, both covered by foil.
// Everything shown comes from the server's settled round (POST /games/scratch): the grid, the winning symbol, the multiplier,
// the payout and the balance. The page never draws a number or a prize itself; it only uncovers what the server already decided,
// so the round still verifies with GET /games/verify/:roundId. Symbol "s1".."s6" is shown as the number 1..6.
// Built for 2G / EDGE: no images, no icon fonts, no animation loops, and the whole card works with a single tap or a finger drag.

const TEXT = {
  en: {
    title: "Scratch Match", winning: "Winning Numbers", player: "Player Grid",
    totalBet: "Total Bet", balance: "Balance", win: "Win",
    scratchAll: "Scratch All", newCard: "New Card", buy: "Buy card",
    stripHint: "Scratch here to reveal the winning number", noWin: "No winning number",
    hint: "Find 3 squares with the winning number to win its prize.", drag: "Tap or drag over the squares to scratch them.",
    youWin: "You win", lose: "No match this time", wait: "Printing card", legend: "Match 3 to win", card: "Scratch card",
  },
  am: {
    title: "ፋቅ እና አመሳስል", winning: "አሸናፊ ቁጥሮች", player: "የእርስዎ ካርድ",
    totalBet: "ጠቅላላ ውርርድ", balance: "ቀሪ ሂሳብ", win: "ሽልማት",
    scratchAll: "ሁሉንም ፋቅ", newCard: "አዲስ ካርድ", buy: "ካርድ ግዛ",
    stripHint: "አሸናፊውን ቁጥር ለማየት እዚህ ይፋቁ", noWin: "አሸናፊ ቁጥር የለም",
    hint: "የአሸናፊውን ቁጥር 3 ካሬዎች ያግኙና ሽልማቱን ያሸንፉ።", drag: "ለመፋቅ ካሬዎቹን ይንኩ ወይም ጣትዎን ይጎትቱ።",
    youWin: "አሸንፈዋል", lose: "በዚህ ጊዜ አልተመሳሰለም", wait: "ካርድ በማተም ላይ", legend: "3 ተመሳሳይ ያገናኙ", card: "የማጥፊያ ካርድ",
  },
};

// Used only until GET /games/scratch/odds answers (the same list the server pays from).
const FALLBACK_PRIZES = [2, 5, 10, 50, 200, 1000];
const CELLS = 9;

const num = (sym: unknown): number => Math.max(1, Math.min(6, Number(String(sym).slice(1)) || 1)); // "s1".."s6" -> 1..6

export default function ScratchGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const { muted, toggle, play } = useSfx();
  const [prizes, setPrizes] = useState<{ symbol: string; multiplier: number; chance: number }[] | null>(null);
  const [winChance, setWinChance] = useState<number | null>(null);
  const [card, setCard] = useState<any>(null);                       // the settled round we are scratching
  const [open, setOpen] = useState<boolean[]>(() => new Array(CELLS).fill(false));
  const [strip, setStrip] = useState(false);                         // winning-number strip uncovered
  const [bal, setBal] = useState<number | null>(null);               // balance shown in the counter
  const openRef = useRef<boolean[]>(new Array(CELLS).fill(false));   // synchronous copy: a tap and a drag never count twice
  const stripRef = useRef(false);
  const pressing = useRef(false);
  const done = useRef(false);

  useEffect(() => {
    let live = true;
    api("/games/scratch/odds").then((o: any) => { if (live) { setPrizes(o.prizes); setWinChance(typeof o.winChance === "number" ? o.winChance : null); } }).catch(() => {});
    return () => { live = false; };
  }, []);

  const wasBusy = useRef(false);
  useEffect(() => { if (busy && !wasBusy.current) play("tap"); wasBusy.current = busy; }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps

  const setAll = (v: boolean) => {
    openRef.current = new Array(CELLS).fill(v);
    stripRef.current = v;
    setOpen(openRef.current.slice());
    setStrip(v);
  };

  // A new settled card arrives: start with everything covered (already uncovered for reduced motion / data saver).
  useEffect(() => {
    if (lastOut?.game !== "scratch" || busy || !Array.isArray(lastOut.grid)) return;
    done.current = false;
    setCard(lastOut);
    setAll(calm());
    // The server sends the balance AFTER the card. Until the card is uncovered the counter shows the balance before it.
    const after = Number(lastOut.balance), bet = Number(lastOut.bet), pay = Number(lastOut.payout);
    if (Number.isFinite(after) && Number.isFinite(bet) && Number.isFinite(pay)) setBal(calm() ? after : Math.round((after + bet - pay) * 100) / 100);
  }, [lastOut]); // eslint-disable-line react-hooks/exhaustive-deps

  const allOpen = !!card && strip && open.every(Boolean);
  useEffect(() => {
    if (!card || !allOpen || done.current) return;
    done.current = true;
    const after = Number(card.balance);
    if (Number.isFinite(after)) setBal(after);
    play(card.status === "won" ? "win" : card.status === "push" ? "push" : "lose");
    if (card.status === "won") buzz([20, 30, 20]);
  }, [allOpen, card]); // eslint-disable-line react-hooks/exhaustive-deps

  const scratchCell = (i: number) => {
    if (!card || i < 0 || i >= CELLS || openRef.current[i]) return;
    openRef.current[i] = true;
    play("tick", openRef.current.filter(Boolean).length);
    setOpen(openRef.current.slice());
  };
  const scratchStrip = () => {
    if (!card || stripRef.current) return;
    stripRef.current = true;
    play("tick", 0);
    setStrip(true);
  };
  const scratchAll = () => { if (card && !allOpen) { play("tap"); setAll(true); } };

  // Finger / mouse drag: whatever square or the strip is under the pointer gets scratched.
  const hit = (x: number, y: number) => {
    const el = typeof document !== "undefined" ? (document.elementFromPoint(x, y) as HTMLElement | null) : null;
    const k = el?.closest?.("[data-k]")?.getAttribute("data-k");
    if (k === "w") scratchStrip();
    else if (k) scratchCell(Number(k));
  };
  const onDown = (e: React.PointerEvent) => { if (!card || allOpen) return; pressing.current = true; hit(e.clientX, e.clientY); };
  const onMove = (e: React.PointerEvent) => { if (pressing.current) hit(e.clientX, e.clientY); };
  const onUp = () => { pressing.current = false; };

  const mult = (sym: string): number => {
    const p = prizes?.find((x) => x.symbol === sym);
    return p ? p.multiplier : FALLBACK_PRIZES[num(sym) - 1]!;
  };
  const stake = card ? Number(card.bet) || amount : amount;
  const winSym: string | null = card && card.win === true && typeof card.symbol === "string" ? card.symbol : null;
  const grid: (string | null)[] = card ? card.grid : new Array(CELLS).fill(null);
  const live = !!card && !allOpen;
  const winAmount = allOpen ? Number(card.payout ?? 0) : 0;

  return (
    <div className="zx sm">
      <style>{CSS}</style>
      <div className="zx-head"><span className="zx-tag">{s.title}</span><SfxToggle muted={muted} onToggle={toggle} lang={lang} /></div>
      <div className="zx-panel">
        {allOpen && card && (
          <div className={"zx-banner " + (card.status === "won" ? "win" : card.status === "push" ? "push" : "lose")} role="status">
            <span>{card.status === "won" ? s.youWin : s.lose}{card.multiplier > 0 && <small>{card.multiplier}x</small>}</span>
            <span className="amt">{money(Number(card.payout ?? 0))}</span>
          </div>
        )}

        <div className={"sm-board" + (live ? " live" : "")} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={onUp}>
          <div className="sm-sec">{s.winning}</div>
          <button type="button" data-k="w" className={"sm-strip" + (strip ? " open" : "")} disabled={!card || strip} onClick={scratchStrip} aria-label={s.winning}>
            {strip && card ? (
              winSym ? (
                <span className={"sm-win s" + (num(winSym) - 1)}><b className="sm-ball">{num(winSym)}</b><span className="sm-pz">{money(stake * mult(winSym))}</span></span>
              ) : (
                <span className="sm-none">{s.noWin}</span>
              )
            ) : (
              <span className="sm-foil" aria-hidden="true">{busy ? "…" : card ? s.stripHint : "?"}</span>
            )}
          </button>

          <div className="sm-sec">{s.player}</div>
          <div className="sm-grid" role="group" aria-label={s.card}>
            {grid.map((sym, i) => {
              const isOpen = !!card && open[i];
              const hitCell = isOpen && winSym !== null && sym === winSym && strip;
              return (
                <button key={i} type="button" data-k={i} className={"sm-cell" + (isOpen ? " open" : "") + (hitCell ? " hit" : allOpen && winSym !== null ? " dim" : "")}
                  disabled={!card || isOpen} aria-label={isOpen && sym !== null ? `${num(sym)} · ${money(stake * mult(sym))}` : String(i + 1)} onClick={() => scratchCell(i)}>
                  {isOpen && sym !== null && (
                    <span className={"sm-face s" + (num(sym) - 1)}><b className="sm-num">{num(sym)}</b><span className="sm-pz">{money(stake * mult(sym))}</span></span>
                  )}
                  {!isOpen && <span className="sm-foil" aria-hidden="true">{busy ? "…" : "?"}</span>}
                </button>
              );
            })}
          </div>
        </div>
        <p className="zx-note" style={{ textAlign: "center" }}>{busy ? s.wait : live ? s.drag : s.hint}</p>

        <div className="sm-stats">
          <div><span className="zx-k">{s.totalBet}</span><b className="tabular">{money(stake)}</b></div>
          <div><span className="zx-k">{s.balance}</span><b className="tabular">{bal === null ? "—" : money(bal)}</b></div>
          <div><span className="zx-k">{s.win}</span><b className={"tabular" + (winAmount > 0 ? " on" : "")}>{money(winAmount)}</b></div>
        </div>

        {prizes && (
          <>
            <div className="zx-k" style={{ marginBottom: 4 }}>{s.legend}{winChance !== null ? ` · ${winChance.toFixed(1)}%` : ""}</div>
            <div className="sm-legend">
              {prizes.map((p) => (
                <div key={p.symbol} className={"sm-lg s" + (num(p.symbol) - 1) + (allOpen && winSym === p.symbol ? " on" : "")}>
                  <b>{num(p.symbol)}</b><span>{p.multiplier}x</span>
                </div>
              ))}
            </div>
          </>
        )}

        {live && <button type="button" className="zx-ghost" style={{ marginBottom: 8 }} onClick={scratchAll}>{s.scratchAll}</button>}
        <button type="button" className="zx-cta start" disabled={disabled || busy || live || !(amount > 0)}
          onClick={() => { setCard(null); setAll(false); runBet("/games/scratch", { amount }); }}>
          🎟️ {card ? s.newCard : s.buy}
        </button>
      </div>
    </div>
  );
}

// Plain CSS only. Foil is a flat colour (no sheen loop) so a slow phone has nothing to animate.
const CSS = `
.sm-sec{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#b9b2e6;margin:2px 0 4px}
.sm-board{padding:10px;border-radius:16px;margin-bottom:8px;background:linear-gradient(160deg,#2a1f5c,#14224a);border:1px solid #4b3e93;box-shadow:inset 0 2px 12px rgba(0,0,0,.5);touch-action:manipulation;user-select:none;-webkit-user-select:none}
.sm-board.live{touch-action:none}
.sm-strip,.sm-cell{position:relative;display:flex;align-items:center;justify-content:center;padding:0;border:0;overflow:hidden;cursor:pointer;-webkit-tap-highlight-color:transparent;background:radial-gradient(circle at 50% 40%,#1d2a55,#0e1634);box-shadow:inset 0 0 0 1px rgba(255,255,255,.08);color:#fff}
.sm-strip:disabled,.sm-cell:disabled{cursor:default}
.sm-strip:focus-visible,.sm-cell:focus-visible{outline:2px solid var(--zx-gold,#f5b718);outline-offset:2px}
.sm-strip{width:100%;min-height:64px;border-radius:12px;margin-bottom:8px}
.sm-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.sm-cell{aspect-ratio:1/1;min-height:76px;border-radius:12px}
.sm-foil{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:4px;text-align:center;border-radius:12px;background:linear-gradient(135deg,#cfd6e6,#8f9ab3 45%,#c3cbe0);color:rgba(40,50,80,.7);font-size:20px;font-weight:900;line-height:1.1}
.sm-strip .sm-foil{font-size:12px;font-weight:800}
.sm-face,.sm-win{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;line-height:1.05}
.sm-win{flex-direction:row;gap:10px}
.sm-num{font-size:28px;font-variant-numeric:tabular-nums}
.sm-ball{display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:50%;font-size:22px;border:2px solid currentColor;background:rgba(255,255,255,.08)}
.sm-pz{font-size:11px;font-weight:700;opacity:.9;font-variant-numeric:tabular-nums}
.sm-none{font-size:13px;font-weight:700;color:var(--zx-muted,#94a3b8)}
.sm-cell.hit{box-shadow:0 0 0 2px var(--zx-gold,#f5b718),0 0 14px rgba(245,183,24,.55);background:radial-gradient(circle at 50% 40%,#4a3a10,#1c1606)}
.sm-cell.dim{opacity:.55}
.sm-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:6px 0 10px}
.sm-stats>div{padding:6px 4px;border-radius:10px;text-align:center;background:var(--zx-panel2,#182340);border:1px solid var(--zx-line,#243356);min-width:0}
.sm-stats .zx-k{display:block;font-size:10px}
.sm-stats b{display:block;font-size:14px;overflow:hidden;text-overflow:ellipsis}
.sm-stats b.on{color:var(--zx-em,#2ee59d)}
.sm-legend{display:grid;grid-template-columns:repeat(6,1fr);gap:5px;margin-bottom:10px}
.sm-lg{padding:5px 2px;border-radius:10px;text-align:center;background:var(--zx-panel2,#182340);border:1px solid var(--zx-line,#243356);min-width:0;font-variant-numeric:tabular-nums}
.sm-lg b{display:block;font-size:15px}
.sm-lg span{display:block;font-size:11px;opacity:.85}
.sm-lg.on{border-color:var(--zx-gold,#f5b718);background:rgba(245,183,24,.14)}
`;
