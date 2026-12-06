-- Catch-up migration for POST /pay/deposits. Safe to run more than once.

-- 1. The receipt image is optional (the receipt number is enough), so these must allow NULL.
--    003_payments.sql created them NOT NULL, which makes every deposit without an image fail with a 500.
alter table deposit_requests alter column slip_path drop not null;
alter table deposit_requests alter column slip_hash drop not null;

-- 2. Columns the deposit code reads and writes (from 009 and 012). No-ops if they already exist.
alter table deposit_requests add column if not exists bank_tx_ref text;
alter table deposit_requests add column if not exists receipt_sha256 text;
alter table deposit_requests add column if not exists verification_method text;
alter table deposit_requests add column if not exists verification_status text not null default 'NEEDS_MANUAL_CHECK';
alter table deposit_requests add column if not exists auto_verified_at timestamptz;
alter table deposit_requests add column if not exists rejection_reason text;
alter table deposit_requests add column if not exists is_simulated boolean not null default false;
alter table deposit_requests add column if not exists idempotency_key text;
alter table deposit_requests add column if not exists verifier_provider text;
alter table deposit_requests add column if not exists verifier_response jsonb;
alter table deposit_requests add column if not exists verifier_checked_at timestamptz;
alter table deposit_requests add column if not exists verifier_attempts integer not null default 0;

alter table withdraw_requests add column if not exists idempotency_key text;
alter table withdraw_requests add column if not exists payout_verification text;
alter table withdraw_requests add column if not exists payout_verifier_status text;
alter table withdraw_requests add column if not exists payout_verifier_response jsonb;

alter table users add column if not exists fraud_strikes integer not null default 0;
alter table users add column if not exists wallet_locked boolean not null default false;
alter table users add column if not exists agent_pin_hash text;

alter table wallets add column if not exists bonus_balance numeric(14,2) not null default 0;
alter table wallets add column if not exists bonus_wagering_remaining numeric(14,2) not null default 0;

-- 3. Table the deposit flow queries for SMS matching.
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
create index if not exists bank_incoming_sms_unmatched_idx
  on bank_incoming_sms (upper(trim(tx_ref)), amount) where matched_deposit_id is null;

-- 4. Fill the normalized reference for older rows.
update deposit_requests
   set bank_tx_ref = upper(regexp_replace(trim(reference), '[^A-Za-z0-9]', '', 'g'))
 where bank_tx_ref is null and reference is not null;
