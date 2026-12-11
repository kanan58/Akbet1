import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { withTx } from "../lib/db.js";
import { toE164 } from "./identity.js";
import { OTP_TTL_MS, hashOtp, newOtp } from "./otp.js";
import { otpText, tgSend } from "./telegram.js";

// Telegram bot webhook for the Telegram sign-up flow. Mounted in index.ts BEFORE authenticate:
//   POST /auth/telegram/webhook
// Register it once (the secret must equal TELEGRAM_WEBHOOK_SECRET):
//   curl "https://api.telegram.org/bot<TOKEN>/setWebhook" -d url=https://<api-host>/auth/telegram/webhook \
//        -d secret_token=<TELEGRAM_WEBHOOK_SECRET> -d 'allowed_updates=["message"]'
//
// Flow (the challenge was created by POST /auth/register/start with no code yet):
//   1. /start <challengeId>   binds the Telegram account to the challenge and asks for the contact ("Share my phone number")
//   2. contact message        its user_id must equal the sender's id (their OWN contact); the number must equal the phone typed on the site
//   3. match                  a 6-digit code is generated, only its hash is stored, and the code is sent in this chat
//   4. "Resend code"          up to MAX_RESENDS new codes per challenge
export const MAX_RESENDS = 3;
const RESEND_WINDOW_MIN = 30;                       // resends are possible for 30 minutes after the sign-up started
const SHARE_LABEL = "\u{1F4F1} Share my phone number";
const RESEND_LABEL = "Resend code";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const E164_RE = /^\+[1-9][0-9]{6,14}$/;

interface TgContact { phone_number?: string; user_id?: number }
interface TgMessage { from?: { id: number; is_bot?: boolean }; chat?: { id: number; type?: string }; text?: string; contact?: TgContact }
interface TgUpdate { message?: TgMessage }

