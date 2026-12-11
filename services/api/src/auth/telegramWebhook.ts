import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { PoolClient } from "pg";
import { withTx } from "../lib/db.js";
import { normalizeEthiopianPhone } from "../phone.js";
import { OTP_TTL_MS, hashOtp, newOtp } from "./otp.js";
import { otpText, tgSend } from "./telegram.js";

// Telegram bot webhook for the sign-up flow. Mounted in index.ts BEFORE the authenticate middleware:
//   POST /telegram/webhook      header X-Telegram-Bot-Api-Secret-Token must equal TELEGRAM_WEBHOOK_SECRET
//
// Flow (the challenge row is created by POST /auth/register/start, see authPublic.ts):
//   1. /start <challengeId>       binds the Telegram user to the challenge and shows a "Share my phone number" button
//   2. contact message            only accepted when contact.user_id === from.id (their OWN contact, not a forwarded one)
//                                 and the number equals the phone typed on the website (E.164). Then a 6-digit code is sent.
//   3. /resend                    new code, at most MAX_RESENDS times per challenge, MIN_RESEND_GAP_MS apart
// The code is stored only as a SHA-256 hash (otp.ts hashOtp). Nothing here logs codes, phone numbers or message text.

export const MAX_RESENDS = 3;                 // after the first code, up to 3 more
export const MIN_RESEND_GAP_MS = 30_000;
const CHALLENGE_MAX_AGE = "1 hour";           // never revive a challenge older than this

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const E164_RE = /^\+[1-9][0-9]{6,14}$/;

// ---------- Telegram update shape (only the fields used) ----------
interface TgUser { id: number; is_bot?: boolean }
interface TgContact { phone_number: string; user_id?: number }
interface TgMessage {
  message_id: number;
  from?: TgUser;
  chat: { id: number; type: string };
  text?: string;
  contact?: TgContact;
}
interface TgUpdate { update_id: number; message?: TgMessage }

interface ChallengeRow {
  id: string;
  target_phone_e164: string | null;
  telegram_user_id: string | null;      // bigint comes back from pg as a string
  phone_confirmed_at: Date | null;
  payload: Record<string, any> | null;
  live: boolean;
}

// ---------- pure helpers ----------
// Telegram sends digits, usually without "+" (e.g. "251912345678"). Returns E.164 or null.
export function contactToE164(raw: string): string | null {
  const s = String(raw ?? "").replace(/[^\d+]/g, "");
  if (!s) return null;
  const e164 = s.startsWith("+") ? `+${s.slice(1).replace(/\+/g, "")}` : `+${s.replace(/\+/g, "")}`;
  return E164_RE.test(e164) ? e164 : null;
}

// The shared contact must equal the phone typed on the website. The site only accepts Ethiopian mobiles,
// so a local-format number from the contact (0912...) is accepted too.
export function phoneMatches(contactPhone: string, targetE164: string | null): boolean {
  if (!targetE164 || !E164_RE.test(targetE164)) return false;
  const a = contactToE164(contactPhone);
  if (a && a === targetE164) return true;
  const b = normalizeEthiopianPhone(contactPhone);
  return !!b && b === targetE164;
}

export function parseCommand(text: string | undefined): { cmd: "start" | "resend" | null; arg: string | null } {
  const m = /^\/(start|resend)(?:@\w+)?(?:\s+(\S+))?\s*$/i.exec((text ?? "").trim());
  return m ? { cmd: m[1].toLowerCase() as "start" | "resend", arg: m[2] ?? null } : { cmd: null, arg: null };
}

export function secretMatches(got: string | undefined, expected: string | undefined): boolean {
  if (!expected) return false;
  const h = (s: string) => crypto.createHash("sha256").update(s).digest();
  return crypto.timingSafeEqual(h(got ?? ""), h(expected));
}

// ---------- messages ----------
const SHARE_KEYBOARD = {
  keyboard: [[{ text: "Share my phone number", request_contact: true }]],
  resize_keyboard: true,
  one_time_keyboard: true,
};
const REMOVE_KEYBOARD = { remove_keyboard: true };

