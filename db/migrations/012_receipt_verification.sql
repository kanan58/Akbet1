-- Receipt verification (Verify.ET): stores the verifier result for deposits and agent payouts.

alter table deposit_requests add column if not exists verifier_provider text;
alter table deposit_requests add column if not exists verifier_response jsonb;
alter table deposit_requests add column if not exists verifier_checked_at timestamptz;
alter table deposit_requests add column if not exists verifier_attempts integer not null default 0;

alter table withdraw_requests add column if not exists payout_verifier_status text;
alter table withdraw_requests add column if not exists payout_verifier_response jsonb;
