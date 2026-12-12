"use client";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../lib/firebase";
import { SoundToggle, VerifyPanel, useSfx } from "./arcadeKit";
import "./arcade.css";

// Same props as before, so GamesHub.tsx does not change. The hub owns the round state and every API call
// (/games/mines/start | pick | cashout, resume via /games/active); this file only draws it.
interface MinesProps {
  amount: number;
  mineCount: number;
  setMineCount: (n: number) => void;
  round: string;
  opened: number[];
  mines: number[];
  minesInfo: { multiplier: number; next: number } | null;
  busy: boolean;
  disabled: boolean;
  lang: "en" | "am";
  onStart: () => Promise<void>;
  onCashout: () => Promise<void>;
  onPick: (tile: number) => Promise<void>;
}

const TEXT = {
  en: {
    mines: "Mines", gems: "Gems", mult: "Multiplier", payout: "Payout", next: "Next", play: "Start Mines",
    cashout: "Cash out", pickFirst: "Pick a tile to start", count: "Number of mines", less: "Fewer mines", more: "More mines",
    tile: "Tile", boom: "Boom!", safe: "Safe",
  },
  am: {
    mines: "ፈንጂዎች", gems: "እንቁዎች", mult: "ብዜት", payout: "ክፍያ", next: "ቀጣይ", play: "ፈንጂ ጀምር",
    cashout: "ገንዘብ ተቀበል", pickFirst: "ለመጀመር ሳጥን ይምረጡ", count: "የፈንጂ ብዛት", less: "ፈንጂ ቀንስ", more: "ፈንጂ ጨምር",
    tile: "ሳጥን", boom: "ቡም!", safe: "ደህና",
  },
};

const COUNT_PRESETS = [1, 3, 5, 10, 15, 20, 24];
const money = (n: number) => Math.floor(n * 100 + 1e-9) / 100;
const fx = (n: number) => (Number.isFinite(n) ? n.toFixed(2).replace(/\.?0+$/, (m) => (m === ".00" ? "" : m.replace(/0+$/, ""))) : "—");

// Faceted emerald, drawn with flat polygons (no gradients, so there are no ids to clash and it stays tiny).
const Gem = () => (
  <svg className="mn-ico" viewBox="0 0 48 48" aria-hidden="true">
    <polygon points="18,10 30,10 34,20 14,20" fill="#8dffd2" />
    <polygon points="12,10 18,10 14,20 4,20" fill="#3deba6" />
    <polygon points="30,10 36,10 44,20 34,20" fill="#1fcb88" />
    <polygon points="4,20 14,20 24,44" fill="#10a468" />
    <polygon points="14,20 24,20 24,44" fill="#16bb76" />
    <polygon points="24,20 34,20 24,44" fill="#0e8d58" />
    <polygon points="34,20 44,20 24,44" fill="#0a7048" />
    <polygon points="19,12 24,12 22,17 17,17" fill="#ffffff" opacity="0.55" />
  </svg>
);

const Bomb = () => (
  <svg className="mn-ico" viewBox="0 0 48 48" aria-hidden="true">
    <circle cx="22" cy="29" r="14" fill="#1a1226" />
    <ellipse cx="17" cy="23" rx="5" ry="3.2" fill="#ffffff" opacity="0.28" />
    <rect x="17" y="11" width="10" height="6" rx="2" fill="#3b2e4d" />
    <path d="M26 11c3-4 7-5 10-2" stroke="#f1b14a" strokeWidth="2.4" strokeLinecap="round" fill="none" />
    <polygon points="37,4 38.6,7.4 42,8 38.8,9.8 38.2,13.4 36,10.6 32.6,10.8 34.6,8 " fill="#ffb020" />
  </svg>
);

type TileState = "" | "gem" | "bomb" | "bomb hit" | "bomb dim";

const Tile = memo(function Tile({ i, state, locked, idle, label, onPress }: {
  i: number; state: TileState; locked: boolean; idle: boolean; label: string; onPress: (i: number) => void;
}) {
  return (
    <button
      type="button"
      className={"mn-tile" + (state ? " " + state : "") + (idle && !state ? " idle" : "")}
      disabled={locked}
      aria-label={`${label} ${i + 1}`}
      onClick={() => onPress(i)}
    >
      {state === "gem" ? <Gem /> : state.startsWith("bomb") ? <Bomb /> : null}
    </button>
  );
});

