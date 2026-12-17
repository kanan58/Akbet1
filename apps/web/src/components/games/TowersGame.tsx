"use client";
import { useEffect, useRef, useState } from "react";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { buzz, calm, money } from "./zxkit";
import "./towers.css";

// Towers: climb 8 rows. The SERVER picks the row, rolls the traps from the committed seed and answers every tap; this
// component only draws what the server says (pure CSS, no images, no audio files).

type Level = "easy" | "medium" | "hard" | "expert";
const LEVELS: Level[] = ["easy", "medium", "hard", "expert"];
const SHAPE: Record<Level, { width: number; traps: number }> = { easy: { width: 4, traps: 1 }, medium: { width: 3, traps: 1 }, hard: { width: 2, traps: 1 }, expert: { width: 3, traps: 2 } };
const ROWS = 8;

const T = {
  en: {
    level: { easy: "Easy", medium: "Medium", hard: "Hard", expert: "Expert" } as Record<Level, string>,
    start: "Start climb", cash: "Cash out", next: "Next row", mult: "Multiplier", row: "Row", tower: "Tower",
    hint: "Pick a safe tile on the glowing row. Cash out any time after row 1.", pickTile: "Tile",
    boom: "TRAP! Round lost", won: "CASHED OUT", top: "TOP OF THE TOWER!", cap: "MAX WIN REACHED", exp: "ROUND ENDED",
    recent: "Recent", note: "The server decides every tile from a seed committed before you play. Use Verify after the round.",
    risk: "Risk", traps: "traps", of: "tiles", play: "Play again", payout: "Payout", loading: "…",
  },
  am: {
    level: { easy: "ቀላል", medium: "መካከለኛ", hard: "ከባድ", expert: "ባለሙያ" } as Record<Level, string>,
    start: "መውጣት ጀምር", cash: "ገንዘብ አውጣ", next: "ቀጣይ ረድፍ", mult: "ብዜት", row: "ረድፍ", tower: "ማማ",
    hint: "በሚያበራው ረድፍ ላይ ደህንነቱ የተጠበቀ ሰድር ምረጥ። ከ1ኛ ረድፍ በኋላ በማንኛውም ጊዜ ማውጣት ትችላለህ።", pickTile: "ሰድር",
    boom: "ወጥመድ! ተሸንፈሃል", won: "ገንዘብ ወጥቷል", top: "የማማው ጫፍ!", cap: "ከፍተኛ ክፍያ ደርሷል", exp: "ዙሩ ተጠናቋል",
    recent: "የቅርብ ጊዜ", note: "እያንዳንዱን ሰድር አገልጋዩ ከቅድሚያ ከተወሰነ ዘር ይወስናል። ከዙሩ በኋላ ማረጋገጫ ተጠቀም።",
    risk: "አደጋ", traps: "ወጥመዶች", of: "ሰድሮች", play: "እንደገና ተጫወት", payout: "ክፍያ", loading: "…",
  },
};

type Hist = { win: boolean; text: string };

