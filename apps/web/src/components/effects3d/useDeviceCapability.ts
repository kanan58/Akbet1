"use client";
import { useEffect, useState } from "react";
import type { Capability, FlatReason } from "./types";

// Decides, in the browser, whether 3D effects should run or the flat version should be shown.
// Flat when: reduced motion is on, WebGL is missing, the phone is low-end (<= 2 GB memory or <= 2 cores), Data Saver / a 2G link /
// the app's lite mode is on, or the person switched effects off. Nothing here loads a 3D library.

const PREF_KEY = "akbet.effects3d"; // "off" = never run 3D effects on this device
const PREF_EVENT = "akbet:effects3d";

type Conn = {
  saveData?: boolean;
  effectiveType?: string;
  addEventListener?: (type: string, fn: () => void) => void;
  removeEventListener?: (type: string, fn: () => void) => void;
};
type Nav = Navigator & { deviceMemory?: number; connection?: Conn };

let webglCache: boolean | undefined;
/** True when a WebGL context can be created. Tested once and remembered. */
export function hasWebGL(): boolean {
  if (webglCache !== undefined) return webglCache;
  try {
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl2") || canvas.getContext("webgl")) as WebGLRenderingContext | null;
    webglCache = !!gl;
    gl?.getExtension("WEBGL_lose_context")?.loseContext(); // free the test context right away
  } catch {
    webglCache = false;
  }
  return webglCache;
}

export const SERVER_CAPABILITY: Capability = { mode: "flat", ready: false, webgl: false, reasons: ["server"] };

/** Reads the browser once (no hook). Safe to call from event handlers; returns the server value when there is no window. */
export function detectCapability(): Capability {
  if (typeof window === "undefined" || typeof document === "undefined") return SERVER_CAPABILITY;
  const reasons: FlatReason[] = [];
  const nav = navigator as Nav;
  const conn = nav.connection;
  try { if (localStorage.getItem(PREF_KEY) === "off") reasons.push("user-off"); } catch { /* storage blocked: ignore */ }
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) reasons.push("reduced-motion");
  if (document.documentElement.getAttribute("data-lite") === "1") reasons.push("lite-mode");
  if (conn?.saveData === true) reasons.push("save-data");
  if (conn?.effectiveType === "slow-2g" || conn?.effectiveType === "2g") reasons.push("slow-network");
  if (typeof nav.deviceMemory === "number" && nav.deviceMemory <= 2) reasons.push("low-memory");
  if (typeof nav.hardwareConcurrency === "number" && nav.hardwareConcurrency <= 2) reasons.push("few-cores");
  const webgl = hasWebGL();
  if (!webgl) reasons.push("no-webgl");
  return { mode: reasons.length ? "flat" : "3d", ready: true, webgl, reasons };
}

const same = (a: Capability, b: Capability) => a.mode === b.mode && a.ready === b.ready && a.webgl === b.webgl && a.reasons.join() === b.reasons.join();

/** The person's own switch: "off" turns every 3D effect into its flat version on this device, "auto" goes back to the automatic choice. */
export function setEffects3d(pref: "auto" | "off") {
  try { if (pref === "off") localStorage.setItem(PREF_KEY, "off"); else localStorage.removeItem(PREF_KEY); } catch { /* ignore */ }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PREF_EVENT));
}

/**
 * Hook: `const { mode } = useDeviceCapability();`
 * The first render (and the server render) is always flat, so there is no hydration mismatch; it switches to 3D after the browser has been checked.
 * It re-checks when reduced-motion, the network, the lite mode or the person's switch change.
 */
export function useDeviceCapability(): Capability {
  const [cap, setCap] = useState<Capability>(SERVER_CAPABILITY);
  useEffect(() => {
    const update = () => setCap((prev) => { const next = detectCapability(); return same(prev, next) ? prev : next; });
    update();
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const conn = (navigator as Nav).connection;
    mq?.addEventListener?.("change", update);
    conn?.addEventListener?.("change", update);
    window.addEventListener(PREF_EVENT, update);
    window.addEventListener("storage", update);
    const mo = new MutationObserver(update); // NetworkMode flips <html data-lite="1"> when the connection becomes slow
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-lite"] });
    return () => {
      mq?.removeEventListener?.("change", update);
      conn?.removeEventListener?.("change", update);
      window.removeEventListener(PREF_EVENT, update);
      window.removeEventListener("storage", update);
      mo.disconnect();
    };
  }, []);
  return cap;
}
