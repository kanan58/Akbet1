"use client";
import Link from "next/link";
import { codeOf, lb } from "../lib/lobbyI18n";

// Promo banner (pure CSS cross-fade, no JS, no images) + category pills for the game grid. Sports opens the sportsbook.
// Virtuals and Live are not built yet, so they are shown as disabled "Soon" pills instead of dead links.
export type LobbyCat = "all" | "crash" | "instant";

const SLIDES = [
  { k: "p1", href: "/wallet?tab=deposit" },
  { k: "p2", href: "/games" },
  { k: "p3", href: "/responsible" },
] as const;

export default function QuickLobby({ lang, cat, onCat }: { lang: string; cat: LobbyCat; onCat: (c: LobbyCat) => void }) {
  const code = codeOf(lang);
  const pill = (c: LobbyCat) => (
    <button key={c} type="button" className={"lp" + (cat === c ? " on" : "")} aria-pressed={cat === c} onClick={() => onCat(c)}>{lb(code, c)}</button>
  );
  return (
    <>
      <div className="promo" role="region" aria-label={lb(code, "promos")}>
        {SLIDES.map((s, i) => (
          <div key={s.k} className={"promo-s s" + (i + 1)}>
            <b>{lb(code, s.k + "t")}</b>
            <span>{lb(code, s.k + "s")}</span>
            <Link href={s.href} className="dep-btn promo-cta" tabIndex={i === 0 ? 0 : -1}>{lb(code, s.k + "c")}</Link>
          </div>
        ))}
        <div className="promo-dots" aria-hidden="true"><i /><i /><i /></div>
      </div>
      <div className="lobby-pills" role="group" aria-label={lb(code, "categories")}>
        {pill("all")}
        {pill("crash")}
        {pill("instant")}
        <Link href="/sports" className="lp link">{lb(code, "sports")}</Link>
        <span className="lp" aria-disabled="true">{lb(code, "virtuals")} <i>{lb(code, "soon")}</i></span>
        <span className="lp" aria-disabled="true">{lb(code, "live")} <i>{lb(code, "soon")}</i></span>
      </div>
    </>
  );
}
