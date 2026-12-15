-- 026_prompt_codes.sql
-- AK Prompt / Invite Code: every account (customer, agent, sub_admin, super_admin) owns one permanent, unique code
-- "AK" + 7 digits (example AK1243575). New people must give an existing code to register (enforced by the API in
-- services/api/src/auth/authPublic.ts), and the inviter is remembered in referred_by_user_id.
--   users.prompt_code          text, NULL only until assigned. Format ^AK[0-9]{7}$ (CHECK), UNIQUE (index), never changes once set.
--   users.referred_by_user_id  the account whose code was used to register; NULL for staff-made accounts and the bootstrap Super Admin.
-- Safe to run more than once. Core Postgres only (gen_random_uuid is the random source), no extension needed.
-- "Unique" means a unique CODE; digits may repeat inside one code (AK1243575).

alter table users add column if not exists prompt_code text;
alter table users add column if not exists referred_by_user_id uuid references users(id) on delete set null;

-- One fresh code nobody holds yet: 7 random digits from a CSPRNG; on a clash it draws again.
create or replace function gen_prompt_code() returns text
language plpgsql volatile as $$
declare
  c     text;
  tries int := 0;
begin
  loop
    c := 'AK' || lpad(
           ((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint) % 10000000)::text,
           7, '0');
    exit when not exists (select 1 from users where prompt_code = c);
    tries := tries + 1;
    if tries > 100 then
      raise exception 'prompt code space is exhausted' using errcode = '53400';
    end if;
  end loop;
  return c;
end
$$;

-- Give every existing account its code (idempotent: only rows that have none).
do $$
declare r record;
begin
  for r in select id from users where prompt_code is null order by created_at, id loop
    update users set prompt_code = gen_prompt_code() where id = r.id and prompt_code is null;
  end loop;
end
$$;

alter table users drop constraint if exists users_prompt_code_fmt_chk;
alter table users add constraint users_prompt_code_fmt_chk check (prompt_code is null or prompt_code ~ '^AK[0-9]{7}$');

alter table users drop constraint if exists users_referred_by_not_self_chk;
alter table users add constraint users_referred_by_not_self_chk check (referred_by_user_id is null or referred_by_user_id <> id);

create unique index if not exists users_prompt_code_uq on users (prompt_code);
create index if not exists users_referred_by_idx on users (referred_by_user_id) where referred_by_user_id is not null;

-- Every new account (any role, any code path: sign-up, admin-created agent, token auto-create) gets a code on insert.
create or replace function users_assign_prompt_code() returns trigger
language plpgsql as $$
begin
  if new.prompt_code is null then
    new.prompt_code := gen_prompt_code();
  end if;
  return new;
end
$$;
drop trigger if exists users_prompt_code_bi on users;
create trigger users_prompt_code_bi before insert on users for each row execute function users_assign_prompt_code();

-- A code is permanent: once set it cannot be changed or cleared (generating it again is idempotent).
create or replace function users_prompt_code_immutable() returns trigger
language plpgsql as $$
begin
  if old.prompt_code is not null and new.prompt_code is distinct from old.prompt_code then
    raise exception 'prompt_code cannot be changed once assigned' using errcode = '23514';
  end if;
  return new;
end
$$;
drop trigger if exists users_prompt_code_bu on users;
create trigger users_prompt_code_bu before update of prompt_code on users for each row execute function users_prompt_code_immutable();
