"use client";
import { useEffect, useState } from "react";
import { api } from "../../lib/firebase";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { useOdds, xf } from "./quickKit";
import "./quick.css";

const RISKS = ["low", "medium", "high"] as const;
type Risk = (typeof RISKS)[number];
const WINDOW = 7; // rungs shown at once, so the ladder stays short on a phone

const TEXT = {
  en: {
    low: "Low", medium: "Medium", high: "High", start: "Start stairs", climb: "Climb", cashout: "Cash out",
    next: "Next", step: "Step", ground: "Ground", chance: "chance",
  },
  am: {
    low: "ዝቅተኛ", medium: "መካከለኛ", high: "ከፍተኛ", start: "ደረጃ ጀምር", climb: "ውጣ", cashout: "ገንዘብ ተቀበል",
    next: "ቀጣይ", step: "ደረጃ", ground: "መሬት", chance: "ዕድል",
  },
};

export default function StairsGame({ amount, busy, disabled, lang, runBet, runAction, resume, onRoundUpdate, onSettled }: GameProps) {
  const s = TEXT[lang];
  const { muted, toggle, play } = useSfx();
  const [risk, setRisk] = useState<Risk>("medium");
  const [view, setView] = useState<any>(null);
  const [fin, setFin] = useState<any>(null);
  const odds = useOdds<any>("/games/stairs/odds");

  useEffect(() => {
    if (resume?.game === "stairs") {
      setView(resume);
      setFin(null);
      if (resume.risk) setRisk(resume.risk);
    }
  }, [resume]);

  const cfg = odds?.risks?.[view?.risk ?? fin?.risk ?? risk];
  const max: number = view?.steps ?? fin?.maxSteps ?? cfg?.steps ?? 10;
  const mults: number[] = cfg?.multipliers ?? [];
  const wins: number = view?.wins ?? fin?.wins ?? 0;
  const first = Math.max(0, Math.min(wins - 2, max - WINDOW)); // lowest rung shown (rung i pays after i+1 steps)
  const rungs = Array.from({ length: Math.min(WINDOW, max) }, (_, k) => first + k).reverse();

  const settle = (r: any) => {
    setFin(r);
    setView(null);
    onRoundUpdate?.("");
    onSettled?.();
    play(r.end === "bust" ? "boom" : "win");
  };
  const resync = () =>
    api("/games/active")
      .then((rs: any[]) => {
        const r = rs.find((x) => x.game === "stairs");
        if (r) setView(r);
        else { setView(null); onRoundUpdate?.(""); }
      })
      .catch(() => {});
  const handle = (r: any) => {
    if (!r) return resync();
    if (r.status === "open") { setView(r); if (!r.stale) play("gem", r.wins); } else settle(r);
  };

  const start = async () => {
    const r = await runBet("/games/stairs/start", { amount, risk });
    if (r?.roundId) { setFin(null); setView(r); play("tap"); }
  };
  const climb = async () => {
    if (!view || !runAction) return;
    handle(await runAction("/games/stairs/step", {
      roundId: view.roundId, step: view.wins, idempotencyKey: `st-${view.roundId}-${view.wins}`,
    }));
  };
  const cashout = async () => {
    if (!view || !runAction) return;
    handle(await runAction("/games/stairs/cashout", { roundId: view.roundId, idempotencyKey: `co-${view.roundId}` }));
  };

  return (
    <div>
      <div className="qk-bar">
        {view ? (
          <span className="muted">
            {s.step} {view.wins}/{max} · {view.multiplier > 0 ? <b>{xf(view.multiplier)}x · </b> : null}
            {s.next}: <b>{xf(view.next)}x</b> ({Math.round(view.chance)}% {s.chance})
          </span>
        ) : <span />}
        <SfxToggle muted={muted} onToggle={toggle} lang={lang} />
      </div>

      {!view && (
        <div className="qk-seg" role="group">
          {RISKS.map((r) => (
            <button key={r} type="button" className={risk === r ? "on" : ""} disabled={busy} onClick={() => { setRisk(r); setFin(null); }}>
              {s[r]}{odds?.risks?.[r] ? ` · ${Math.round(odds.risks[r].chance)}%` : ""}
            </button>
          ))}
        </div>
      )}

      <div className="qk-stairs">
        {rungs.map((i) => {
          const done = i < wins;
          const trap = !!fin && fin.end === "bust" && i === wins;
          const next = !!view && i === wins;
          const here = i === wins - 1;
          const cls = "qk-rung" + (done ? " done" : trap ? " trap" : next ? " next" : "");
          return (
            <div key={i} className={cls} style={{ marginLeft: (i - first) * 8 }}>
              <span>{i + 1} {here ? "🧍" : trap ? "💥" : ""}</span>
              <b>{mults[i] !== undefined ? `${xf(mults[i]!)}x` : ""}</b>
            </div>
          );
        })}
      </div>
      <div className="qk-ground">{wins === 0 ? "🧍 " : ""}{s.ground}</div>

      {view ? (
        <div className="row-wrap" style={{ marginTop: 10 }}>
          <button type="button" className="btn block" style={{ flex: 1 }} disabled={busy || disabled} onClick={climb}>
            🪜 {s.climb}
          </button>
          <button type="button" className="btn green block" style={{ flex: 1 }} disabled={busy || !view.canCashout} onClick={cashout}>
            {s.cashout}{view.canCashout ? ` · ${xf(Math.floor(view.bet * view.multiplier * 100) / 100)}` : ""}
          </button>
        </div>
      ) : (
        <button type="button" className="btn block" style={{ marginTop: 10 }} disabled={disabled || busy || !(amount > 0)} onClick={start}>
          🪜 {s.start}
        </button>
      )}
    </div>
  );
}