export default function MinesGame({
  amount, mineCount, setMineCount, round, opened, mines, minesInfo,
  busy, disabled, lang, onStart, onCashout, onPick,
}: MinesProps) {
  const s = TEXT[lang];
  const sfx = useSfx();

  const playing = !!round;
  const k = opened.length;
  const over = !round && mines.length > 0;

  // ---- what the player did in this visit (used for sounds and for marking the tile that exploded) ----
  const lastPick = useRef<number | null>(null);
  const cashing = useRef(false);
  const startedBet = useRef<number | null>(null);
  const roundIdRef = useRef("");
  const [bet, setBet] = useState<number | null>(null);

  useEffect(() => {
    if (!round) { startedBet.current = null; return; }
    roundIdRef.current = round;
    if (startedBet.current !== null) { setBet(startedBet.current); return; }
    // A round resumed after a reload: the hub does not pass its bet, so read it once from /games/active.
    let live = true;
    api("/games/active")
      .then((rs: any[]) => {
        const r = Array.isArray(rs) ? rs.find((x) => x.roundId === round) : null;
        if (live && r) setBet(Number(r.bet));
      })
      .catch(() => {});
    return () => { live = false; };
  }, [round]);

  // gem sound: only for tiles opened in this visit, never when a resumed round is drawn
  const prevK = useRef(k);
  useEffect(() => {
    if (k > prevK.current && lastPick.current !== null) sfx.play("gem", k);
    prevK.current = k;
  }, [k]); // eslint-disable-line react-hooks/exhaustive-deps

  const prevOver = useRef(over);
  useEffect(() => {
    if (over && !prevOver.current) {
      const hit = lastPick.current !== null && mines.includes(lastPick.current);
      if (hit) sfx.play("boom");
      else if (lastPick.current !== null || cashing.current) sfx.play("cash");
    }
    prevOver.current = over;
  }, [over]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const press = useCallback((i: number) => { lastPick.current = i; void pickRef.current(i); }, []);

  const start = () => {
    lastPick.current = null;
    cashing.current = false;
    startedBet.current = amount;
    sfx.play("tap");
    void onStart();
  };
  const cash = () => { cashing.current = true; void onCashout(); };

  const hitTile = over && lastPick.current !== null && mines.includes(lastPick.current) ? lastPick.current : -1;
  const stake = bet ?? amount;
  const mult = minesInfo?.multiplier ?? 0;
  const payout = mult > 0 ? money(stake * mult) : 0;
  const clamp = (n: number) => Math.min(24, Math.max(1, n));

  const stateOf = (i: number): TileState => {
    if (mines.includes(i)) return i === hitTile ? "bomb hit" : over ? "bomb dim" : "bomb";
    if (opened.includes(i)) return "gem";
    return "";
  };

  return (
    <div className="mn">
      <div className="gm-head">
        <span className="gm-title">💎 {s.gems}: <b className="tabular">{25 - mineCount}</b> · 💣 {s.mines}: <b className="tabular">{mineCount}</b></span>
        <SoundToggle lang={lang} />
      </div>

      {!playing ? (
        <>
          <p className="muted" style={{ margin: "6px 0 4px" }}>{s.count}</p>
          <div className="mn-chips" role="group" aria-label={s.count}>
            {COUNT_PRESETS.map((n) => (
              <button key={n} type="button" className={"mn-chip tabular" + (mineCount === n ? " on" : "")} aria-pressed={mineCount === n} onClick={() => setMineCount(n)}>{n}</button>
            ))}
          </div>
          <div className="mn-step">
            <button type="button" className="btn ghost small" aria-label={s.less} disabled={mineCount <= 1} onClick={() => setMineCount(clamp(mineCount - 1))}>−</button>
            <input type="range" min={1} max={24} value={mineCount} aria-label={s.count} onChange={(e) => setMineCount(clamp(Number(e.target.value)))} />
            <button type="button" className="btn ghost small" aria-label={s.more} disabled={mineCount >= 24} onClick={() => setMineCount(clamp(mineCount + 1))}>+</button>
          </div>
          <button className="btn block mn-start" disabled={disabled || busy || !(amount > 0)} onClick={start}>
            💣 {s.play}
          </button>
        </>
      ) : (
        <>
          <div className="mn-bar" aria-live="polite">
            <div className="mn-stat">
              <small>{s.mult}</small>
              <b key={"m" + mult} className="tabular flash">{mult > 0 ? `${fx(mult)}x` : "—"}</b>
            </div>
            <div className="mn-stat main">
              <small>{s.payout}</small>
              <b key={"p" + payout} className="tabular flash">{payout > 0 ? payout.toFixed(2) : "0.00"}</b>
            </div>
            <div className="mn-stat">
              <small>{s.next}</small>
              <b className="tabular">{minesInfo ? `${fx(minesInfo.next)}x` : "—"}</b>
            </div>
          </div>
          <button type="button" className={"btn green block mn-cash" + (k > 0 ? " ready" : "")} disabled={busy || k === 0} onClick={cash}>
            {k > 0 ? <>💰 {s.cashout} <span className="tabular">{payout.toFixed(2)}</span></> : s.pickFirst}
          </button>
        </>
      )}

      <div className={"mn-board" + (over ? " over" : "")}>
        {Array.from({ length: 25 }, (_, i) => (
          <Tile key={i} i={i} state={stateOf(i)} idle={!playing} locked={!playing || busy || opened.includes(i)} label={s.tile} onPress={press} />
        ))}
      </div>

      {over && roundIdRef.current && <VerifyPanel roundId={roundIdRef.current} lang={lang} />}
    </div>
  );
}
