-- Support chat for deposit / withdrawal problems: customer <-> intake bot <-> agent / sub-admin.
-- Tickets and messages only. A ticket may POINT at the customer's own deposit / withdrawal request (linked_kind + linked_id, read-only,
-- no foreign key and no write path) so staff can see its status; nothing in these tables can move a balance, a deposit or a withdrawal.
-- Idempotent (IF NOT EXISTS), so it is safe to run twice.

create table if not exists support_threads (
  id                   bigserial primary key,
  customer_id          uuid not null references users(id),
  agent_id             uuid references users(id),                 -- the customer's agent when the ticket was opened (users.agent_id); null = no agent
  assigned_to          uuid references users(id),                 -- staff member who took it; null = still in the queue
  category             text not null check (category in ('deposit', 'withdrawal', 'agent_coin', 'other')),
  status               text not null default 'OPEN' check (status in ('OPEN', 'IN_REVIEW', 'RESOLVED', 'ESCALATED')),
  reference            text check (reference is null or char_length(reference) between 4 and 64),   -- transaction / payout reference, upper-case letters and digits
  amount               numeric(14, 2) check (amount is null or (amount > 0 and amount <= 100000000)),
  quick_code           text check (quick_code is null or char_length(quick_code) <= 40),            -- the quick-reply chip the customer tapped
  summary              text not null check (char_length(summary) between 1 and 500),
  linked_kind          text check (linked_kind in ('deposit', 'withdrawal')),
  linked_id            uuid,
  lang                 text not null default 'en' check (lang in ('en', 'am', 'om')),
  idempotency_key      text check (idempotency_key is null or char_length(idempotency_key) between 8 and 80),
  customer_read_upto   bigint not null default 0,                 -- last message id the customer has seen (unread badge)
  last_customer_msg_at timestamptz,
  last_staff_msg_at    timestamptz,
  last_message_at      timestamptz not null default now(),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  resolved_at          timestamptz
);
create unique index if not exists support_threads_idem on support_threads (customer_id, idempotency_key) where idempotency_key is not null;
create index if not exists support_threads_customer on support_threads (customer_id, last_message_at desc);
create index if not exists support_threads_status on support_threads (status, last_message_at desc);
create index if not exists support_threads_agent on support_threads (agent_id, status, last_message_at desc) where agent_id is not null;
create index if not exists support_threads_assignee on support_threads (assigned_to, status) where assigned_to is not null;

create table if not exists support_messages (
  id          bigserial primary key,
  thread_id   bigint not null references support_threads(id) on delete cascade,
  sender_id   uuid references users(id),                          -- null for the bot
  sender_role text not null check (sender_role in ('customer', 'bot', 'agent', 'sub_admin', 'super_admin')),
  internal    boolean not null default false,                     -- staff-only note: never returned to the customer
  body        text not null check (char_length(body) between 1 and 1000),
  bot_key     text,                                               -- scripted bot line id, so every screen can show it in the viewer's language
  meta        jsonb,
  client_key  text check (client_key is null or char_length(client_key) between 8 and 80),   -- makes a retried send (2G / EDGE) a no-op
  created_at  timestamptz not null default now(),
  constraint support_internal_staff_only check (not internal or sender_role in ('agent', 'sub_admin', 'super_admin')),
  constraint support_bot_has_no_user check (sender_role <> 'bot' or sender_id is null),
  constraint support_human_has_user check (sender_role = 'bot' or sender_id is not null)
);
create index if not exists support_messages_thread on support_messages (thread_id, id);
create unique index if not exists support_messages_client_key on support_messages (thread_id, sender_id, client_key) where client_key is not null;