export default function TowersGame({ amount, busy, disabled, lang, lastOut, round, onStart, onPick, onCashout }: Omit<GameProps, "runBet"> & {
  round: any;
  onStart: (level: Level) => Promise<any> | void;
  onPick: (tile: number) => Promise<any> | void;
  onCashout: () => Promise<any> | void;
}) {
  const t = T[lang] ?? T.en;
  const sfx = useSfx();
  const [level, setLevel] = useState<Level>("easy");
  const [hist, setHist] = useState<Hist[]>([]);
  const [shake, setShake] = useState(false);
  const seen = useRef("");
  const open = !!round && round.status === "open";
  const res = !open && lastOut && lastOut.game === "towers" ? lastOut : null;

  // Record each finished round once (history pill + sound).
  useEffect(() => {
    if (!res || !res.roundId || seen.current === res.roundId) return;
    seen.current = res.roundId;
    const lost = res.end === "loss";
    setHist((h) => [{ win: !lost, text: lost ? "0x" : `${res.multiplier}x` }, ...h].slice(0, 8));
    if (lost) { sfx.play("boom", 0); setShake(!calm()); buzz([80, 40, 120]); setTimeout(() => setShake(false), 450); } else sfx.play(res.end === "clear" ? "fanfare" : "win", 0);
  }, [res?.roundId]); // eslint-disable-line react-hooks/exhaustive-deps

  const shape = open ? { width: round.width as number, traps: round.traps as number } : SHAPE[level];
  const stage: number = open ? round.stage : res ? res.cleared ?? 0 : 0;
  const cleared: Record<number, { tile: number; traps: number[] }> = {};
  if (open) for (const c of round.cleared ?? []) cleared[c.row] = c;
  const picks: any[] = !open && res && Array.isArray(res.picks) ? res.picks : [];
  const layout: number[][] | null = !open && res && Array.isArray(res.layout) ? res.layout : null;
  const lostPick = picks.find((p) => p && p.safe === false);
  const width = !open && res ? SHAPE[(res.level as Level) ?? level]?.width ?? shape.width : shape.width;
  const mult = open ? round.multiplier : res ? res.multiplier : 0;
  const cashValue = open ? money((Number(round.bet) || 0) * (Number(round.multiplier) || 0)) : "0.00";
  const canCash = open && round.canCashout && !busy && !disabled;

  const tap = async (tile: number) => {
    if (!open || busy || disabled) return;
    sfx.play("tap", tile);
    const r = await onPick(tile);
    if (r && r.status === "open") sfx.play("gem", r.stage ?? 1);
  };
  const cash = async () => { if (!canCash) return; await onCashout(); };
  const start = async () => { if (busy || disabled || open) return; sfx.play("tick", 0); await onStart(level); };

  const rowsView = [];
  for (let row = ROWS - 1; row >= 0; row--) {
    const active = open && row === stage;
    const done = row < stage;
    const tiles = [];
    for (let i = 0; i < width; i++) {
      let cls = "tw-tile";
      let glyph = "";
      const trapsHere: number[] | null = open ? cleared[row]?.traps ?? null : layout ? layout[row] ?? null : null;
      const pickedHere = open ? cleared[row]?.tile : (picks.find((p) => p.row === row)?.tile as number | undefined);
      if (pickedHere === i) {
        const hit = !open && lostPick && lostPick.row === row && lostPick.tile === i;
        cls += hit ? " tw-hit" : " tw-safe";
        glyph = hit ? "💥" : "💎";
      } else if (trapsHere && (done || !open)) {
        cls += trapsHere.includes(i) ? " tw-trap" : " tw-dim";
        glyph = trapsHere.includes(i) ? "☠" : "";
      } else if (active) {
        cls += " tw-live";
        glyph = "?";
      }
      tiles.push(
        <button key={i} type="button" className={cls} disabled={!active || busy || disabled}
          aria-label={`${t.row} ${row + 1}, ${t.pickTile} ${i + 1}`} onClick={() => tap(i)}>
          <span aria-hidden>{glyph}</span>
        </button>,
      );
    }
    const m = open ? (round.next && row === round.stage ? round.next.multiplier : null) : null;
    rowsView.push(
      <div key={row} className={`tw-row${active ? " tw-active" : ""}${done ? " tw-done" : ""}`} role="group" aria-label={`${t.row} ${row + 1}`}>
        <span className="tw-n">{row + 1}</span>
        <div className="tw-tiles" style={{ gridTemplateColumns: `repeat(${width}, 1fr)` }}>{tiles}</div>
        <span className="tw-m">{m ? `${m}x` : ""}</span>
      </div>,
    );
  }

  const banner = res
    ? res.end === "loss" ? { c: "bad", s: t.boom } : res.end === "clear" ? { c: "good", s: t.top } : res.end === "cap" ? { c: "good", s: t.cap } : res.end === "expired" ? { c: "good", s: t.exp } : { c: "good", s: t.won }
    : null;

  return (
    <div className={`tw${shake ? " tw-shake" : ""}`}>
      {!open && <img className="tw-logo" src="/images/towers/logo.webp" alt="Towers: climb and win" width={84} height={100} decoding="async" />}
      <div className="tw-top">
        <div className="tw-stat"><b>{t.mult}</b><span>{open ? `${mult}x` : res ? `${mult}x` : "—"}</span></div>
        <div className="tw-stat"><b>{t.row}</b><span>{stage}/{ROWS}</span></div>
        <div className="tw-stat"><b>{t.next}</b><span>{open && round.next ? `${round.next.multiplier}x` : "—"}</span></div>
        <SfxToggle muted={sfx.muted} onToggle={sfx.toggle} lang={lang} />
      </div>

      {!open && (
        <div className="tw-levels" role="radiogroup" aria-label={t.risk}>
          {LEVELS.map((id) => (
            <button key={id} type="button" role="radio" aria-checked={level === id} className={`tw-lv${level === id ? " on" : ""}`} disabled={busy} onClick={() => { setLevel(id); sfx.play("tap", 0); }}>
              <b>{t.level[id]}</b><i>{SHAPE[id].traps} {t.traps} / {SHAPE[id].width} {t.of}</i>
            </button>
          ))}
        </div>
      )}

      <div className="tw-tower" aria-live="polite">{rowsView}</div>

      {banner && <div className={`tw-banner ${banner.c}`}>{banner.s}{res?.payout !== undefined ? ` · ${t.payout} ${money(Number(res.payout) || 0)}` : ""}</div>}
      {!banner && <p className="tw-hint">{open ? t.hint : t.note}</p>}

      <div className="tw-actions">
        {!open ? (
          <button type="button" className="tw-go" onClick={start} disabled={busy || disabled || !(Number(amount) > 0)}>{res ? t.play : t.start}</button>
        ) : (
          <button type="button" className="tw-cash" onClick={cash} disabled={!canCash}>{t.cash} · {cashValue}</button>
        )}
      </div>

      {hist.length > 0 && (
        <div className="tw-hist" aria-label={t.recent}>
          {hist.map((h, i) => <span key={i} className={h.win ? "w" : "l"}>{h.text}</span>)}
        </div>
      )}
    </div>
  );
}
