"use client";
import { useEffect, useState } from "react";
import { api } from "./firebase";

// One shared, read-only view of the wallet balance for the top bar. It only READS /wallet (the server stays the only place a balance changes).
// Pages that already know a fresh balance call publishBalance() so the top bar updates at once, without another request.
const EVT = "akbet:balance";
let cache: { at: number; p: Promise<any> } | null = null;
let last: number | null = null;

/** GET /wallet, shared: calls within 15 s reuse the same request (one request per page load, not two). */
export function fetchWallet(force = false): Promise<any> {
  if (!force && cache && Date.now() - cache.at < 15000) return cache.p;
  const p = api("/wallet");
  cache = { at: Date.now(), p };
  p.catch(() => { if (cache?.p === p) cache = null; });
  return p;
}

export function publishBalance(v: unknown) {
  const n = Number(v);
  if (!Number.isFinite(n) || typeof window === "undefined") return;
  last = n;
  window.dispatchEvent(new CustomEvent(EVT, { detail: n }));
}

/** Live balance for the top bar: instant from publishBalance(), refreshed every 45 s while the page is visible and online. */
export function useBalance(): number | null {
  const [b, setB] = useState<number | null>(last);
  useEffect(() => {
    let alive = true;
    const on = (e: Event) => { const d = (e as CustomEvent<number>).detail; if (alive && Number.isFinite(d)) setB(d); };
    const pull = (force: boolean) => {
      fetchWallet(force).then((w) => { const n = Number(w?.balance); if (alive && Number.isFinite(n)) { last = n; setB(n); } }).catch(() => {});
    };
    window.addEventListener(EVT, on);
    pull(false);
    const id = window.setInterval(() => { if (!document.hidden && navigator.onLine !== false) pull(true); }, 45000);
    const vis = () => { if (!document.hidden) pull(false); };
    document.addEventListener("visibilitychange", vis);
    return () => { alive = false; clearInterval(id); window.removeEventListener(EVT, on); document.removeEventListener("visibilitychange", vis); };
  }, []);
  return b;
}
