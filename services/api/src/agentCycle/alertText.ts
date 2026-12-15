// Telegram texts for the agent coin cycle alerts. Pure functions, plain text (no parse mode, so nothing can be injected).
export type CycleAlertKind = "warning_40k" | "locked_50k";

export interface CycleAlertInfo {
  kind: CycleAlertKind;
  agentName: string | null;
  cycleNo: number;
  cycleAccumulated: string;   // "40000.00"
  remainingTo50k: string;     // "10000.00"
  target: string;             // "50000.00"
  warningAt: string;          // "40000.00"
}

const clean = (s: string | null | undefined): string =>
  String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);

export function agentAlertText(a: CycleAlertInfo): string {
  return a.kind === "locked_50k"
    ? `🔒 AKbet: your coin cycle #${a.cycleNo} reached ${a.target} coins (${a.cycleAccumulated}). You cannot complete new customer deposits until a Super Admin settles the cycle.`
    : `⚠️ AKbet: your coin cycle #${a.cycleNo} has reached ${a.cycleAccumulated} of ${a.target} coins (warning level ${a.warningAt}). ${a.remainingTo50k} coins left before new customer deposits are locked.`;
}

export function adminAlertText(a: CycleAlertInfo): string {
  const who = clean(a.agentName) || "An agent";
  return a.kind === "locked_50k"
    ? `🔒 ${who} reached ${a.cycleAccumulated} of ${a.target} coins in cycle #${a.cycleNo} and is now locked. Settle the cycle to unlock.`
    : `⚠️ ${who} is at ${a.cycleAccumulated} of ${a.target} coins in cycle #${a.cycleNo} (${a.remainingTo50k} left before the lock).`;
}
