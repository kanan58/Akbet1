"use client";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { GameProps } from "./types";

const TEXT = {
  en: { heads: "Heads", tails: "Tails", play: "Flip Coin" },
  am: { heads: "ፊት", tails: "ጀርባ", play: "ሳንቲም አንከባል" },
};

// Bump this number whenever a coin image is replaced. /assets/coins/* is cached for a year (immutable),
// so a new ?v= value is what makes phones download the new picture exactly once.
export const COIN_V = 1;

type Face = "heads" | "tails";
type Phase = "idle" | "spin" | "land";
const coinSrc = (face: Face, ext: "webp" | "png") => `/assets/coins/et-50-${face}.${ext}?v=${COIN_V}`;

/**
 * One side of the coin. Fallback chain: WebP -> PNG -> CSS gold coin with a text label.
 * The label is shown ONLY while the artwork is loading or after both images failed,
 * so text never sits on top of the loaded coin picture.
 */
function CoinFace({ face, label }: { face: Face; label: string }) {
  const [load, setLoad] = useState<"loading" | "ok" | "failed">("loading");
  const [webp, setWebp] = useState(true);
  const imgRef = useRef<HTMLImageElement>(null);

  // The image can finish loading before React hydrates, in which case onLoad never fires.
  useEffect(() => {
    const img = imgRef.current;
    if (img && img.complete) setLoad(img.naturalWidth > 0 ? "ok" : "failed");
  }, [webp]);

  const onError = () => {
    if (webp) setWebp(false); // WebP missing or broken: retry with the PNG only
    else setLoad("failed"); // PNG failed too: keep the gold CSS coin and its label
  };

  const imgProps = {
    ref: imgRef,
    width: 192,
    height: 192,
    alt: "",
    decoding: "async" as const,
    draggable: false,
    onLoad: () => setLoad("ok"),
    onError,
  };

  return (
    <div className={`coin-face coin-${face} ${load === "ok" ? "is-art" : "is-css"}`} aria-hidden="true">
      {load !== "ok" && <span className="coin-label">{label}</span>}
      {load !== "failed" &&
        (webp ? (
          <picture key="webp">
            <source srcSet={coinSrc(face, "webp")} type="image/webp" />
            <img src={coinSrc(face, "png")} {...imgProps} />
          </picture>
        ) : (
          <img key="png" src={coinSrc(face, "png")} {...imgProps} />
        ))}
    </div>
  );
}

const angleOf = (el: HTMLElement) => {
  const t = getComputedStyle(el).transform;
  if (!t || t === "none") return 0;
  const m = new DOMMatrixReadOnly(t);
  const deg = (Math.atan2(m.m31, m.m11) * 180) / Math.PI; // rotateY angle
  return (deg + 360) % 360;
};

export default function CoinflipGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const [pick, setPick] = useState<Face>("heads");
  const shown: Face = lastOut?.game === "coinflip" ? lastOut.result : pick;
  const rest = shown === "tails" ? 180 : 0;

  const [phase, setPhase] = useState<Phase>("idle");
  const coinRef = useRef<HTMLDivElement>(null);
  const wasBusy = useRef(false);

  // busy starts -> spin while the server decides; busy ends -> land smoothly on the real result.
  useEffect(() => {
    const el = coinRef.current;
    if (busy && !wasBusy.current) {
      setPhase("spin");
    } else if (!busy && wasBusy.current) {
      if (el) {
        const from = angleOf(el);
        const to = rest + 360 * Math.ceil((from + 360 - rest) / 360); // at least one more full turn
        el.style.setProperty("--from", `${from}deg`);
        el.style.setProperty("--to", `${to}deg`);
        setPhase("land");
      } else {
        setPhase("idle");
      }
    }
    wasBusy.current = busy;
  }, [busy, rest]);

  const label = shown === "heads" ? s.heads : s.tails;

  return (
    <div>
      <div className={"coin-wrap " + (busy ? "is-busy" : "is-idle")} role="img" aria-label={label}>
        <div className="coin-bob">
          <div
            ref={coinRef}
            className={"coin3d" + (phase === "spin" ? " is-spin" : phase === "land" ? " is-land" : "")}
            style={{ "--rest": `${rest}deg` } as CSSProperties}
            onAnimationEnd={(e) => {
              if (e.target === e.currentTarget && phase === "land") setPhase("idle");
            }}
          >
            <CoinFace face="heads" label={s.heads.toUpperCase()} />
            <CoinFace face="tails" label={s.tails.toUpperCase()} />
          </div>
        </div>
        <div className="coin-shadow" />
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
