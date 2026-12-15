// AK Prompt / Invite Code, client side. The server decides (services/api/src/auth/promptCode.ts); this only helps people type it.
// Format: "AK" + 7 digits, e.g. AK1243575.
export const PROMPT_CODE_RE = /^AK\d{7}$/;

/** What the person typed -> canonical form (upper case, no spaces or hyphens). */
export const normalizePromptCode = (raw: string): string => (raw ?? "").replace(/[\s-]+/g, "").toUpperCase();

/** null = fine, otherwise why the code cannot be sent. */
export function promptCodeProblem(raw: string): "required" | "invalid" | null {
  const c = normalizePromptCode(raw);
  if (!c) return "required";
  return PROMPT_CODE_RE.test(c) ? null : "invalid";
}
