-- 023_user_profile_fields.sql
-- Self-service profile (GET/PATCH /me/profile): a public username and the preferred language.
-- users.full_name, users.email, users.phone (+ phone_e164, phone_verified) already exist, so nothing else is added.
--
-- username   optional, stored in lower case, 3-24 characters (a-z 0-9 _ .), unique when present.
-- preferred_language  'en' or 'am', default 'en'.
-- Existing rows are not changed: username stays NULL, every account starts on 'en'. Safe to run more than once.

alter table users add column if not exists username text;
alter table users add column if not exists preferred_language text not null default 'en';

alter table users drop constraint if exists users_preferred_language_chk;
alter table users add constraint users_preferred_language_chk check (preferred_language in ('en', 'am'));

alter table users drop constraint if exists users_username_fmt_chk;
alter table users add constraint users_username_fmt_chk check (username is null or username ~ '^[a-z0-9][a-z0-9_.]{2,23}$');

create unique index if not exists users_username_uq on users (username) where username is not null;
