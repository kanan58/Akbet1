"use client";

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
  en: { mines: "Mines", next: "Next", play: "Start Mines", cashout: "Cash out" },
  am: { mines: "ፈንጂዎች", next: "ቀጣይ", play: "ፈንጂ ጀምር", cashout: "ገንዘብ ተቀበል" },
};

export default function MinesGame({
  amount, mineCount, setMineCount, round, opened, mines, minesInfo,
  busy, disabled, lang, onStart, onCashout, onPick,
}: MinesProps) {
  const s = TEXT[lang];

  return (
    <div>
      {!round ? (
        <>
          <p className="muted">{s.mines}: <b>{mineCount}</b></p>
          <input type="range" min={1} max={24} value={mineCount} onChange={(e) => setMineCount(Number(e.target.value))} style={{ width: "100%", marginBottom: 8 }} />
          <button className="btn block" disabled={disabled || busy || !(amount > 0)} onClick={onStart}>
            💣 {s.play}
          </button>
        </>
      ) : (
        <>
          {minesInfo && (
            <p className="muted">
              {minesInfo.multiplier > 0 ? <b>{minesInfo.multiplier}x · </b> : null}
              {s.next}: <b>{minesInfo.next}x</b>
            </p>
          )}
          <button className="btn green block" disabled={busy || opened.length === 0} onClick={onCashout}>
            {s.cashout}
          </button>
        </>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 6, marginTop: 12 }}>
        {Array.from({ length: 25 }, (_, i) => {
          const isMine = mines.includes(i);
          const isOpen = opened.includes(i);
          return (
            <button
              key={i}
              type="button"
              disabled={!round || busy || isOpen}
              className="btn mine"
              style={{
                background: isMine ? "var(--red)" : isOpen ? "var(--green)" : "var(--bg)",
                color: isMine || isOpen ? "#111" : "var(--text)",
                border: "1px solid var(--line)",
              }}
              onClick={() => onPick(i)}
            >
              {isMine ? "💣" : isOpen ? "💎" : ""}
            </button>
          );
        })}
      </div>
    </div>
  );
}
