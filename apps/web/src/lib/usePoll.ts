"use client";
import { useEffect, useRef } from "react";

export interface PollOpts {
  /** First delay before the first run (lets the page finish loading on a slow link). Default 0. */
  first?: number;
  /** Delay after a round where something changed. */
  baseMs: number;
  /** The delay grows 1.5x after quiet rounds and 2x after failed ones, up to this. */
  maxMs: number;
  enabled?: boolean;
}

/**
 * Lightweight polling for 2G / EDGE: one small request at a time, paused while the tab is hidden or the phone is offline,
 * slower after quiet or failed rounds, and instantly refreshed when the person comes back.
 * `tick` returns true when something new arrived (the delay then goes back to baseMs).
 */
export function usePoll(tick: () => Promise<boolean | void>, { first = 0, baseMs, maxMs, enabled = true }: PollOpts, deps: unknown[] = []) {
  const tickRef = useRef(tick);
  tickRef.current = tick;
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let running = false;
    let timer: number | undefined;
    let wait = baseMs;
    const canRun = () => (typeof document === "undefined" || !document.hidden) && (typeof navigator === "undefined" || navigator.onLine !== false);
    const schedule = (ms: number) => {
      if (timer !== undefined) clearTimeout(timer);
      if (!stopped) timer = window.setTimeout(run, ms);
    };
    async function run() {
      if (stopped || running || !canRun()) return; // paused: resume() starts it again
      running = true;
      try {
        const changed = await tickRef.current();
        wait = changed ? baseMs : Math.min(maxMs, Math.round(wait * 1.5));
      } catch {
        wait = Math.min(maxMs, wait * 2);
      } finally {
        running = false;
      }
      schedule(wait);
    }
    const resume = () => {
      if (stopped || !canRun()) return;
      wait = baseMs;
      if (timer !== undefined) clearTimeout(timer);
      void run();
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    schedule(first);
    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, baseMs, maxMs, first, ...deps]);
}
