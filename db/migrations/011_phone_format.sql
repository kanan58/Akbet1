-- 011_phone_format.sql
-- Ethiopian mobile numbers only (+2519XXXXXXXX or +2517XXXXXXXX) for any phone that is newly set or changed.
-- A trigger is used instead of a CHECK constraint on purpose: a CHECK is tested again on EVERY update of a row,
-- so an old row with an older phone format would break unrelated updates (role change, firebase_uid link, ...).
-- This trigger only looks at the phone when it is inserted or changed. Old rows are never touched.
-- Safe to run more than once.
--
-- Note: createStaffAccount in the API accepts any "+251" + 9 digits. A landline-style number there would now be refused
-- by this trigger. Staff phones should be mobile numbers.

create or replace function users_phone_et() returns trigger as $$
begin
  if new.phone is not null
     and (tg_op = 'INSERT' or new.phone is distinct from old.phone)
     and new.phone !~ '^\+251[79][0-9]{8}$' then
    raise exception 'phone must be an Ethiopian mobile number in +251 format';
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists users_phone_et_trg on users;
create trigger users_phone_et_trg
  before insert or update of phone on users
  for each row execute function users_phone_et();
