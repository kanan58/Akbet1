"use client";
import { useState } from "react";
import type { GameProps } from "./types";
import "./coinflip.css";

const TEXT = {
  en: { heads: "Heads", tails: "Tails", play: "Flip Coin", alt: "Ethiopian 50 cent coin" },
  am: { heads: "ፊት", tails: "ጀርባ", play: "ሳንቲም አንከባል", alt: "የኢትዮጵያ 50 ሳንቲም" },
};

// Real Ethiopian 50-cent coin faces (apps/web/public/assets/coins). WebP first, PNG fallback.
const COIN_BASE = "/assets/coins/et-50-";

function CoinFace({ side, alt }: { side: "heads" | "tails"; alt: string }) {
  return (
    <picture>
      <source srcSet={`${COIN_BASE}${side}.webp`} type="image/webp" />
      <img className="coin-img" src={`${COIN_BASE}${side}.png`} alt={alt} width={192} height={192} draggable={false} />
    </picture>
  );
}

export default function CoinflipGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const [pick, setPick] = useState<"heads" | "tails">("heads");
  const shown: "heads" | "tails" = lastOut?.game === "coinflip" ? lastOut.result : pick;

  return (
    <div>
      <div className="coin-wrap">
        <div className={"coin" + (busy ? " flipping" : "")}>
          <CoinFace side={shown} alt={`${s.alt} - ${shown === "heads" ? s.heads : s.tails}`} />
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
      {/* Preload the other face so the flip never shows a blank coin */}
      <div style={{ display: "none" }} aria-hidden="true">
        <CoinFace side={shown === "heads" ? "tails" : "heads"} alt="" />
      </div>
    </div>
  );
}
