"use client";
import { useEffect } from "react";

type Conn = {
  saveData?: boolean;
  effectiveType?: string;
  addEventListener?: (type: string, fn: () => void) => void;
  removeEventListener?: (type: string, fn: () => void) => void;
};

/** Marks <html data-lite="1"> on Data Saver or a 2G link, so modern.css drops blur, shadows and animation. Renders nothing. */
export default function NetworkMode() {
  useEffect(() => {
    const c = (navigator as unknown as { connection?: Conn }).connection;
    const apply = () => {
      const slow = !!c && (c.saveData === true || c.effectiveType === "slow-2g" || c.effectiveType === "2g");
      if (slow) document.documentElement.setAttribute("data-lite", "1");
      else document.documentElement.removeAttribute("data-lite");
    };
    apply();
    c?.addEventListener?.("change", apply);
    return () => c?.removeEventListener?.("change", apply);
  }, []);
  return null;
}
