import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { pool, withTx } from "../lib/db.js";
import { withDbRetry } from "../db.js";
import { toE164 } from "./identity.js";
import { OTP_TTL_MS, hashOtp, newOtp, type Challenge } from "./otp.js";
import { botToken, otpText, tgSend } from "./telegram.js";

// Telegram bot webhook for phone sign-up. Mounted in index.ts BEFORE App Check and authenticate (Telegram sends neither).
//   POST /telegram/webhook   protected by X-Telegram-Bot-Api-Secret-Token == TELEGRAM_WEBHOOK_SECRET
//
// Flow (the challenge is created by POST /auth/register/start with method "telegram"):
//   1. The person opens https://t.me/<bot>?start=<challengeId>  -> the bot binds that Telegram user to the challenge
//      and shows a "Share my phone number" (request_contact) keyboard.
//   2. They share THEIR OWN contact (contact.user_id === from.id), the phone matches the typed one (E.164),
//      so the challenge is marked phone_confirmed_at and a 6-digit code is sent here (only its hash is stored).
//   3. /resend (or sharing the contact again) sends a fresh code, at most MAX_RESENDS times, RESEND_COOLDOWN_MS apart.
//   4. The website posts the code to /auth/register/verify.
export const telegramWebhookRouter = Router();

export const MAX_RESENDS = 3;
const RESEND_COOLDOWN_MS = 30_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SHARE_KEYBOARD = {
  reply_markup: {
    keyboard: [[{ text: "📱 Share my phone number", request_contact: true }]],
    resize_keyboard: true,
    one_time_keyboard: true,
    is_persistent: true,
  },
};
const REMOVE_KEYBOARD = { reply_markup: { remove_keyboard: true } };

const MSG = {
  noLink: "To sign up, start on the AKbet website and tap “Continue with Telegram”. That opens this chat with your sign-up link.",
  expired: "This sign-up link has expired or was already used. Start again on the AKbet website.",
  otherUser: "This sign-up link was opened from another Telegram account. Start again on the AKbet website.",
  linked: "This Telegram account is already linked to an AKbet account. Log in on the website, or reset your password there.",
  share: "Tap “Share my phone number” below to confirm the phone number you entered on the website.",
  notOwn: "Please share your own phone number with the button below, not someone else’s contact.",
  mismatch: "This Telegram account’s phone number does not match the number you entered on the website. Start again on the website with the number of this Telegram account.",
  noOpen: "There is no sign-up waiting for this Telegram account. Start on the AKbet website.",
  resendMax: `You already asked for ${MAX_RESENDS} new codes. Start again on the AKbet website to get another one.`,
  wait: "Please wait a few seconds before asking for another code.",
  sendFail: "We could not send your code just now. Send /resend in a moment.",
};

