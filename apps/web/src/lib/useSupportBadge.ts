"use client";
import { useState } from "react";
import { api } from "./firebase";
import { usePoll } from "./usePoll";

/** Number of unread support replies for the bottom-bar Chat item. One tiny GET every minute (slower when quiet), paused while hidden or offline. */
export function useSupportBadge(off: boolean): number {
  const [n, setN] = useState(0);
  usePoll(async () => {
    const d = await api("/support/my/summary");
    const v = Math.max(0, Number(d?.unread ?? 0) || 0);
    const changed = v !== n;
    setN(v);
    return changed;
  }, { first: 5000, baseMs: 60000, maxMs: 300000, enabled: !off }, [n]);
  return off ? 0 : n;
}
