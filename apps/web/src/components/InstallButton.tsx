"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { isAndroid, isStandalone, pwaStore } from "../lib/pwaInstall";
import { codeOf } from "../lib/supportI18n";
import { useLang } from "../ui";

const LABEL = { en: "Get App", am: "መተግበሪያ", om: "App Buusi" } as const;
const HINT = { en: "Install AKbet on your phone", am: "AKbet ን በስልክዎ ላይ ይጫኑ", om: "AKbet bilbila keessan irratti buusaa" } as const;

/** Compact header button. Shown only on Android, only when the browser says the app is installable, and never when already installed. */
export default function InstallButton() {
  const { lang } = useLang();
  const can = useSyncExternalStore(pwaStore.subscribe, pwaStore.canInstall, () => false);
  const [ok, setOk] = useState(false);
  useEffect(() => { setOk(isAndroid() && !isStandalone()); }, []);
  if (!ok || !can) return null;
  const code = codeOf(lang);
  return (
    <button type="button" className="btn small" style={{ whiteSpace: "nowrap" }} title={HINT[code]} aria-label={HINT[code]} onClick={() => void pwaStore.prompt()}>
      ⬇ {LABEL[code]}
    </button>
  );
}
