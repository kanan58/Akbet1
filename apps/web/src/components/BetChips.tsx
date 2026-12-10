"use client";
import type { CSSProperties } from "react";
import "./betchips.css";

// Classic casino colours by denomination; anything else falls back by position.
const BY_VALUE: Record<number, string> = {
  10: "#1f5fa8",
  50: "#1d7a4c",
  100: "#1b1b22",
  500: "#6b2f8f",
};
const FALLBACK = ["#a3262f", "#a8741a", "#1f5fa8", "#1d7a4c", "#6b2f8f", "#1b1b22"];
const MAX_COLOR = "#8a6a22";

export const DEFAULT_BET_CHIPS = [10, 50, 100, 500] as const;

/**
 * Casino-chip version of AmountPresets for the games screens.
 * Same props as AmountPresets, so it is a drop-in replacement. Deposit/wallet screens keep the plain AmountPresets.
 */
export default function BetChips({
  presets = DEFAULT_BET_CHIPS,
  value,
  onSelect,
  maxValue,
  maxLabel = "Max",
  disabled = false,
}: {
  presets?: readonly number[];
  value: number;
  onSelect: (amount: number) => void;
  maxValue?: number;
  maxLabel?: string;
  disabled?: boolean;
}) {
  const showMax = typeof maxValue === "number" && maxValue > 0;
  return (
    <div className="chip-rack" role="group" aria-label="Bet amount">
      {presets.map((p, i) => {
        const label = p.toLocaleString("en-US");
        const on = value === p;
        return (
          <button
            key={p}
            type="button"
            className={"chip-casino tabular" + (on ? " on" : "") + (label.length > 3 ? " sm" : "")}
            style={{ "--chip": BY_VALUE[p] ?? FALLBACK[i % FALLBACK.length] } as CSSProperties}
            disabled={disabled}
            aria-pressed={on}
            onClick={() => onSelect(p)}
          >
            <span className="chip-face">{label}</span>
          </button>
        );
      })}
      {showMax && (
        <button
          type="button"
          className={"chip-casino tabular sm" + (Math.abs(value - (maxValue as number)) < 0.01 ? " on" : "")}
          style={{ "--chip": MAX_COLOR } as CSSProperties}
          disabled={disabled}
          aria-pressed={Math.abs(value - (maxValue as number)) < 0.01}
          onClick={() => onSelect(Math.floor((maxValue as number) * 100) / 100)}
        >
          <span className="chip-face">{maxLabel}</span>
        </button>
      )}
    </div>
  );
}
