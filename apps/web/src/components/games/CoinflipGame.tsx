"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import * as sfx from "./coinflipSfx";
import "./batch1.css";
import "./coinflip.css";

const TEXT = {
  en: { title: "Coinflip", heads: "Heads", tails: "Tails", play: "Flip Coin", alt: "Ethiopian 50 cent coin" },
  am: { title: "ሳንቲም ውርወራ", heads: "ፊት", tails: "ጀርባ", play: "ሳንቲም አንከባል", alt: "የኢትዮጵያ 50 ሳንቲም" },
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

  // Sound: Web Audio only (no files). The mute choice is the shared one the other games use, kept in localStorage.
  const { muted, toggle } = useSfx();
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  // Phones only allow sound after a tap: unlock the audio engine on the first touch anywhere.
  useEffect(() => {
    const unlock = () => { sfx.unlockAudio(); };
    window.addEventListener("pointerdown", unlock, { once: true, passive: true });
    return () => window.removeEventListener("pointerdown", unlock);
  }, []);
  // The stake chips (10 / 50 / 100 / 500) belong to the hub: a click on one is a change of `amount`.
  const prevAmount = useRef(amount);
  useEffect(() => {
    if (prevAmount.current === amount) return;
    prevAmount.current = amount;
    if (!mutedRef.current) sfx.chip();
  }, [amount]);
  // Toss + spin ticks for as long as the coin is flipping.
  useEffect(() => {
    if (!busy || mutedRef.current) return;
    return sfx.flip();
  }, [busy]);
  // Landing: ring + chime on a win, a muted low tone on a loss. The result already on screen at mount stays silent.
  const heard = useRef<unknown>(lastOut);
  useEffect(() => {
    if (lastOut === heard.current) return;
    heard.current = lastOut;
    if (lastOut?.game !== "coinflip" || mutedRef.current) return;
    if (lastOut.status === "won") sfx.win();
    else if (lastOut.status === "lost") sfx.lose();
  }, [lastOut]);
  const landed = lastOut?.game === "coinflip" && !busy ? (lastOut.status === "won" ? " won" : lastOut.status === "lost" ? " lost" : "") : "";

  return (
    <div>
      <div className="b1-head">
        <span className="cf-title">{s.title}</span>
        <SfxToggle muted={muted} onToggle={toggle} lang={lang === "am" ? "am" : "en"} />
      </div>
      <div className="coin-wrap">
        <div className={"coin" + (busy ? " flipping" : landed)}>
          <CoinFace key={shown} side={shown} alt={`${s.alt} - ${shownName}`} label={shownName.toUpperCase()} />
        </div>
      </div>
      <div className="grid2" style={{ marginBottom: 10 }}>
        {(["heads", "tails"] as const).map((p) => (
          <button key={p} type="button" className={"btn" + (pick === p ? "" : " ghost")} onClick={() => { setPick(p); if (!mutedRef.current) sfx.side(); }}>
            {p === "heads" ? `🪙 ${s.heads}` : `✨ ${s.tails}`}
          </button>
        ))}
      </div>
      <button className="btn block" disabled={disabled || busy || !(amount > 0)} onClick={() => { sfx.unlockAudio(); runBet("/games/coinflip", { amount, pick }); }}>
        {s.play}
      </button>
      {/* Preload the other face so the flip never shows a blank coin */}
      <div style={{ display: "none" }} aria-hidden="true">
        <CoinFace side={other} alt="" label="" />
      </div>
    </div>
  );
}
