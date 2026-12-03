-- Email/password sign-in.
-- Phone numbers become optional. Existing rows (which all have a phone) are not touched.
alter table users add column if not exists email text;
alter table users alter column phone drop not null;

-- one account per email, ignoring upper/lower case; emails are always stored in lower case
create unique index if not exists users_email_lower_uq on users (lower(email)) where email is not null;
alter table users add constraint users_email_lower_chk check (email is null or email = lower(email));
-- every account needs at least one way to be identified
alter table users add constraint users_contact_chk check (email is not null or phone is not null);
