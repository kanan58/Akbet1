"use client";
import { useEffect, useState } from "react";
import { api } from "../../src/lib/firebase";
import {
  AmountPresets,
  CustomerShell,
  FormField,
  LangSwitch,
  LoadingState,
  StatusNotice,
  ThemeSwitch,
  fmt,
  post,
  put,
  useGuard,
  useLang,
} from "../../src/ui";

const L = {
  en: {
    intro: "Betting should be fun, never a way to make money or solve problems. If it stops being fun, take a break.",
    dailyLimit: "Daily deposit limit",
    now: "Current",
    noLimit: "No limit",
    pendingLimit: "New limit",
    starts: "starts",
    ruleNote: "Lowering a limit works immediately. Raising it takes 24 hours.",
    saveLimit: "Save limit",
    removeLimit: "Remove limit",
    limitSaved: "Limit saved",
    limitRemoved: "Limit removed",
    breakTitle: "Take a break",
    breakDesc: "Betting and deposits stop for the time you choose. You cannot end a break early. You can still withdraw your coins.",
    breakEnds: "Your break ends",
    breakStarted: "Break started",
    confirmBreak: "Stop betting for",
    cannotUndo: "You cannot undo this.",
    help: "Need to talk to someone? Tell a person you trust, or your agent, that you want to stop.",
    days: [[1, "1 day"], [7, "7 days"], [30, "30 days"], [90, "90 days"], [180, "6 months"], [365, "1 year"]] as const,
  },
  am: {
    intro: "ውርርድ ለመዝናናት ብቻ መሆን አለበት። አስደሳች ካልሆነ እረፍት ይውሰዱ።",
    dailyLimit: "ዕለታዊ የተቀማጭ ገደብ",
    now: "የአሁኑ",
    noLimit: "ገደብ የለም",
    pendingLimit: "አዲስ ገደብ",
    starts: "ይጀምራል",
    ruleNote: "ገደብ መቀነስ ወዲያውኑ ይሰራል። መጨመር 24 ሰዓት ይወስዳል።",
    saveLimit: "ገደብ አስቀምጥ",
    removeLimit: "ገደብ አንሳ",
    limitSaved: "ገደቡ ተቀምጧል",
    limitRemoved: "ገደቡ ተነስቷል",
    breakTitle: "እረፍት ይውሰዱ",
    breakDesc: "ለመረጡት ጊዜ ውርርድ እና ገንዘብ ማስገባት ይቆማል። እረፍቱን ቀድመው ማቋረጥ አይችሉም። ገንዘብ ማውጣት ግን ይችላሉ።",
    breakEnds: "እረፍትዎ የሚያበቃው",
    breakStarted: "እረፍት ተጀምሯል",
    confirmBreak: "ውርርድ ይቁም ለ",
    cannotUndo: "ይህን መመለስ አይችሉም።",
    help: "መነጋገር ይፈልጋሉ? ማቆም እንደሚፈልጉ ለሚያምኑት ሰው ወይም ለወኪልዎ ይንገሩ።",
    days: [[1, "1 ቀን"], [7, "7 ቀን"], [30, "30 ቀን"], [90, "90 ቀን"], [180, "6 ወር"], [365, "1 ዓመት"]] as const,
  },
};

export default function Responsible() {
  const me = useGuard(["customer"]);
  const { t, lang } = useLang();
  const l = L[lang];
  const [st, setSt] = useState<any>(null);
  const [limit, setLimit] = useState(500);
  const [confirmDays, setConfirmDays] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const load = () => api("/rg/status").then(setSt).catch(() => {});
  useEffect(() => { if (me) load(); }, [me]);

  const run = async (fn: () => Promise<any>, ok: string) => {
    try {
      setMsg(null);
      const r = await fn();
      setMsg({ ok: true, t: r?.note ?? ok });
      load();
    } catch (e: any) {
      setMsg({ ok: false, t: e.message });
    }
  };
  if (!me || !st) return <CustomerShell><LoadingState message={t("loading")} /></CustomerShell>;

  return (
    <CustomerShell>
      <div className="top">
        <h1 style={{ marginBottom: 0 }}>{t("responsible")}</h1>
        <div className="row-wrap">
          <ThemeSwitch />
          <LangSwitch />
        </div>
      </div>
      <p className="muted">{l.intro}</p>
      {msg && <StatusNotice tone={msg.ok ? "emerald" : "coral"} message={msg.t} />}

      <div className="card">
        <FormField
          label={l.dailyLimit}
          htmlFor="rg-limit"
          hint={`${l.now}: ${st.depositLimit ? fmt(st.depositLimit) : l.noLimit}. ${st.pendingDepositLimit ? `${l.pendingLimit} (${st.pendingDepositLimit.value ? fmt(st.pendingDepositLimit.value) : l.noLimit}) ${l.starts} ${new Date(st.pendingDepositLimit.at).toLocaleString()}. ` : ""}${l.ruleNote}`}
        >
          <AmountPresets presets={[250, 500, 1000, 2500, 5000]} value={limit} onSelect={setLimit} />
          <input id="rg-limit" className="input tabular" type="number" value={limit} onChange={(e) => setLimit(Number(e.target.value))} />
        </FormField>
        <div className="grid2">
          <button type="button" className="btn emerald" onClick={() => run(() => put("/rg/deposit-limit", { limit }), l.limitSaved)}>{l.saveLimit}</button>
          <button type="button" className="btn ghost" onClick={() => run(() => put("/rg/deposit-limit", { limit: null }), l.limitRemoved)}>{l.removeLimit}</button>
        </div>
      </div>

      <div className="card">
        <b>{l.breakTitle}</b>
        <p className="muted">
          {l.breakDesc}
          {st.excludedUntil ? ` ${l.breakEnds} ${new Date(st.excludedUntil).toDateString()}.` : ""}
        </p>
        <div className="grid3">
          {l.days.map(([d, label]) => (
            <button
              key={d}
              type="button"
              className={"btn ghost" + (confirmDays === d ? " coral" : "")}
              onClick={() => setConfirmDays(d)}
            >
              {label}
            </button>
          ))}
        </div>
        {confirmDays !== null && (
          <div className="inline-panel">
            <p className="muted" style={{ marginTop: 0 }}>
              {l.confirmBreak} {l.days.find(([d]) => d === confirmDays)?.[1]}? {l.cannotUndo}
            </p>
            <div className="grid2">
              <button
                type="button"
                className="btn coral small"
                onClick={() => {
                  const days = confirmDays;
                  setConfirmDays(null);
                  run(() => post("/rg/self-exclude", { days }), l.breakStarted);
                }}
              >
                {t("confirm")}
              </button>
              <button type="button" className="btn ghost small" onClick={() => setConfirmDays(null)}>{t("cancel")}</button>
            </div>
          </div>
        )}
      </div>
      <p className="muted">{l.help}</p>
    </CustomerShell>
  );
}
