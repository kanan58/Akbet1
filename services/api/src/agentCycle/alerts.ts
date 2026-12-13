// Non-blocking Telegram alerts for the agent coin cycle: the 40,000 warning and the 50,000 lock.
// Sent to: the agent (if the agent linked Telegram), every active super admin who linked Telegram, and the optional
// TELEGRAM_ALERT_CHAT_IDS list (comma separated chat ids, for a staff group). Called through afterCommit(), so it only runs
// when the deposit transaction really committed, never delays the deposit, and a failure is only logged.
import { pool } from "../db.js";
import { botToken, tgSend } from "../auth/telegram.js";
import { adminAlertText, agentAlertText, type CycleAlertInfo } from "./alertText.js";

export type CycleAlert = Omit<CycleAlertInfo, "agentName"> & { agentId: string };

const extraChatIds = (): string[] =>
  (process.env.TELEGRAM_ALERT_CHAT_IDS ?? "").split(",").map((s) => s.trim()).filter((s) => /^-?\d{5,20}$/.test(s));

export async function notifyCycleAlert(a: CycleAlert): Promise<void> {
  if (!botToken()) return;                                   // Telegram not configured: nothing to do
  const [rows, nameQ] = await Promise.all([
    pool.query(
      `select id, telegram_chat_id::text as chat from users
        where telegram_chat_id is not null and (id = $1 or (role = 'super_admin' and status = 'active'))`,
      [a.agentId],
    ),
    pool.query("select full_name from users where id = $1", [a.agentId]),
  ]);
  const info: CycleAlertInfo = { ...a, agentName: nameQ.rows[0]?.full_name ?? null };
  const toAgent = agentAlertText(info);
  const toStaff = adminAlertText(info);

  const messages = new Map<string, string>();                // chat id -> text (one message per chat)
  for (const id of extraChatIds()) messages.set(id, toStaff);
  for (const r of rows.rows) messages.set(r.chat as string, r.id === a.agentId ? toAgent : toStaff);

  await Promise.allSettled([...messages].map(([chat, text]) => tgSend(chat, text)));
}