const T = {
  help: "Open the link from the AKbet sign-up page to verify your phone number.",
  expired: "This sign-up link has expired or was already used. Go back to AKbet and start again.",
  otherUser: "This sign-up link was opened by another Telegram account. Go back to AKbet and start again.",
  linked: "This Telegram account is already linked to an AKbet account. Please log in instead.",
  phoneTaken: "This phone number already has an AKbet account. Please log in, or reset your password.",
  askContact: "To confirm this number is yours, tap \"Share my phone number\" below.",
  ownContactOnly: "Please share your own number with the \"Share my phone number\" button. Forwarded or typed contacts are not accepted.",
  mismatch: "That number is different from the one you entered on AKbet. Go back to AKbet, check your number and start again.",
  noChallenge: "Open the sign-up link from the AKbet page first.",
  needContact: "First tap \"Share my phone number\" so we can confirm it is yours.",
  already: "Your number is already confirmed. Send /resend if you need a new code.",
  wait: "Please wait a few seconds before asking for another code.",
  limit: "You have used all your code requests. Go back to AKbet and start again.",
  sent: "Code sent. Enter it on the AKbet page.",
  sendFailed: "We could not send the code. Try /resend in a moment.",
};
const resentText = (left: number) => `New code sent. You can ask for ${left} more.`;

// ---------- database steps (each runs inside one locked transaction) ----------
type Outcome =
  | { kind: "ok"; chatId: number; otp?: string; prevSends?: number; resendsLeft?: number; id?: string }
  | { kind: "msg"; text: string; keyboard?: boolean };

const msgOut = (text: string, keyboard = false): Outcome => ({ kind: "msg", text, keyboard });

async function latestForTelegramUser(c: PoolClient, tgUserId: number): Promise<ChallengeRow | undefined> {
  const { rows } = await c.query(
    `select id, target_phone_e164, telegram_user_id, phone_confirmed_at, payload, (expires_at > now()) as live
       from otp_challenges
      where telegram_user_id = $1 and purpose = 'register' and channel = 'telegram' and consumed_at is null
        and created_at > now() - interval '${CHALLENGE_MAX_AGE}'
      order by created_at desc limit 1
      for update`,
    [tgUserId],
  );
  return rows[0];
}

// Issues a fresh code on a locked row. First code = confirm the phone; later codes = resends.
async function issueCode(c: PoolClient, row: ChallengeRow, chatId: number): Promise<Outcome> {
  const p = row.payload ?? {};
  const sends = Number(p.otpSends ?? 0);
  if (sends >= 1 + MAX_RESENDS) return msgOut(T.limit);
  if (sends > 0 && Date.now() - Number(p.otpLastSentAt ?? 0) < MIN_RESEND_GAP_MS) return msgOut(T.wait);

  const otp = newOtp();
  await c.query(
    `update otp_challenges
        set otp_hash = $2,
            expires_at = now() + make_interval(secs => $3::double precision),
            attempts_used = 0,
            phone_confirmed_at = coalesce(phone_confirmed_at, now()),
            payload = payload || jsonb_build_object('otpSends', $4::int, 'otpLastSentAt', $5::bigint)
      where id = $1`,
    [row.id, hashOtp(row.id, otp), OTP_TTL_MS / 1000, sends + 1, Date.now()],
  );
  return { kind: "ok", chatId, otp, prevSends: sends, resendsLeft: MAX_RESENDS - sends, id: row.id };
}

async function onStart(msg: TgMessage, token: string | null): Promise<Outcome> {
  const from = msg.from!.id;
  if (!token || !UUID_RE.test(token)) return msgOut(T.help);

  return withTx(async (c): Promise<Outcome> => {
    const { rows } = await c.query(
      `select id, target_phone_e164, telegram_user_id, phone_confirmed_at, payload, (expires_at > now()) as live
         from otp_challenges
        where id = $1 and purpose = 'register' and channel = 'telegram' and consumed_at is null
        for update`,
      [token.toLowerCase()],
    );
    const r = rows[0] as ChallengeRow | undefined;
    if (!r) return msgOut(T.expired);
    if (r.telegram_user_id && String(r.telegram_user_id) !== String(from)) return msgOut(T.otherUser);   // link already opened by someone else
    if (r.phone_confirmed_at) return msgOut(T.already);
    if (!r.live) return msgOut(T.expired);

    const dup = await c.query(
      "select (telegram_user_id = $1) as tg_hit, (phone_e164 = $2::text or phone = $2::text) as phone_hit from users where telegram_user_id = $1 or phone_e164 = $2::text or phone = $2::text",
      [from, r.target_phone_e164],
    );
    if (dup.rows.some((x) => x.tg_hit)) return msgOut(T.linked);
    if (dup.rows.some((x) => x.phone_hit)) return msgOut(T.phoneTaken);

    await c.query("update otp_challenges set telegram_user_id = $2, telegram_chat_id = $3 where id = $1", [r.id, from, msg.chat.id]);
    return msgOut(T.askContact, true);
  });
}

