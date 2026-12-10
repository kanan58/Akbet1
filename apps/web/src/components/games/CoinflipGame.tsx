"use client";
import { useCallback, useState } from "react";
import type { GameProps } from "./types";
import "./coinflip.css";

const TEXT = {
  en: { heads: "Heads", tails: "Tails", play: "Flip Coin", alt: "Ethiopian 50 cent coin" },
  am: { heads: "ፊት", tails: "ጀርባ", play: "ሳንቲም አንከባል", alt: "የኢትዮጵያ 50 ሳንቲም" },
};

type Side = "heads" | "tails";

// Real Ethiopian 50-cent coin faces (apps/web/public/assets/coins). WebP first, PNG fallback.
// public/_headers serves /assets/coins/* as immutable for a year, so BUMP COIN_VERSION whenever the
// artwork changes: the new ?v= URL is a different cache key for browsers and Cloudflare.
const COIN_BASE = "/assets/coins/et-50-";
const COIN_VERSION = "1";

// Shows the coin image. The text label is only visible while the image loads or if it fails to load;
// once the image is loaded the label is removed so no text sits on top of the coin art.
function CoinFace({ side, alt, label }: { side: Side; alt: string; label: string }) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  // A cached image can finish before hydration, so onLoad/onError never fire: check once on mount.
  const imgRef = useCallback((img: HTMLImageElement | null) => {
    if (!img || !img.complete) return;
    setState(img.naturalWidth > 0 ? "loaded" : "failed");
  }, []);
  const q = `?v=${COIN_VERSION}`;
  return (
    <>
      {state !== "loaded" && label ? (
        <span className="coin-label" {...(state === "failed" ? { role: "img", "aria-label": alt } : { "aria-hidden": true })}>
          {label}
        </span>
      ) : null}
      {state !== "failed" && (
        <picture>
          <source srcSet={`${COIN_BASE}${side}.webp${q}`} type="image/webp" />
          <img
            ref={imgRef}
            className={"coin-img" + (state === "loaded" ? "" : " pending")}
            src={`${COIN_BASE}${side}.png${q}`}
            alt={alt}
            width={192}
            height={192}
            draggable={false}
            onLoad={() => setState("loaded")}
            onError={() => setState("failed")}
          />
        </picture>
      )}
    </>
  );
}

export default function CoinflipGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const [pick, setPick] = useState<Side>("heads");
  const shown: Side = lastOut?.game === "coinflip" ? lastOut.result : pick;
  const other: Side = shown === "heads" ? "tails" : "heads";
  const shownName = shown === "heads" ? s.heads : s.tails;

  return (
    <div>
      <div className="coin-wrap">
        <div className={"coin" + (busy ? " flipping" : "")}>
          <CoinFace key={shown} side={shown} alt={`${s.alt} - ${shownName}`} label={shownName.toUpperCase()} />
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
        <CoinFace side={other} alt="" label="" />
      </div>
    </div>
  );
}
