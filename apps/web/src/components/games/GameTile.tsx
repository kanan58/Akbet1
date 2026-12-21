"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import "./gametiles.css";
import { GAME_META, artSrc, gt } from "./gameCatalog";
import RoadCrossLogo from "./RoadCrossLogo";
import { codeOf } from "../../lib/supportI18n";
import { WINNER_LABEL, getBigWinner, type BigWinner } from "../../lib/dailyBigWinner";

const Fire = () => (
  <svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true"><path fill="currentColor" d="M12 2c1 3.5-1.5 5-1.5 7.5 0 1 .6 1.8 1.3 2.2C10 11.2 8 9.8 8 7c-3 2.5-4 5.2-4 8a8 8 0 0 0 16 0c0-4.3-3-6.4-4.5-9-.5 1.6-1.2 2.4-2 3C14.4 6.8 13.5 4.2 12 2z" /></svg>
);
const Star = () => (
  <svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true"><path fill="currentColor" d="m12 2 2.9 6.3 6.9.7-5.2 4.6 1.5 6.8L12 17l-6.1 3.4 1.5-6.8L2.2 9l6.9-.7z" /></svg>
);

export type GameTileProps = {
  id: string;
  name: string;
  lang: string;
  href?: string;
  onSelect?: () => void;
  active?: boolean;
  priority?: boolean;
  fav: boolean;
  onFav: () => void;
};

export default function GameTile({ id, name, lang, href, onSelect, active, priority, fav, onFav }: GameTileProps) {
  const meta = GAME_META[id] ?? { emoji: "🎮", tone: "cyan", cat: "luck" as const };
  const s = gt(lang);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  // Computed after mount: the static export is built once, but the day changes, so it must not be baked into the HTML.
  const [win, setWin] = useState<BigWinner | null>(null);
  useEffect(() => { setWin(getBigWinner(id)); }, [id]);
  const winLabel = WINNER_LABEL[codeOf(lang)] + (win?.demo ? " (demo)" : "");
  const showArt = !!meta.art && !failed;
  // fetchPriority is not in this repo's React typings; spread it as an untyped object so it still reaches the DOM.
  const eager: object = priority ? { fetchPriority: "high" } : {};

  const media = (
    <>
      <span className={"gt-media" + (loaded || !showArt ? " ready" : "")}>
        {showArt ? (
          <img
            src={artSrc(id)}
            alt=""
            width={180}
            height={150}
            loading={priority ? "eager" : "lazy"}
            decoding="async"
            {...eager}
            ref={(el) => { if (el && !loaded && el.complete && el.naturalWidth > 0) setLoaded(true); }}
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
          />
        ) : id === "foxy-hot-20" && !failed ? (
          <span className="gt-logo"><img src="/images/foxy-hot-20.webp" alt="Foxy Hot 20" width={120} height={119} loading={priority ? "eager" : "lazy"} decoding="async" onError={() => setFailed(true)} /></span>
        ) : id === "three_card_poker" && !failed ? (
          <span className="gt-logo"><img src="/images/three-card-poker.webp" alt="Three Card Poker" width={120} height={120} loading={priority ? "eager" : "lazy"} decoding="async" onError={() => setFailed(true)} /></span>
        ) : id === "towers" ? (
          <span className="gt-logo"><img src="/images/towers/logo.webp" alt="" width={126} height={150} loading={priority ? "eager" : "lazy"} decoding="async" style={{ width: "100%", height: "100%", objectFit: "contain" }} /></span>
        ) : id === "roadcross" ? (
          <span className="gt-logo"><RoadCrossLogo /></span>
        ) : (
          <span className="gt-emoji" aria-hidden="true">{meta.emoji}</span>
        )}
        <span className="gt-shade" />
        <span className="gt-play">▶ {s.play}</span>
      </span>
      <span className="gt-name">{name}</span>
    </>
  );

  const cls = `gt-main tone-${meta.tone}`;
  return (
    <div className={"gt" + (active ? " on" : "")}>
      {/* Reserved row (fixed height) so the badge appearing after mount never shifts the layout. */}
      <span className="gt-win" aria-hidden={win ? undefined : true}>
        {win && (
          <span className="gt-win-p" title={winLabel} aria-label={`${winLabel}: ${win.full} Birr`}>
            <span aria-hidden="true">🏆</span>
            <span className="gt-win-f">{win.full} Birr</span>
            <span className="gt-win-s">{win.short}</span>
            {win.demo && <i>demo</i>}
          </span>
        )}
      </span>
      {href ? (
        <Link href={href} className={cls} aria-label={name}>{media}</Link>
      ) : (
        <button type="button" className={cls} onClick={onSelect} aria-label={name} aria-pressed={!!active}>{media}</button>
      )}
      {meta.badge && (
        <span className={`gt-badge b-${meta.badge}`}>
          {meta.badge === "hot" ? <Fire /> : <Star />}
          {s[meta.badge]}
        </span>
      )}
      <button
        type="button"
        className={"gt-fav" + (fav ? " on" : "")}
        onClick={onFav}
        aria-pressed={fav}
        aria-label={fav ? s.rmFav : s.addFav}
      >
        <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.2C1 8.6 2.8 5 6.3 5c2 0 3.5 1.1 4.2 2.4h3C14.2 6.1 15.7 5 17.7 5c3.5 0 5.3 3.6 3.9 6.800C19.5 16.400 12 21 12 21z" fill={fav ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>
      </button>
    </div>
  );
}
