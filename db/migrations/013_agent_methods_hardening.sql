-- Agent payment accounts hardening: one normalized method code per account, no duplicates.
-- Codes match the Verify.ET bank list used by receiptVerify.ts.

alter table agent_methods add column if not exists updated_at timestamptz not null default now();

-- 1. Normalize existing kinds (e.g. "Telebirr", "Commercial Bank of Ethiopia") to codes.
update agent_methods
   set kind = case lower(regexp_replace(trim(kind), '\s+', ' ', 'g'))
     when 'telebirr' then 'telebirr' when 'tele birr' then 'telebirr'
     when 'cbe' then 'cbe' when 'commercial bank of ethiopia' then 'cbe'
     when 'awash' then 'awash' when 'awash bank' then 'awash'
     when 'dashen' then 'dashen' when 'dashen bank' then 'dashen'
     when 'boa' then 'boa' when 'abyssinia' then 'boa' when 'bank of abyssinia' then 'boa'
     when 'siinqee' then 'siinqee' when 'siinqee bank' then 'siinqee'
     when 'mpesa' then 'mpesa' when 'm-pesa' then 'mpesa'
     else kind end;

-- 2. Remove exact duplicates (same agent, method and account digits); the oldest row is kept.
delete from agent_methods a
 using agent_methods b
 where a.agent_id = b.agent_id
   and a.kind = b.kind
   and regexp_replace(a.account_number, '\D', '', 'g') = regexp_replace(b.account_number, '\D', '', 'g')
   and a.id > b.id;

create unique index if not exists agent_methods_agent_kind_acct_uq
  on agent_methods (agent_id, kind, (regexp_replace(account_number, '\D', '', 'g')));

create index if not exists agent_methods_agent_active_idx
  on agent_methods (agent_id) where active;

-- 3. New rows must use a known code. NOT VALID keeps any old unmapped rows from blocking this migration.
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'agent_methods_kind_check') then
    alter table agent_methods
      add constraint agent_methods_kind_check
      check (kind in ('telebirr','cbe','awash','dashen','boa','siinqee','mpesa')) not valid;
  end if;
end $$;
