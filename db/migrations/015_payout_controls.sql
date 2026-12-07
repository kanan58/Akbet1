-- 015: withdrawal fraud controls (safe to run more than once)
--  * release_after: a withdrawal to a payout account that has never been paid before can be held
--    for new_payout_hold_hours before an agent may mark it paid (0 = no hold).
--  * index on the digits-only payout account, used to detect one account shared by several customers.
alter table withdraw_requests add column if not exists release_after timestamptz;

create index if not exists withdraw_requests_payout_norm_idx
  on withdraw_requests ((regexp_replace(account_number, '\D', '', 'g')));

insert into risk_limits(key, value) values ('new_payout_hold_hours', 0)
  on conflict (key) do nothing;
