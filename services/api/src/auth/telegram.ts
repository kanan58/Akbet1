// Minimal Telegram Bot API client (no dependency, Node 22 fetch).
//   TELEGRAM_BOT_TOKEN       from @BotFather
//   TELEGRAM_BOT_USERNAME    the bot's username, with or without the @
//   TELEGRAM_WEBHOOK_SECRET  random string you also give to setWebhook as secret_token
const API = "https://api.telegram.org";

export const botUsername = (): string | null => process.env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "") || null;
// Tolerates a token pasted with spaces, line breaks or a leading "HTTP API:" label (easy to do from a phone).
export const botToken = (): string | null => {
  const raw = (process.env.TELEGRAM_BOT_TOKEN ?? "").replace(/\s+/g, "");
  return /\d{6,}:[A-Za-z0-9_-]{30,}/.exec(raw)?.[0] ?? null;
};
export const telegramConfigured = (): boolean => !!botToken() && !!botUsername();

// Telegram only accepts a secret_token of 1-256 characters from A-Z a-z 0-9 _ -
export const webhookSecretValid = (s: string | null | undefined): boolean => /^[A-Za-z0-9_-]{1,256}$/.test((s ?? "").trim());

// Strips anything shaped like a bot token before text reaches a log line.
export const redactToken = (text: string): string => String(text ?? "").replace(/\d{6,}:[A-Za-z0-9_-]{30,}/g, "[redacted]");

// Turns a setWebhook failure into one actionable log sentence. Never includes the token or the secret.
export function explainSetWebhookFailure(status: number, description: string): string {
  const d = redactToken(description).slice(0, 120);
  if (status === 401)
    return "Telegram rejected the bot token (401 Unauthorized). TELEGRAM_BOT_TOKEN on this server is wrong, revoked or belongs to another bot. "
      + "Copy the current token from @BotFather (/mybots > your bot > API Token) into the Render environment and redeploy. "
      + "The API keeps running; Telegram sign-up stays unavailable until this is fixed.";
  if (status === 404)
    return "Telegram answered 404: the bot token is malformed or the bot was deleted. Check TELEGRAM_BOT_TOKEN in the Render environment.";
  if (status === 429)
    return `Telegram is rate-limiting setWebhook (429). It is retried on the next start. ${d}`.trim();
  if (status === 400)
    return `Telegram refused the webhook settings (400): the public URL must be https and secret_token may only use A-Z a-z 0-9 _ - (1-256 chars). ${d}`.trim();
  return `Telegram setWebhook failed (HTTP ${status}). ${d}`.trim();
}

// start parameter rules: up to 64 characters of A-Z a-z 0-9 _ -  (a UUID fits)
export const deepLink = (token: string): string => `https://t.me/${botUsername()}?start=${token}`;

// Returns true when Telegram accepted the message. Never logs the message text (it can hold a code) or the bot token.
export async function tgSend(chatId: string | number, text: string, extra: Record<string, unknown> = {}): Promise<boolean> {
  const token = botToken();
  if (!token) return false;
  try {
    const r = await fetch(`${API}/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, ...extra }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) {
      console.warn(JSON.stringify({ severity: "WARNING", message: "Telegram sendMessage failed", status: r.status }));
      return false;
    }
    return true;
  } catch (e: any) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "Telegram sendMessage error", detail: String(e?.name ?? e).slice(0, 80) }));
    return false;
  }
}

export const otpText = (otp: string, purpose: "register" | "reset_password"): string =>
  `${purpose === "register" ? "Your AKbet verification code" : "Your AKbet password reset code"} is ${otp}.\nIt expires in 10 minutes. Never share it with anyone.`;
