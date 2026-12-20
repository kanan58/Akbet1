"use client";
import { type ReactNode, useEffect, useSyncExternalStore } from "react";

export type AccentTone = "emerald" | "gold" | "cyan" | "coral" | "violet" | "neutral";

const TONE_FOR_STATUS: Record<string, AccentTone> = {
  approved: "emerald",
  paid: "emerald",
  won: "emerald",
  active: "emerald",
  AUTO_APPROVED: "emerald",
  MANUAL_APPROVED: "emerald",
  SMS_MATCHED: "cyan",
  SMS_MATCHED_OVER_CAP: "gold",
  NEEDS_MANUAL_CHECK: "gold",
  pending: "gold",
  push: "gold",
  void: "gold",
  cancelled: "neutral",
  rejected: "coral",
  REJECTED: "coral",
  lost: "coral",
  frozen: "coral",
  DUPLICATE_BLOCKED: "coral",
  SIMULATED: "violet",
  agent: "cyan",
  sub_admin: "cyan",
  super_admin: "violet",
};

export function toneForStatus(status: string): AccentTone {
  return TONE_FOR_STATUS[status] ?? "neutral";
}

export function StatusBadge({
  label,
  status,
  tone,
}: {
  label?: string;
  status?: string;
  tone?: AccentTone;
}) {
  const resolvedTone = tone ?? (status ? toneForStatus(status) : "neutral");
  const cls = resolvedTone === "neutral" ? "badge" : `badge ${resolvedTone}`;
  return <span className={cls}>{label ?? status ?? ""}</span>;
}

export function StatusNotice({
  tone = "cyan",
  message,
  badge,
  action,
}: {
  tone?: AccentTone;
  message: string;
  badge?: string;
  action?: ReactNode;
}) {
  const cls = tone === "neutral" ? "notice" : `notice notice-${tone}`;
  const textCls = tone === "emerald" ? "ok" : tone === "coral" ? "err" : "";
  return (
    <div className={cls} role={tone === "coral" ? "alert" : "status"}>
      <div className="row-wrap" style={{ justifyContent: "space-between" }}>
        <span className={textCls} style={{ fontWeight: 600 }}>{message}</span>
        {badge && <StatusBadge label={badge} tone={tone} />}
      </div>
      {action && <div style={{ marginTop: 8 }}>{action}</div>}
    </div>
  );
}

export function FormField({
  label,
  htmlFor,
  hint,
  error,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="form-field">
      <label className="field-label" htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-err">{error}</span>}
    </div>
  );
}

export const DEPOSIT_PRESETS = [100, 250, 500, 1000, 2500, 5000] as const;

export function AmountPresets({
  presets = DEPOSIT_PRESETS,
  value,
  onSelect,
  maxValue,
  maxLabel = "Max",
  disabled = false,
}: {
  presets?: readonly number[];
  value: number;
  onSelect: (amount: number) => void;
  maxValue?: number;
  maxLabel?: string;
  disabled?: boolean;
}) {
  const showMax = typeof maxValue === "number" && maxValue > 0;
  return (
    <div className="preset-grid" role="group" aria-label="Quick amounts">
      {presets.map((p) => (
        <button
          key={p}
          type="button"
          className={"chip tabular" + (value === p ? " on" : "")}
          disabled={disabled}
          onClick={() => onSelect(p)}
        >
          {p.toLocaleString("en-US")}
        </button>
      ))}
      {showMax && (
        <button
          type="button"
          className={"chip max tabular" + (Math.abs(value - maxValue) < 0.01 ? " on" : "")}
          disabled={disabled}
          onClick={() => onSelect(Math.floor(maxValue * 100) / 100)}
        >
          {maxLabel}
        </button>
      )}
    </div>
  );
}

export function EmptyState({ message, action }: { message: string; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <p style={{ margin: 0 }}>{message}</p>
      {action && <div style={{ marginTop: 10 }}>{action}</div>}
    </div>
  );
}

export function LoadingState({ message = "Loading..." }: { message?: string }) {
  return <p className="muted" role="status" style={{ padding: "8px 0" }}>{message}</p>;
}

export type ThemeMode = "dark" | "light";
let themeMode: ThemeMode = "dark";
const themeSubs = new Set<() => void>();

function applyTheme(next: ThemeMode) {
  themeMode = next;
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = next;
  }
  try { localStorage.setItem("ak_theme", next); } catch {}
  themeSubs.forEach((cb) => cb());
}

export function useTheme() {
  const theme = useSyncExternalStore(
    (cb) => { themeSubs.add(cb); return () => themeSubs.delete(cb); },
    () => themeMode,
    () => "dark" as ThemeMode,
  );
  useEffect(() => {
    try {
      const saved = localStorage.getItem("ak_theme");
      if (saved === "light" || saved === "dark") {
        if (saved !== themeMode) applyTheme(saved);
        else document.documentElement.dataset.theme = saved;
      } else if (window.matchMedia?.("(prefers-color-scheme: light)").matches) {
        applyTheme("light");
      }
    } catch {}
  }, []);
  return {
    theme,
    toggle: () => applyTheme(theme === "dark" ? "light" : "dark"),
  };
}

export function NavIcon({
  name,
  size = 18,
}: {
  name: "home" | "sports" | "games" | "wallet" | "history" | "chat" | "sun" | "moon" | "copy" | "check";
  size?: number;
}) {
  const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true as const };
  switch (name) {
    case "home":
      return <svg {...common}><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" /></svg>;
    case "sports":
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="m12 7 3 2.2-1.1 3.6h-3.8L9 9.2zM12 3v4m7.5 3-4.5.8M17.5 19l-2.6-3.2M6.5 19l2.6-3.2M4.5 10l4.5.8" /></svg>;
    case "games":
      return <svg {...common}><rect x="2" y="6" width="20" height="12" rx="4" /><path d="M6 12h4M8 10v4M15.5 11h.01M18 13h.01" /></svg>;
    case "wallet":
      return <svg {...common}><rect x="2" y="5" width="20" height="14" rx="3" /><path d="M16 12h6M2 9h20" /></svg>;
    case "history":
      return <svg {...common}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></svg>;
    case "chat":
      return <svg {...common}><path d="M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-5.4A8 8 0 1 1 21 12z" /><path d="M8 11h8M8 14.5h5" /></svg>;
    case "sun":
      return <svg {...common}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>;
    case "moon":
      return <svg {...common}><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>;
    case "copy":
      return <svg {...common}><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>;
    case "check":
      return <svg {...common}><path d="M20 6 9 17l-5-5" /></svg>;
  }
}

export function ThemeSwitch() {
  const { theme, toggle } = useTheme();
  return (
    <button
      type="button"
      className="btn small ghost"
      onClick={toggle}
      aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      title={theme === "dark" ? "Light theme" : "Dark theme"}
    >
      <NavIcon name={theme === "dark" ? "sun" : "moon"} size={15} />
    </button>
  );
}
