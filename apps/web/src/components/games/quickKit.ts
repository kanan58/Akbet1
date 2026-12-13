"use client";
import { useEffect, useState } from "react";
import { api } from "../../lib/firebase";

// Shared helpers of Keno, Tower, Stairs and Scratch. Sound and the mute button come from ./sfx (useSfx / SfxToggle).

// 1.5 -> "1.5", 100.4 -> "100": short labels for small tiles.
export const xf = (n: number): string => (n >= 100 ? String(Math.round(n)) : String(Math.round(n * 100) / 100));

// Odds tables are tiny and the same for every player: fetched once and kept for a minute.
const cache = new Map<string, { t: number; v: unknown }>();
export function useOdds<T = any>(path: string): T | null {
  const fresh = (): T | null => {
    const hit = cache.get(path);
    return hit && Date.now() - hit.t < 60_000 ? (hit.v as T) : null;
  };
  const [d, setD] = useState<T | null>(fresh);
  useEffect(() => {
    const hit = fresh();
    if (hit) { setD(hit); return; }
    let live = true;
    api(path)
      .then((r: T) => { cache.set(path, { t: Date.now(), v: r }); if (live) setD(r); })
      .catch(() => {});
    return () => { live = false; };
  }, [path]);
  return d;
}