async function onContact(msg: TgMessage): Promise<Outcome> {
  const from = msg.from!.id;
  const contact = msg.contact!;
  // Only the sender's OWN contact counts. A forwarded or hand-picked contact has another user_id (or none).
  if (contact.user_id !== from) return msgOut(T.ownContactOnly, true);

  return withTx(async (c): Promise<Outcome> => {
    const row = await latestForTelegramUser(c, from);
    if (!row) return msgOut(T.noChallenge);
    if (!row.phone_confirmed_at && !row.live) return msgOut(T.expired);
    if (!phoneMatches(contact.phone_number, row.target_phone_e164)) return msgOut(T.mismatch);
    return issueCode(c, row, msg.chat.id);
  });
}

async function onResend(msg: TgMessage): Promise<Outcome> {
  const from = msg.from!.id;
  return withTx(async (c): Promise<Outcome> => {
    const row = await latestForTelegramUser(c, from);
    if (!row) return msgOut(T.noChallenge);
    if (!row.phone_confirmed_at) return msgOut(row.live ? T.needContact : T.expired, row.live);
    return issueCode(c, row, msg.chat.id);
  });
}

// A failed Telegram send must not eat one of the person's requests.
async function undoSend(id: string, prevSends: number): Promise<void> {
  await withTx((c) => c.query(
    "update otp_challenges set payload = payload || jsonb_build_object('otpSends', $2::int) where id = $1", [id, prevSends])).catch(() => {});
}

async function handleMessage(msg: TgMessage): Promise<void> {
  // Private chats only, and only real people.
  if (!msg.from || msg.from.is_bot || msg.chat.type !== "private") return;
  const chatId = msg.chat.id;

  let out: Outcome;
  if (msg.contact) {
    out = await onContact(msg);
  } else {
    const { cmd, arg } = parseCommand(msg.text);
    if (cmd === "start") out = await onStart(msg, arg);
    else if (cmd === "resend") out = await onResend(msg);
    else out = msgOut(T.help);
  }

  if (out.kind === "msg") {
    await tgSend(chatId, out.text, out.keyboard ? { reply_markup: SHARE_KEYBOARD } : {});
    return;
  }

  const first = (out.prevSends ?? 0) === 0;
  const sent = await tgSend(out.chatId, otpText(out.otp!, "register"), { reply_markup: REMOVE_KEYBOARD });
  if (!sent) {
    await undoSend(out.id!, out.prevSends ?? 0);
    await tgSend(out.chatId, T.sendFailed);
    return;
  }
  await tgSend(out.chatId, first ? T.sent : resentText(out.resendsLeft!));
}

// ---------- router ----------
export const telegramWebhookRouter = Router();

telegramWebhookRouter.post("/", async (req: Request, res: Response) => {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!expected) return res.status(503).json({ error: "Telegram webhook is not configured" });
  if (!secretMatches(req.header("x-telegram-bot-api-secret-token"), expected)) return res.status(401).json({ error: "Unauthorized" });

  const update = req.body as TgUpdate | undefined;
  try {
    if (update?.message) await handleMessage(update.message);
  } catch (e: any) {
    // Never leak details or make Telegram retry the same update forever: log (no message text) and acknowledge.
    console.warn(JSON.stringify({ severity: "WARNING", message: "Telegram webhook handler failed", detail: String(e?.message ?? e).slice(0, 120) }));
  }
  res.json({ ok: true });
});
