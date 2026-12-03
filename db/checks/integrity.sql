-- Run daily. Must return ZERO rows. Any row means a wallet does not match the ledger.
select w.user_id, w.balance, coalesce(i.s,0) - coalesce(o.s,0) as ledger_balance
from wallets w
left join (select to_user u, sum(amount) s from ledger where to_user is not null group by 1) i on i.u = w.user_id
left join (select from_user u, sum(amount) s from ledger where from_user is not null group by 1) o on o.u = w.user_id
where w.balance <> coalesce(i.s,0) - coalesce(o.s,0);
