"use client";
import { useState } from "react";
import type { GameProps } from "./types";

const TEXT = {
  en: { heads: "Heads", tails: "Tails", play: "Flip Coin" },
  am: { heads: "ፊት", tails: "ጀርባ", play: "ሳንቲም አንከባል" },
};

export default function CoinflipGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const [pick, setPick] = useState<"heads" | "tails">("heads");
  const shown = lastOut?.game === "coinflip" ? lastOut.result : pick;

  return (
    <div>
      <div className="coin-wrap">
        <div className={"coin" + (busy ? " flipping" : "")}>
          {shown === "heads" ? s.heads.toUpperCase() : s.tails.toUpperCase()}
        </div>
      </div>
      <div className="grid2" style={{ marginBottom: 10 }}>
        {(["heads", "tails"] as const).map((p) => (
          <button key={p} type="button" className={"btn" + (pick === p ? "" : " ghost")} onClick={() => setPick(p)}>
            {p === "heads" ? `🪙 ${s.heads}` : `✨ ${s.tails}`}
          </button>
        ))}
      </div>
      <button className="btn block" disabled={disabled || busy || !(amount > 0)} onClick={() => runBet("/games/coinflip", { amount, pick })}>
        {s.play}
      </button>
    </div>
  );
}
