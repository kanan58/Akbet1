"use client";
import { useEffect, useState } from "react";
import { post } from "../../ui";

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
}

const TEXT = {
  en: { play: "Launch Rocket", cashout: "Cash out", check: "Check status", running: "In flight — tap Cash out before it crashes" },
  am: { play: "ሮኬት አስነሳ", cashout: "ገንዘብ ተቀበል", check: "ሁኔታ አረጋግጥ", running: "በበረራ ላይ — ሳይከሰከስ ገንዘብ ይቀበሉ" },
};

export default function CrashGame({ amount, busy, disabled, lang, activeRound, lastOut, onStart, onCashout, onStatusResolved, onError }: CrashProps) {
  const s = TEXT[lang];
  const [live, setLive] = useState<number>(1);
  const [checking, setChecking] = useState(false);

  // Smooth local multiplier counter via requestAnimationFrame while open; zero aggressive polling.
  useEffect(() => {
    if (!activeRound?.roundId) {
      setLive(1);
      return;
    }
    let raf = 0;
    const tick = () => {
      const secs = Math.max(0, (Date.now() + (activeRound.offset ?? 0) - activeRound.startedAt) / 1000);
      setLive(Math.max(1, Math.floor(Math.exp(activeRound.growth * secs) * 100) / 100));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [activeRound]);

  const checkStatus = async () => {
    if (!activeRound?.roundId || checking) return;
    setChecking(true);
    try {
      const res = await post("/games/crash/status", { roundId: activeRound.roundId });
      onStatusResolved(res);
    } catch (e) {
      onError?.(e);
    } finally {
      setChecking(false);
    }
  };

  const displayMult = activeRound
    ? live
    : lastOut?.game === "crash"
      ? Number(lastOut.won || lastOut.push ? lastOut.multiplier : lastOut.crashPoint ?? 1)
      : 1;
  const crashed = !activeRound && lastOut?.game === "crash" && !lastOut.won && !lastOut.push;
  const progress = Math.min(1, Math.log(Math.max(1, displayMult)) / Math.log(10));
  const endX = 24 + progress * 240;
  const endY = 98 - progress * 82;

  return (
    <div>
      <svg viewBox="0 0 280 112" style={{ width: "100%", height: "auto", marginBottom: 6 }} role="img" aria-label="Crash curve">
        <rect x="0" y="0" width="280" height="112" rx="12" fill="var(--bg)" />
        <path
          d={`M 24 98 Q ${(24 + endX) / 2} 98 ${endX} ${endY}`}
          fill="none"
          stroke={crashed ? "var(--red)" : activeRound ? "var(--green)" : "var(--gold)"}
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        <circle cx={endX} cy={endY} r="5" fill={crashed ? "var(--red)" : "var(--gold)"} />
      </svg>

      <div className="crash" style={{ color: crashed ? "var(--red)" : activeRound ? "var(--green)" : "var(--gold)" }}>
        {displayMult.toFixed(2)}x
      </div>

      {!activeRound ? (
        <button className="btn block" disabled={disabled || busy || !(amount > 0)} onClick={onStart}>
          🚀 {s.play}
        </button>
      ) : (
        <div>
          <p className="muted" style={{ textAlign: "center", marginTop: 0 }}>{s.running}</p>
          <div className="grid2">
            <button className="btn green" disabled={busy || checking} onClick={onCashout}>
              {s.cashout} ({live.toFixed(2)}x)
            </button>
            <button className="btn ghost" disabled={busy || checking} onClick={checkStatus}>
              {checking ? "..." : s.check}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
