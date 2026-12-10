-- 017_otp_telegram_phone_e164.sql
-- OTP sign-up / password reset over Telegram or email.
--
-- What already exists and is NOT redone here (migration 006):
--   users.email (nullable), unique on lower(email), always stored in lower case.
-- The legacy users.phone column (unique, Ethiopian +251 format enforced by trigger in 011) stays as it is, so the
-- running API keeps working. phone_e164 is added next to it and is kept in sync from phone by a trigger below.
--
-- Safe to run more than once. Runs inside the transaction opened by scripts/migrate.mjs.

-- ---------- 1. users: phone_e164, phone_verified, Telegram ids ----------
alter table users add column if not exists phone_e164 text;
alter table users add column if not exists phone_verified boolean not null default false;
alter table users add column if not exists telegram_user_id bigint;
alter table users add column if not exists telegram_chat_id bigint;

-- E.164: "+", first digit 1-9, 7 to 15 digits in total. The column is new, so this CHECK cannot trip on old rows.
alter table users drop constraint if exists users_phone_e164_fmt_chk;
alter table users add constraint users_phone_e164_fmt_chk
  check (phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{6,14}$');

-- unique when present (NULLs are never equal, so many accounts may have no phone)
create unique index if not exists users_phone_e164_uq on users (phone_e164) where phone_e164 is not null;
-- one account per Telegram user
create unique index if not exists users_telegram_user_id_uq on users (telegram_user_id) where telegram_user_id is not null;

-- ---------- 2. keep phone_e164 in step with the legacy phone column ----------
-- Existing API code still writes users.phone only. This copies it into phone_e164 on insert, and on a phone change
-- when phone_e164 was not changed explicitly in the same statement. Only runs when phone is itself valid E.164.
create or replace function users_phone_e164_sync() returns trigger as $$
begin
  if new.phone is not null and new.phone ~ '^\+[1-9][0-9]{6,14}$' then
    if tg_op = 'INSERT' then
      if new.phone_e164 is null then new.phone_e164 := new.phone; end if;
    elsif new.phone is distinct from old.phone
          and (new.phone_e164 is null or new.phone_e164 is not distinct from old.phone_e164) then
      new.phone_e164 := new.phone;
    end if;
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists users_phone_e164_sync_trg on users;
create trigger users_phone_e164_sync_trg
  before insert or update of phone on users
  for each row execute function users_phone_e164_sync();

-- ---------- 3. backfill existing accounts ----------
-- phone is already unique, so the copies cannot collide.
update users set phone_e164 = phone
 where phone_e164 is null and phone is not null and phone ~ '^\+[1-9][0-9]{6,14}$';

-- ---------- 4. every account needs an email or a phone_e164 ----------
-- Replaces the old "email or phone" rule from 006. Fails with a clear message instead of a bare constraint error.
do $$
declare n integer;
begin
  select count(*) into n from users where email is null and phone_e164 is null;
  if n > 0 then
    raise exception '% user row(s) have neither an email nor an E.164 phone. Inspect with: select id, phone, role from users where email is null and phone_e164 is null;', n;
  end if;
end $$;

alter table users drop constraint if exists users_contact_chk;
alter table users add constraint users_contact_chk check (email is not null or phone_e164 is not null);

-- ---------- 5. otp_challenges ----------
create table if not exists otp_challenges (
  id                uuid primary key default gen_random_uuid(),
  purpose           text not null check (purpose in ('register', 'reset_password')),
  channel           text not null check (channel in ('telegram', 'email')),
  target_phone_e164 text check (target_phone_e164 is null or target_phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  target_email      text check (target_email is null or target_email = lower(target_email)),
  user_id           uuid references users(id) on delete cascade,   -- null while registering (no account yet)
  otp_hash          text not null check (otp_hash ~ '^[0-9a-f]{64}$'),  -- SHA-256, lower-case hex; never the code itself
  expires_at        timestamptz not null,
  attempts_used     integer not null default 0 check (attempts_used >= 0),
  max_attempts      integer not null default 5 check (max_attempts > 0),
  consumed_at       timestamptz,
  created_at        timestamptz not null default now(),
  -- telegram challenges target a phone, email challenges target an email
  constraint otp_target_chk check (
    (channel = 'telegram' and target_phone_e164 is not null) or
    (channel = 'email' and target_email is not null)
  ),
  -- a password reset always belongs to an existing account
  constraint otp_reset_user_chk check (purpose <> 'reset_password' or user_id is not null)
);

-- look up the live challenge for a target
create index if not exists otp_challenges_phone_idx
  on otp_challenges (target_phone_e164, purpose, created_at desc) where target_phone_e164 is not null;
create index if not exists otp_challenges_email_idx
  on otp_challenges (target_email, purpose, created_at desc) where target_email is not null;
create index if not exists otp_challenges_user_idx on otp_challenges (user_id) where user_id is not null;
-- cleanup of old rows: delete from otp_challenges where expires_at < now() - interval '1 day';
create index if not exists otp_challenges_expires_idx on otp_challenges (expires_at);