// ---------------------------------------------------------------- helpers
function secretOk(req: Request): boolean {
  const want = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  const got = req.header("x-telegram-bot-api-secret-token") ?? "";
  if (!want) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Telegram gives contact.phone_number as digits, with or without "+". Ethiopian numbers go through the same rule as the
// website (toE164); anything else becomes plain E.164 so a foreign number is compared, and simply does not match.
export function contactToE164(raw: string): string | null {
  const et = toE164(raw);
  if (et) return et;
  const digits = String(raw ?? "").replace(/\D/g, "").replace(/^00/, "");
  return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : null;
}

type Msg = {
  message_id: number;
  chat: { id: number; type: string };
  from?: { id: number; is_bot?: boolean };
  text?: string;
  contact?: { phone_number: string; user_id?: number };
};

const resendsOf = (ch: Challenge): number => Number(ch.payload?.resends ?? 0) || 0;
const lastSentOf = (ch: Challenge): number => Number(ch.payload?.lastOtpAt ?? 0) || 0;

// Issues a fresh code on a locked, confirmed challenge: stores only the hash, resets attempts, restarts the 10-minute clock.
async function issueCode(chatId: number, challengeId: string, resends: number): Promise<void> {
  const otp = newOtp();
  await withDbRetry(() => pool.query(
    `update otp_challenges
        set otp_hash = $2, attempts_used = 0,
            expires_at = now() + make_interval(secs => $3::double precision),
            payload = payload || jsonb_build_object('resends', $4::int, 'lastOtpAt', $5::bigint)
      where id = $1 and consumed_at is null`,
    [challengeId, hashOtp(challengeId, otp), OTP_TTL_MS / 1000, resends, Date.now()]));
  const sent = await tgSend(chatId, otpText(otp, "register"), REMOVE_KEYBOARD);
  if (!sent) await tgSend(chatId, MSG.sendFail);
}

// ---------------------------------------------------------------- /start <token>
async function onStart(msg: Msg, token: string): Promise<void> {
  const chatId = msg.chat.id;
  const tgUser = String(msg.from!.id);
  if (!UUID_RE.test(token)) { await tgSend(chatId, MSG.noLink); return; }

  const linked = await withDbRetry(() => pool.query("select 1 from users where telegram_user_id = $1", [tgUser]));
  if (linked.rowCount) { await tgSend(chatId, MSG.linked, REMOVE_KEYBOARD); return; }

  const outcome = await withTx(async (c) => {
    const r = await c.query(
      `select *, (expires_at > now()) as live from otp_challenges
        where id = $1 and purpose = 'register' and channel = 'telegram' for update`, [token]);
    const ch = r.rows[0] as (Challenge & { live: boolean }) | undefined;
    if (!ch || ch.consumed_at || !ch.live) return "expired";
    if (ch.telegram_user_id && ch.telegram_user_id !== tgUser) return "other";
    // A Telegram account may hold only one open sign-up: close its other open telegram challenges.
    await c.query(
      `update otp_challenges set consumed_at = now()
        where telegram_user_id = $1 and id <> $2 and consumed_at is null and purpose = 'register'`, [tgUser, token]);
    await c.query("update otp_challenges set telegram_user_id = $2, telegram_chat_id = $3 where id = $1",
      [token, tgUser, String(chatId)]);
    return ch.phone_confirmed_at ? "confirmed" : "bound";
  });

  if (outcome === "expired") await tgSend(chatId, MSG.expired, REMOVE_KEYBOARD);
  else if (outcome === "other") await tgSend(chatId, MSG.otherUser, REMOVE_KEYBOARD);
  else if (outcome === "confirmed") await tgSend(chatId, "Your phone is already confirmed. Send /resend if you need a new code.", REMOVE_KEYBOARD);
  else await tgSend(chatId, MSG.share, SHARE_KEYBOARD);
}

// The newest open sign-up bound to this Telegram user, locked.
async function lockOpenChallenge(c: Pick<import("pg").PoolClient, "query">, tgUser: string) {
  const r = await c.query(
    `select * from otp_challenges
      where telegram_user_id = $1 and purpose = 'register' and channel = 'telegram'
        and consumed_at is null and expires_at > now()
      order by created_at desc limit 1 for update`, [tgUser]);
  return r.rows[0] as Challenge | undefined;
}

// ---------------------------------------------------------------- contact shared
async function onContact(msg: Msg): Promise<void> {
  const chatId = msg.chat.id;
  const fromId = msg.from!.id;
  const contact = msg.contact!;
  // Only the person's OWN contact proves the phone: a forwarded/other contact has a different (or no) user_id.
  if (contact.user_id !== fromId) { await tgSend(chatId, MSG.notOwn, SHARE_KEYBOARD); return; }

  const phone = contactToE164(contact.phone_number);
  const tgUser = String(fromId);

  type R = { kind: "none" | "mismatch" | "max" | "wait" } | { kind: "send"; id: string; resends: number };
  const r: R = await withTx(async (c) => {
    const ch = await lockOpenChallenge(c, tgUser);
    if (!ch) return { kind: "none" };
    if (!phone || phone !== ch.target_phone_e164) {
      await c.query("update otp_challenges set consumed_at = now() where id = $1", [ch.id]);   // wrong number: this link is spent
      return { kind: "mismatch" };
    }
    if (!ch.phone_confirmed_at) {
      await c.query("update otp_challenges set phone_confirmed_at = now(), telegram_chat_id = $2 where id = $1", [ch.id, String(chatId)]);
      return { kind: "send", id: ch.id, resends: 0 };
    }
    // Already confirmed: sharing again counts as a resend.
    if (resendsOf(ch) >= MAX_RESENDS) return { kind: "max" };
    if (Date.now() - lastSentOf(ch) < RESEND_COOLDOWN_MS) return { kind: "wait" };
    return { kind: "send", id: ch.id, resends: resendsOf(ch) + 1 };
  });

  if (r.kind === "send") await issueCode(chatId, r.id, r.resends);
  else if (r.kind === "mismatch") await tgSend(chatId, MSG.mismatch, REMOVE_KEYBOARD);
  else if (r.kind === "max") await tgSend(chatId, MSG.resendMax, REMOVE_KEYBOARD);
  else if (r.kind === "wait") await tgSend(chatId, MSG.wait);
  else await tgSend(chatId, MSG.noOpen, REMOVE_KEYBOARD);
}

// ---------------------------------------------------------------- /resend
async function onResend(msg: Msg): Promise<void> {
  const chatId = msg.chat.id;
  const tgUser = String(msg.from!.id);
  type R = { kind: "none" | "share" | "max" | "wait" } | { kind: "send"; id: string; resends: number };
  const r: R = await withTx(async (c) => {
    const ch = await lockOpenChallenge(c, tgUser);
    if (!ch) return { kind: "none" };
    if (!ch.phone_confirmed_at) return { kind: "share" };
    if (resendsOf(ch) >= MAX_RESENDS) return { kind: "max" };
    if (Date.now() - lastSentOf(ch) < RESEND_COOLDOWN_MS) return { kind: "wait" };
    return { kind: "send", id: ch.id, resends: resendsOf(ch) + 1 };
  });
  if (r.kind === "send") await issueCode(chatId, r.id, r.resends);
  else if (r.kind === "share") await tgSend(chatId, MSG.share, SHARE_KEYBOARD);
  else if (r.kind === "max") await tgSend(chatId, MSG.resendMax, REMOVE_KEYBOARD);
  else if (r.kind === "wait") await tgSend(chatId, MSG.wait);
  else await tgSend(chatId, MSG.noOpen, REMOVE_KEYBOARD);
}

// ---------------------------------------------------------------- route
const webhookHandler = async (req: Request, res: Response) => {
  if (!process.env.TELEGRAM_WEBHOOK_SECRET?.trim()) return res.status(503).json({ error: "Telegram webhook not configured" });
  if (!secretOk(req)) return res.status(401).json({ error: "Unauthorized" });

  // Always answer 200 once authenticated: Telegram re-sends any update that gets a non-2xx, which would repeat codes.
  const msg: Msg | undefined = req.body?.message;
  try {
    if (msg && msg.chat?.type === "private" && msg.from && !msg.from.is_bot) {
      const text = (msg.text ?? "").trim();
      const start = /^\/start(?:@\w+)?(?:\s+(\S+))?$/.exec(text);
      if (msg.contact) await onContact(msg);
      else if (start) start[1] ? await onStart(msg, start[1]) : await tgSend(msg.chat.id, MSG.noLink);
      else if (/^\/resend(?:@\w+)?$/.test(text)) await onResend(msg);
      else await tgSend(msg.chat.id, "Send /resend for a new code, or start sign-up on the AKbet website.");
    }
  } catch (e: any) {
    console.error(JSON.stringify({ severity: "ERROR", message: "Telegram webhook update failed", detail: String(e?.message ?? e).slice(0, 200) }));
  }
  res.json({ ok: true });
};
// The router is mounted at /telegram and ensureTelegramWebhook() registers /telegram/webhook, so answer both paths.
telegramWebhookRouter.post("/", webhookHandler);
telegramWebhookRouter.post("/webhook", webhookHandler);

// Registers the webhook with Telegram on every start, so nobody has to open setWebhook links by hand.
// Needs TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET. The public address comes from PUBLIC_API_URL, else Render's RENDER_EXTERNAL_URL.
// Never logs the token or the secret.
// Outcome of the last setWebhook attempt (no secrets), shown by GET /telegram/status.
export const telegramRegistration: { ok: boolean | null; status: number | null; description: string; at: string | null; baseHost: string | null } =
  { ok: null, status: null, description: "not run yet", at: null, baseHost: null };

export async function ensureTelegramWebhook(): Promise<void> {
  const token = botToken();
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  const base = (process.env.PUBLIC_API_URL?.trim() || process.env.RENDER_EXTERNAL_URL?.trim() || "").replace(/\/+$/, "");
  if (!token || !secret || !base) {
    telegramRegistration.description = `skipped, missing: ${[!token && "TELEGRAM_BOT_TOKEN", !secret && "TELEGRAM_WEBHOOK_SECRET", !base && "PUBLIC_API_URL/RENDER_EXTERNAL_URL"].filter(Boolean).join(", ")}`;
    telegramRegistration.at = new Date().toISOString();
    console.warn(JSON.stringify({ severity: "WARNING", message: "Telegram webhook not registered: set TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and PUBLIC_API_URL" }));
    return;
  }
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: `${base}/telegram/webhook`, secret_token: secret, allowed_updates: ["message"] }),
      signal: AbortSignal.timeout(10_000),
    });
    const j: any = await r.json().catch(() => ({}));
    Object.assign(telegramRegistration, { ok: !!j?.ok, status: r.status, description: String(j?.description ?? (j?.ok ? "ok" : "")).slice(0, 120), at: new Date().toISOString(), baseHost: base.replace(/^https?:\/\//, "") });
    console.log(JSON.stringify({ severity: j?.ok ? "INFO" : "WARNING", message: "Telegram setWebhook", ok: !!j?.ok, status: r.status, description: String(j?.description ?? "").slice(0, 120) }));
  } catch (e: any) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "Telegram setWebhook error", detail: String(e?.name ?? e).slice(0, 80) }));
  }
}

