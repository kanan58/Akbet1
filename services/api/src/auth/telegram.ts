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