const shareKeyboard = () => ({ reply_markup: { keyboard: [[{ text: SHARE_LABEL, request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } });
const resendKeyboard = () => ({ reply_markup: { keyboard: [[{ text: RESEND_LABEL }]], resize_keyboard: true } });
const noKeyboard = () => ({ reply_markup: { remove_keyboard: true } });

const sha = (s: string) => crypto.createHash("sha256").update(s).digest();

// Fails closed: with no TELEGRAM_WEBHOOK_SECRET configured every call is refused.
function secretOk(req: Request): boolean {
  const want = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!want) return false;
  const got = req.header("x-telegram-bot-api-secret-token") ?? "";
  return crypto.timingSafeEqual(sha(got), sha(want));
}

// Telegram sends digits without "+" (251911223344). Returns E.164 or null.
export function contactToE164(raw: string | undefined): string | null {
  const s = String(raw ?? "").replace(/[\s\-().]/g, "");
  if (!/^\+?\d+$/.test(s)) return null;
  const plus = s.startsWith("+") ? s : `+${s}`;
  return E164_RE.test(plus) ? plus : toE164(s);       // local forms (09...) fall back to the Ethiopian rule
}

export const telegramWebhookRouter = Router();

telegramWebhookRouter.post("/webhook", (req: Request, res: Response) => {
  if (!secretOk(req)) {
    res.sendStatus(401);
    return;
  }
  res.sendStatus(200);                               // answer first: Telegram retries slow or failed webhooks
  handleUpdate(req.body as TgUpdate).catch((e: any) =>
    console.warn(JSON.stringify({ severity: "WARNING", message: "Telegram update failed", detail: String(e?.message ?? e).slice(0, 200) })));
});

async function handleUpdate(u: TgUpdate): Promise<void> {
  const m = u?.message;
  if (!m?.from || m.from.is_bot || !m.chat || m.chat.type !== "private") return;
  const fromId = m.from.id;
  const chatId = m.chat.id;

  if (m.contact) return onContact(fromId, chatId, m.contact);

  const text = (m.text ?? "").trim();
  const start = /^\/start(?:@\w+)?(?:\s+(\S+))?$/i.exec(text);
  if (start) return onStart(fromId, chatId, start[1]);
  if (/^\/resend(?:@\w+)?$/i.test(text) || text === RESEND_LABEL) return onResend(fromId, chatId);

  await tgSend(chatId, "To sign up, open AKbet, choose Telegram, and tap the link it gives you.");
}

// ---- 1. /start <challengeId> ----
async function onStart(fromId: number, chatId: number, token: string | undefined): Promise<void> {
  if (!token || !UUID_RE.test(token)) {
    await tgSend(chatId, "Welcome to AKbet. To sign up, open AKbet, choose Telegram, and tap the link it gives you.");
    return;
  }
  const out = await withTx(async (c) => {
    const { rows } = await c.query(
      `select id, telegram_user_id, phone_confirmed_at from otp_challenges
        where id = $1 and purpose = 'register' and channel = 'telegram' and consumed_at is null and expires_at > now()
        for update`, [token.toLowerCase()]);
    const ch = rows[0];
    if (!ch) return "expired" as const;
    if (ch.telegram_user_id && String(ch.telegram_user_id) !== String(fromId)) return "other_account" as const;
    if ((await c.query("select 1 from users where telegram_user_id = $1", [String(fromId)])).rowCount) return "linked" as const;
    if (ch.phone_confirmed_at) return "confirmed" as const;
    await c.query("update otp_challenges set telegram_user_id = $2, telegram_chat_id = $3 where id = $1", [ch.id, String(fromId), String(chatId)]);
    return "ok" as const;
  });

  switch (out) {
    case "ok":
      await tgSend(chatId, "Welcome to AKbet. To confirm your phone number, tap the button below to share your own Telegram contact.", shareKeyboard());
      break;
    case "confirmed":
      await tgSend(chatId, "Your phone is already confirmed. Use the code we sent here, or tap Resend code.", resendKeyboard());
      break;
    case "linked":
      await tgSend(chatId, "This Telegram account is already linked to an AKbet account. Please log in instead.", noKeyboard());
      break;
    case "other_account":
      await tgSend(chatId, "This sign-up link was opened from a different Telegram account. Start sign-up again on AKbet.", noKeyboard());
      break;
    default:
      await tgSend(chatId, "This link has expired. Go back to AKbet and start sign-up again.", noKeyboard());
  }
}

// ---- 2 + 3. contact -> validate -> code ----
async function onContact(fromId: number, chatId: number, contact: TgContact): Promise<void> {
  // Only the sender's OWN contact counts. A forwarded or manually picked contact has another (or no) user_id.
  if (contact.user_id !== fromId) {
    await tgSend(chatId, "Please share your own number with the button below, not another contact.", shareKeyboard());
    return;
  }
  const shared = contactToE164(contact.phone_number);

  const out = await withTx(async (c) => {
    const { rows } = await c.query(
      `select id, target_phone_e164, phone_confirmed_at from otp_challenges
        where telegram_user_id = $1 and purpose = 'register' and channel = 'telegram' and consumed_at is null and expires_at > now()
        order by created_at desc limit 1
        for update`, [String(fromId)]);
    const ch = rows[0];
    if (!ch) return { kind: "none" as const };
    if (ch.phone_confirmed_at) return { kind: "already" as const };               // a replayed contact must not mint a free new code
    if (!shared || shared !== ch.target_phone_e164) return { kind: "mismatch" as const };
    if ((await c.query("select 1 from users where telegram_user_id = $1 or phone_e164 = $2", [String(fromId), shared])).rowCount) {
      return { kind: "taken" as const };
    }
    const otp = newOtp();
    await c.query(
      `update otp_challenges
          set otp_hash = $2, phone_confirmed_at = now(), telegram_chat_id = $3, attempts_used = 0,
              expires_at = now() + make_interval(secs => $4::double precision)
        where id = $1`,
      [ch.id, hashOtp(ch.id, otp), String(chatId), OTP_TTL_MS / 1000]);
    return { kind: "sent" as const, otp };
  });

  switch (out.kind) {
    case "sent":
      await tgSend(chatId, `${otpText(out.otp, "register")}\nNo code? Tap Resend code (up to ${MAX_RESENDS} times).`, resendKeyboard());
      break;
    case "already":
      await tgSend(chatId, "Your phone is already confirmed. Use the code we sent here, or tap Resend code.", resendKeyboard());
      break;
    case "mismatch":
      await tgSend(chatId, "That number is not the one you entered on AKbet. Go back, check the phone number and start again.", noKeyboard());
      break;
    case "taken":
      await tgSend(chatId, "This phone number or Telegram account already has an AKbet account. Please log in instead.", noKeyboard());
      break;
    default:
      await tgSend(chatId, "No sign-up is waiting for this Telegram account. Start again on AKbet.", noKeyboard());
  }
}

// ---- 4. resend (max MAX_RESENDS per challenge) ----
async function onResend(fromId: number, chatId: number): Promise<void> {
  const out = await withTx(async (c) => {
    const { rows } = await c.query(
      `select id, phone_confirmed_at, coalesce((payload->>'resends')::int, 0) as resends
         from otp_challenges
        where telegram_user_id = $1 and purpose = 'register' and channel = 'telegram' and consumed_at is null
          and created_at > now() - make_interval(mins => $2::int)
        order by created_at desc limit 1
        for update`, [String(fromId), RESEND_WINDOW_MIN]);
    const ch = rows[0];
    if (!ch) return { kind: "none" as const };
    if (!ch.phone_confirmed_at) return { kind: "need_contact" as const };
    if (ch.resends >= MAX_RESENDS) return { kind: "limit" as const };
    const otp = newOtp();
    const used = (ch.resends as number) + 1;
    await c.query(
      `update otp_challenges
          set otp_hash = $2, attempts_used = 0,
              expires_at = now() + make_interval(secs => $3::double precision),
              payload = jsonb_set(payload, '{resends}', to_jsonb($4::int))
        where id = $1`,
      [ch.id, hashOtp(ch.id, otp), OTP_TTL_MS / 1000, used]);
    return { kind: "sent" as const, otp, left: MAX_RESENDS - used };
  });

  switch (out.kind) {
    case "sent":
      await tgSend(chatId, `${otpText(out.otp, "register")}\nThe earlier code no longer works. Resends left: ${out.left}.`, resendKeyboard());
      break;
    case "need_contact":
      await tgSend(chatId, "First share your phone number with the button below.", shareKeyboard());
      break;
    case "limit":
      await tgSend(chatId, "You have used all resends. Go back to AKbet and start sign-up again.", noKeyboard());
      break;
    default:
      await tgSend(chatId, "No sign-up is waiting for this Telegram account. Start again on AKbet.", noKeyboard());
  }
}