// TEMPORARY diagnostics: GET /telegram/status. Booleans and Telegram's own answers only, never a token or a secret.
telegramWebhookRouter.get("/status", async (_req: Request, res: Response) => {
  const token = botToken();
  let tokenBot: string | null = null;
  let webhookUrl: string | null = null;
  if (token) {
    try {
      const me: any = await (await fetch(`https://api.telegram.org/bot${token}/getMe`, { signal: AbortSignal.timeout(6000) })).json();
      tokenBot = me?.ok ? String(me.result?.username ?? "") : `error: ${String(me?.description ?? "").slice(0, 60)}`;
      const wi: any = await (await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`, { signal: AbortSignal.timeout(6000) })).json();
      webhookUrl = wi?.ok ? String(wi.result?.url ?? "") : null;
    } catch { /* leave null */ }
  }
  res.json({
    tokenSet: !!token,
    tokenNeededCleaning: !!token && (process.env.TELEGRAM_BOT_TOKEN ?? "").trim() !== token,
    secretSet: !!process.env.TELEGRAM_WEBHOOK_SECRET?.trim(),
    configuredUsername: process.env.TELEGRAM_BOT_USERNAME?.trim() || null,
    publicApiUrlSet: !!process.env.PUBLIC_API_URL?.trim(),
    renderExternalUrl: process.env.RENDER_EXTERNAL_URL?.trim() || null,
    tokenBot,
    webhookUrl,
    registration: telegramRegistration,
  });
});
