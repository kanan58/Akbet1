-- 018_otp_challenge_telegram.sql
-- Extra columns on otp_challenges for the Telegram sign-up flow. Safe to run more than once.
--   telegram_user_id / telegram_chat_id : who opened the bot link (filled by the bot webhook)
--   phone_confirmed_at                  : the person shared THEIR OWN Telegram contact and it matched the typed phone
--   payload                             : pending sign-up details (full name, optional email/phone). Never the password.
alter table otp_challenges add column if not exists telegram_user_id bigint;
alter table otp_challenges add column if not exists telegram_chat_id bigint;
alter table otp_challenges add column if not exists phone_confirmed_at timestamptz;
alter table otp_challenges add column if not exists payload jsonb not null default '{}'::jsonb;

create index if not exists otp_challenges_tg_user_idx
  on otp_challenges (telegram_user_id, created_at desc)
  where telegram_user_id is not null and consumed_at is null;
