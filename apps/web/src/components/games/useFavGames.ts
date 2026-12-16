"use client";
import { useEffect, useState } from "react";

const KEY = "akbet.favGames.v1";

// Pinned games, persisted per-device in localStorage (storage failures are ignored).
export function useFavGames() {
  const [favs, setFavs] = useState<string[]>([]);
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) || "[]");
      if (Array.isArray(v)) setFavs(v.filter((x) => typeof x === "string"));
    } catch {}
  }, []);
  const toggle = (id: string) =>
    setFavs((p) => {
      const n = p.includes(id) ? p.filter((x) => x !== id) : [...p, id];
      try { localStorage.setItem(KEY, JSON.stringify(n)); } catch {}
      return n;
    });
  return { favs, toggle };
}
