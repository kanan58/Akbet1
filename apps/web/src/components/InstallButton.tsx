"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { isIos, isMobile, isStandalone, pwaStore } from "../lib/pwaInstall";
import { codeOf } from "../lib/supportI18n";
import { useLang } from "../ui";

const LABEL = { en: "Get App", am: "መተግበሪያ", om: "App Buusi" } as const;
const HINT_IOS = { en: "Tap Share, then Add to Home Screen.", am: "አጋራ የሚለውን ይንኩ፣ ከዚያ ወደ መነሻ ማያ ገጽ ጨምር።", om: "Share tuqi, itti aansuun Add to Home Screen filadhu." } as const;
const HINT_OTHER = { en: "Open the browser menu (⋮) and tap Install app or Add to Home screen.", am: "የአሳሹን ምናሌ (⋮) ከፍተው «መተግበሪያ ጫን» ወይም «ወደ መነሻ ማያ ገጽ ጨምር» ይንኩ።", om: "Menu biraawuzara (⋮) bantuun Install app yookaan Add to Home screen tuqi." } as const;
const CLOSE = { en: "OK", am: "እሺ", om: "Tole" } as const;

/** Header button on phones. One tap opens the browser's install dialog when it is available; otherwise it shows a one-line how-to
 *  (iPhone and some Android browsers never offer the dialog). Hidden on desktop and when the app is already installed. Nothing opens on its own. */
export default function InstallButton() {
  const { lang } = useLang();
  const can = useSyncExternalStore(pwaStore.subscribe, pwaStore.canInstall, () => false);
  const [ok, setOk] = useState(false);
  const [hint, setHint] = useState(false);
  useEffect(() => { setOk(isMobile() && !isStandalone()); }, []);
  if (!ok) return null;
  const code = codeOf(lang);
  const click = () => { if (can) void pwaStore.prompt(); else setHint((v) => !v); };
  return (
    <>
      <button type="button" className="btn small" style={{ whiteSpace: "nowrap" }} onClick={click}>⬇ {LABEL[code]}</button>
      {hint && (
        <div role="status" style={{ position: "fixed", left: 12, right: 12, bottom: 78, zIndex: 900, padding: "10px 12px", borderRadius: 12, background: "#14110a", color: "var(--accent-gold)", border: "1px solid var(--accent-gold)", fontSize: 13, fontWeight: 700, display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
          <span>{(isIos() ? HINT_IOS : HINT_OTHER)[code]}</span>
          <button type="button" className="btn small ghost" onClick={() => setHint(false)}>{CLOSE[code]}</button>
        </div>
      )}
    </>
  );
}
