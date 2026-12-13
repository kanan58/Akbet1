"use client";
import { useEffect, useState } from "react";
import { api } from "../../lib/firebase";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { useOdds, xf } from "./quickKit";
import "./quick.css";

const DIFFS = ["easy", "medium", "hard", "expert"] as const;
type Diff = (typeof DIFFS)[number];

const TEXT = {
  en: {
    easy: "Easy", medium: "Medium", hard: "Hard", expert: "Expert", start: "Start climb", cashout: "Cash out",
    next: "Next", floor: "Floor",
  },
  am: {
    easy: "ቀላል", medium: "መካከለኛ", hard: "ከባድ", expert: "ባለሙያ", start: "መውጣት ጀምር", cashout: "ገንዘብ ተቀበል",
    next: "ቀጣይ", floor: "ፎቅ",
  },
};

export default function TowerGame({ amount, busy, disabled, lang, runBet, runAction, resume, onRoundUpdate, onSettled }: GameProps) {
  const s = TEXT[lang];
  const { muted, toggle, play } = useSfx();
  const [diff, setDiff] = useState<Diff>("medium");
  const [view, setView] = useState<any>(null); // open round (hidden rows are never sent)
  const [fin, setFin] = useState<any>(null);   // finished round (the whole tower is revealed)
  const odds = useOdds<any>("/games/tower/odds");

  useEffect(() => {
    if (resume?.game === "tower") {
      setView(resume);
      setFin(null);
      if (resume.difficulty) setDiff(resume.difficulty);
    }
  }, [resume]);

  const cfg = odds?.difficulties?.[view?.difficulty ?? fin?.difficulty ?? diff];
  const cols: number = view?.cols ?? fin?.cols ?? cfg?.cols ?? 3;
  const rows: number = view?.rows ?? fin?.rows ?? odds?.rows ?? 8;
  const mults: number[] = cfg?.multipliers ?? [];
  const cleared: number = view?.row ?? fin?.wins ?? 0;
  const picks: number[] = view?.picks ?? fin?.picks ?? [];

  const settle = (r: any) => {
    setFin(r);
    setView(null);
    onRoundUpdate?.("");
    onSettled?.();
    play(r.end === "bust" ? "boom" : "win");
  };
  // After a failed call the round may have moved on (lost answer): ask the server where it stands.
  const resync = () =>
    api("/games/active")
      .then((rs: any[]) => {
        const r = rs.find((x) => x.game === "tower");
        if (r) setView(r);
        else { setView(null); onRoundUpdate?.(""); }
      })
      .catch(() => {});
  const handle = (r: any) => {
    if (!r) return resync();
    if (r.status === "open") { setView(r); if (!r.stale) play("gem", r.wins); } else settle(r);
  };

  const start = async () => {
    const r = await runBet("/games/tower/start", { amount, difficulty: diff });
    if (r?.roundId) { setFin(null); setView(r); play("tap"); }
  };
  const pick = async (tile: number) => {
    if (!view || !runAction) return;
    handle(await runAction("/games/tower/pick", {
      roundId: view.roundId, row: view.row, tile, idempotencyKey: `tw-${view.roundId}-${view.row}`,
    }));
  };
  const cashout = async () => {
    if (!view || !runAction) return;
    handle(await runAction("/games/tower/cashout", { roundId: view.roundId, idempotencyKey: `co-${view.roundId}` }));
  };

  return (
    <div>
      <div className="qk-bar">
        {view ? (
          <span className="muted">
            {s.floor} {view.row + 1}/{rows} · {view.multiplier > 0 ? <b>{xf(view.multiplier)}x · </b> : null}
            {s.next}: <b>{xf(view.next)}x</b>
          </span>
        ) : <span />}
        <SfxToggle muted={muted} onToggle={toggle} lang={lang} />
      </div>

      {!view && (
        <div className="qk-seg" role="group">
          {DIFFS.map((d) => (
            <button key={d} type="button" className={diff === d ? "on" : ""} disabled={busy} onClick={() => { setDiff(d); setFin(null); }}>
              {s[d]}{odds?.difficulties?.[d] ? ` · ${Math.round(odds.difficulties[d].chance)}%` : ""}
            </button>
          ))}
        </div>
      )}

      <div className="qk-tower">
        {Array.from({ length: rows }, (_, i) => rows - 1 - i).map((r) => {
          const current = !!view && r === view.row;
          const done = r < cleared;
          const bustRow = !!fin && fin.end === "bust" && r === fin.wins;
          return (
            <div key={r} className={"qk-floor" + (current ? " cur" : done ? " done" : "")}>
              <span className="qk-mult">{mults[r] !== undefined ? `${xf(mults[r]!)}x` : ""}</span>
              <div className="qk-tiles" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
                {Array.from({ length: cols }, (_, c) => {
                  const picked = picks[r] === c && (done || bustRow);
                  const bust = !!fin && !!fin.layout?.[r]?.includes(c);
                  const cls = "qk-tile" + (picked && bust ? " boom" : picked ? " ok" : bust ? " mine" : current ? " live" : "");
                  return (
                    <button key={c} type="button" className={cls} disabled={!current || busy || disabled} onClick={() => pick(c)}>
                      {bust ? "💥" : picked ? "✓" : ""}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {view ? (
        <button type="button" className="btn green block" disabled={busy || !view.canCashout} onClick={cashout}>
          {s.cashout}{view.canCashout ? ` · ${xf(Math.floor(view.bet * view.multiplier * 100) / 100)}` : ""}
        </button>
      ) : (
        <button type="button" className="btn block" disabled={disabled || busy || !(amount > 0)} onClick={start}>
          🏰 {s.start}
        </button>
      )}
    </div>
  );
}
