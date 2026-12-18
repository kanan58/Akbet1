// Rule-based intake bot for the support chat. Pure functions: no database, no network, no balances.
// It only collects and validates what the customer typed. It cannot read or change a deposit, a withdrawal or a balance.

export const CATEGORIES = ["deposit", "withdrawal", "agent_coin", "other"] as const;
export type Category = (typeof CATEGORIES)[number];
export const isCategory = (v: unknown): v is Category => (CATEGORIES as readonly unknown[]).includes(v);

export const CATEGORY_LABEL: Record<Category, string> = {
  deposit: "Deposit issue",
  withdrawal: "Withdrawal issue",
  agent_coin: "Agent coin / payment",
  other: "Other",
};

/** Quick-reply chips: one tap sends a common complaint, so a customer on 2G / EDGE types nothing. code -> English text (screens translate by code). */
export const QUICK: Record<Category, Record<string, string>> = {
  deposit: {
    paid_not_credited: "I paid but my balance did not change",
    deposit_rejected: "My deposit was rejected",
    wrong_amount: "The wrong amount was credited",
    agent_silent: "My agent is not answering",
  },
  withdrawal: {
    wd_pending_long: "My withdrawal is pending for too long",
    wd_rejected: "My withdrawal was rejected",
    wd_not_received: "It says paid but I did not receive the money",
    wd_wrong_amount: "I received the wrong amount",
  },
  agent_coin: {
    coin_request_pending: "My coin request is still pending",
    payment_method: "Problem with the agent's payment method",
    limit_question: "Question about my limit or cycle",
  },
  other: {
    account_help: "Problem with my account",
    other_issue: "Something else",
  },
};
export const quickCodes = (c: Category): string[] => Object.keys(QUICK[c]);
export const isQuickCode = (c: Category, code: unknown): code is string => typeof code === "string" && Object.prototype.hasOwnProperty.call(QUICK[c], code);

/** Which details help staff most; the bot asks for these. Both are optional ("I don't have it" is always possible). */
export const ASKS: Record<Category, { reference: boolean; amount: boolean }> = {
  deposit: { reference: true, amount: true },
  withdrawal: { reference: true, amount: true },
  agent_coin: { reference: true, amount: true },
  other: { reference: false, amount: false },
};

export const MAX_SUMMARY = 500;
export const MAX_MESSAGE = 1000;

/** Trim, drop control characters, normalise line breaks, cap the length. */
export function cleanText(v: unknown, max: number): string {
  return String(v ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

/** Transaction reference: letters and digits only, upper-case, 4-64 chars. Same normalisation as deposit_requests.bank_tx_ref. */
export function normalizeReference(v: unknown): string | null {
  const s = String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return s.length >= 4 && s.length <= 64 ? s : null;
}

/** Positive amount with at most two decimals, up to 100,000,000. */
export function parseAmount(v: unknown): number | null {
  const s = String(v ?? "").trim().replace(/,/g, "");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 && n <= 100_000_000 ? n : null;
}

export interface Intake { category: Category; reference: string | null; amount: number | null; quickCode: string | null; summary: string }
export type IntakeResult = { ok: true; value: Intake } | { ok: false; error: string };
const blank = (v: unknown) => v === undefined || v === null || String(v).trim() === "";

/** Validate what the customer entered in the guided intake. Nothing here is trusted from the client except the raw text. */
export function validateIntake(raw: { category?: unknown; reference?: unknown; amount?: unknown; quickCode?: unknown; summary?: unknown }): IntakeResult {
  if (!isCategory(raw.category)) return { ok: false, error: "bad_category" };
  const category = raw.category;
  let quickCode: string | null = null;
  if (!blank(raw.quickCode)) {
    if (!isQuickCode(category, raw.quickCode)) return { ok: false, error: "bad_quick_code" };
    quickCode = raw.quickCode;
  }
  let reference: string | null = null;
  if (!blank(raw.reference)) {
    reference = normalizeReference(raw.reference);
    if (!reference) return { ok: false, error: "bad_reference" };
  }
  let amount: number | null = null;
  if (!blank(raw.amount)) {
    amount = parseAmount(raw.amount);
    if (amount === null) return { ok: false, error: "bad_amount" };
  }
  let summary = cleanText(raw.summary, MAX_SUMMARY);
  if (!summary && quickCode) summary = QUICK[category][quickCode]!;
  if (!summary) return { ok: false, error: "summary_required" };
  return { ok: true, value: { category, reference, amount, quickCode, summary } };
}

/** The customer's side of the intake as one readable message (built here, never taken from the client). */
export function intakeBody(i: Intake): string {
  const lines = [`Category: ${CATEGORY_LABEL[i.category]}`];
  if (i.reference) lines.push(`Reference: ${i.reference}`);
  if (i.amount !== null) lines.push(`Amount: ${i.amount}`);
  lines.push(`Details: ${i.summary}`);
  return lines.join("\n").slice(0, MAX_MESSAGE);
}

/** Scripted bot lines. `key` lets each screen show them in the viewer's language; `text` is the English fallback stored in the thread. */
export interface BotLine { key: string; text: string }
export const GREET: BotLine = { key: "greet", text: "Hi! I'm the AKbet support assistant. What do you need help with?" };
export const SAFETY: BotLine = { key: "safety", text: "Staff will never ask for your password, PIN or one-time code. Never share them." };
export const REOPENED: BotLine = { key: "reopened", text: "Ticket reopened." };

export function tipFor(c: Category): BotLine | null {
  switch (c) {
    case "deposit": return { key: "tip_deposit", text: "Tip: keep your payment receipt or screenshot and the transaction ID ready. Your agent confirms deposits after checking the payment." };
    case "withdrawal": return { key: "tip_withdrawal", text: "Tip: Account > History shows whether your withdrawal is pending, paid or rejected." };
    case "agent_coin": return { key: "tip_agent_coin", text: "Agent coin and payment questions are answered by your agent or the support team." };
    default: return null;
  }
}
export function queuedLine(ticketId: number, hasAgent: boolean): BotLine {
  return hasAgent
    ? { key: "queued_agent", text: `Thanks! Ticket #${ticketId} is with your agent. You can add more details here.` }
    : { key: "queued", text: `Thanks! Ticket #${ticketId} is in the support queue. You can add more details here.` };
}
export const STATUS_TEXT: Record<string, string> = { OPEN: "Open", IN_REVIEW: "In review", RESOLVED: "Resolved", ESCALATED: "Escalated to the support team" };
export function statusLine(status: string): BotLine {
  return { key: `status_${status.toLowerCase()}`, text: `Ticket status: ${STATUS_TEXT[status] ?? status}` };
}
