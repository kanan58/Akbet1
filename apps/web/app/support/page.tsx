"use client";
import SupportChat from "../../src/components/support/SupportChat";
import { codeOf, tr } from "../../src/lib/supportI18n";
import { CustomerShell, LangSwitch, LoadingState, ThemeSwitch, useGuard, useLang } from "../../src/ui";

export default function SupportPage() {
  const me = useGuard(["customer"]);
  const { t, lang } = useLang();
  if (!me) return <CustomerShell><LoadingState message={t("loading")} /></CustomerShell>;
  return (
    <CustomerShell>
      <div className="top">
        <h1>{tr(codeOf(lang), "title")}</h1>
        <div className="row-wrap">
          <ThemeSwitch />
          <LangSwitch />
        </div>
      </div>
      <SupportChat lang={lang} />
    </CustomerShell>
  );
}
