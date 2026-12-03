-- Deposit & Withdrawal hardening: normalized references, receipt SHA-256 deduplication,
-- bank SMS webhook reconciliation, fraud strikes / wallet lock, agent PIN, and bonus balance isolation.

-- 1. User fraud strikes, wallet lock, and agent payout PIN hash
alter table users add column if not exists fraud_strikes integer not null default 0;
alter table users drop constraint if exists users_fraud_strikes_check;
alter table users add constraint users_fraud_strikes_check check (fraud_strikes >= 0);
alter table users add column if not exists wallet_locked boolean not null default false;
alter table users add column if not exists agent_pin_hash text;

-- 2. Separate bonus balance (wagering-locked) from withdrawable main balance on wallets
alter table wallets add column if not exists bonus_balance numeric(14,2) not null default 0;
alter table wallets drop constraint if exists wallets_bonus_balance_check;
alter table wallets add constraint wallets_bonus_balance_check check (bonus_balance >= 0);
alter table wallets add column if not exists bonus_wagering_remaining numeric(14,2) not null default 0;
alter table wallets drop constraint if exists wallets_bonus_wagering_check;
alter table wallets add constraint wallets_bonus_wagering_check check (bonus_wagering_remaining >= 0);

-- 3. Hardened deposit_requests verification, deduplication, simulation flag, and idempotency
alter table deposit_requests add column if not exists bank_tx_ref text;
alter table deposit_requests add column if not exists receipt_sha256 text;
alter table deposit_requests add column if not exists verification_method text;
alter table deposit_requests add column if not exists verification_status text not null default 'NEEDS_MANUAL_CHECK';
alter table deposit_requests add column if not exists auto_verified_at timestamptz;
alter table deposit_requests add column if not exists rejection_reason text;
alter table deposit_requests add column if not exists is_simulated boolean not null default false;
alter table deposit_requests add column if not exists idempotency_key text;

update deposit_requests
   set bank_tx_ref = upper(regexp_replace(trim(reference), '[^A-Za-z0-9]', '', 'g'))
 where bank_tx_ref is null and reference is not null;

update deposit_requests
   set receipt_sha256 = slip_hash
 where receipt_sha256 is null and slip_hash is not null;

update deposit_requests
   set rejection_reason = reject_reason
 where rejection_reason is null and reject_reason is not null;

alter table deposit_requests drop constraint if exists deposit_requests_verification_method_check;
alter table deposit_requests
  add constraint deposit_requests_verification_method_check
  check (verification_method is null or verification_method in ('auto_sms', 'auto_receipt_url', 'manual_agent', 'simulated'));

create unique index if not exists dep_unique_bank_tx_ref
  on deposit_requests (upper(trim(bank_tx_ref)))
  where status in ('pending', 'approved') and bank_tx_ref is not null;

create unique index if not exists dep_unique_receipt_sha256
  on deposit_requests (receipt_sha256)
  where status in ('pending', 'approved') and receipt_sha256 is not null;

create unique index if not exists dep_requests_cust_idem_uq
  on deposit_requests (customer_id, idempotency_key)
  where idempotency_key is not null;

-- 4. Incoming bank SMS confirmations forwarded from Agent devices
create table if not exists bank_incoming_sms (
  id bigserial primary key,
  agent_id uuid references users(id),
  bank_name text not null,
  tx_ref text not null unique,
  amount numeric(14,2) not null check (amount > 0),
  receiver_account text,
  raw_text text not null,
  matched_deposit_id uuid references deposit_requests(id),
  received_at timestamptz not null default now()
);

create unique index if not exists bank_incoming_sms_tx_ref_norm_uq
  on bank_incoming_sms (upper(trim(tx_ref)));

create index if not exists bank_incoming_sms_unmatched_idx
  on bank_incoming_sms (upper(trim(tx_ref)), amount)
  where matched_deposit_id is null;

-- 5. Withdrawal idempotency & payout verification tracking
alter table withdraw_requests add column if not exists idempotency_key text;
alter table withdraw_requests add column if not exists payout_verification text;

create unique index if not exists wd_requests_cust_idem_uq
  on withdraw_requests (customer_id, idempotency_key)
  where idempotency_key is not null;
