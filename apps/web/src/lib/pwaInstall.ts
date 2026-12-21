"use client";
// Android "install app" support. The browser fires `beforeinstallprompt` once; we only STORE the event here and never call .prompt()
// ourselves. The install dialog opens only when the person taps the header button (see components/InstallButton.tsx).
// Nothing is requested or shown on page load or refresh.

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }> };

let deferred: InstallEvent | null = null;
let installed = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();                       // stop the browser's own mini-infobar: the button below is the only entry point
    deferred = e as InstallEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => { deferred = null; installed = true; emit(); });
}

export const pwaStore = {
  subscribe(cb: () => void) { subs.add(cb); return () => { subs.delete(cb); }; },
  canInstall: (): boolean => deferred !== null && !installed,
  /** Opens the browser's install dialog. Call this only from a click handler. */
  async prompt(): Promise<"accepted" | "dismissed" | "unavailable"> {
    const e = deferred;
    if (!e) return "unavailable";
    deferred = null;                          // an install event can be used once
    emit();
    try {
      await e.prompt();
      return (await e.userChoice).outcome;
    } catch {
      return "dismissed";
    }
  },
};

export function isStandalone(): boolean {
  try {
    return window.matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;
  } catch { return false; }
}
export const isAndroid = (): boolean => { try { return /Android/i.test(navigator.userAgent); } catch { return false; } };
export const isIos = (): boolean => { try { return /iPhone|iPad|iPod/i.test(navigator.userAgent); } catch { return false; } };
export const isMobile = (): boolean => isAndroid() || isIos();
