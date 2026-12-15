"use client";
import { useState } from "react";
import GameTile from "./GameTile";
import { CATS, GAME_META, gt } from "./gameCatalog";
import { useFavGames } from "./useFavGames";

type Props = {
  ids: readonly string[];
  lang: string;
  nameOf: (id: string) => string;
  hrefOf?: (id: string) => string;
  onSelect?: (id: string) => void;
  activeId?: string;
  layout?: "grid" | "strip";
};

// Category tabs + favorites quick row + illustrated game tiles. Routing/launch is delegated to the caller.
export default function GameGrid({ ids, lang, nameOf, hrefOf, onSelect, activeId, layout = "grid" }: Props) {
  const s = gt(lang);
  const [cat, setCat] = useState<string>("all");
  const { favs, toggle } = useFavGames();
  const shown = ids.filter((id) => cat === "all" || GAME_META[id]?.cat === cat);
  const pinned = ids.filter((id) => favs.includes(id));
  const tile = (id: string, i: number, row: string) => (
    <GameTile
      key={row + id}
      id={id}
      lang={lang}
      name={nameOf(id)}
      href={hrefOf?.(id)}
      onSelect={onSelect ? () => onSelect(id) : undefined}
      active={id === activeId}
      priority={row === "all" && i < 6}
      fav={favs.includes(id)}
      onFav={() => toggle(id)}
    />
  );
  return (
    <div className="gt-wrap">
      <div className="scroll" role="tablist">
        {CATS.map((c) => (
          <button key={c} type="button" role="tab" aria-selected={cat === c} className={"tab" + (cat === c ? " on" : "")} onClick={() => setCat(c)}>
            {s[c]}
          </button>
        ))}
      </div>
      {pinned.length > 0 && cat === "all" && (
        <>
          <p className="gt-label">♥ {s.favs}</p>
          <div className="gt-strip">{pinned.map((id, i) => tile(id, i, "fav"))}</div>
        </>
      )}
      <div className={layout === "strip" ? "gt-strip" : "gt-grid"}>{shown.map((id, i) => tile(id, i, "all"))}</div>
    </div>
  );
}
