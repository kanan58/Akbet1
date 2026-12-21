"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { isIos, isStandalone, pwaStore } from "../lib/pwaInstall";
import { codeOf } from "../lib/supportI18n";
import { useLang } from "../ui";

const LABEL = { en: "App", am: "መተግበሪያ", om: "App" } as const;
const TITLE = { en: "Install the app", am: "መተግበሪያውን ጫን", om: "App buusi" } as const;
const GUIDE_IOS = { en: "Tap Share, then Add to Home Screen.", am: "አጋራ (Share) ይንኩ፣ ከዚያ «ወደ መነሻ ማያ ገጽ ጨምር» ይምረጡ።", om: "Share tuqi, itti aansuun Add to Home Screen filadhu." } as const;
const GUIDE_OTHER = { en: "Tap Menu ⋮, then Install app (or Add to Home screen).", am: "ምናሌ ⋮ ይንኩ፣ ከዚያ «መተግበሪያ ጫን» (ወይም «ወደ መነሻ ማያ ገጽ ጨምር») ይምረጡ።", om: "Menu ⋮ tuqi, itti aansuun Install app (yookaan Add to Home screen) filadhu." } as const;
const CLOSE = { en: "OK", am: "እሺ", om: "Tole" } as const;

/** Header "App" button. Visible whenever the site is NOT already running as an installed app. The browser install dialog opens only from a tap
 *  (the saved beforeinstallprompt event); when the browser has no dialog (iPhone, some Android browsers) the tap shows a short dismissible guide. */
export default function InstallButton() {
  const { lang } = useLang();
  const can = useSyncExternalStore(pwaStore.subscribe, pwaStore.canInstall, () => false);
  const [show, setShow] = useState(false);
  const [guide, setGuide] = useState(false);
  useEffect(() => { setShow(!isStandalone()); }, []);
  if (!show) return null;
  const code = codeOf(lang);
  const click = () => { if (can) void pwaStore.prompt(); else setGuide((v) => !v); };
  return (
    <>
      <button type="button" className="btn small" style={{ whiteSpace: "nowrap" }} title={TITLE[code]} aria-label={TITLE[code]} onClick={click}>⬇ {LABEL[code]}</button>
      {guide && (
        <div role="dialog" aria-label={TITLE[code]} style={{ position: "fixed", left: 12, right: 12, bottom: 78, zIndex: 900, padding: "10px 12px", borderRadius: 12, background: "#14110a", color: "var(--accent-gold)", border: "1px solid var(--accent-gold)", fontSize: 13, fontWeight: 700, display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
          <span>{(isIos() ? GUIDE_IOS : GUIDE_OTHER)[code]}</span>
          <button type="button" className="btn small ghost" onClick={() => setGuide(false)}>{CLOSE[code]}</button>
        </div>
      )}
    </>
  );
}
