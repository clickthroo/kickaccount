-- Stripe balance transactions, synced nightly from Kickio's Stripe account
-- (src/app/api/cron/stripe-sync). They give the processing fee and the refund
-- for each sale, which Kickio doesn't store. Amounts are pence in `currency`
-- (the Stripe balance currency, GBP).
--
-- The whole account is synced, not just Kickio Direct: sales are matched to
-- orders by payment intent at report time. No customer details are stored.
create table accounting.stripe_balance_transactions (
  id                 text primary key,           -- txn_...
  type               text not null,              -- charge, payment, refund, adjustment, payout, stripe_fee, ...
  reporting_category text not null,
  status             text not null,              -- pending or available
  amount_pence       bigint not null,
  fee_pence          bigint not null,
  net_pence          bigint not null,
  currency           text not null,
  source_id          text,                       -- ch_, re_, dp_, po_ ...
  payment_intent_id  text,                       -- from the expanded source, when it has one
  fee_details        jsonb not null default '[]'::jsonb,
  created_at         timestamptz not null,
  available_on       timestamptz not null,
  synced_at          timestamptz not null default now()
);

create index stripe_balance_transactions_pi_idx
  on accounting.stripe_balance_transactions (payment_intent_id)
  where payment_intent_id is not null;
create index stripe_balance_transactions_created_idx
  on accounting.stripe_balance_transactions (created_at);

-- Bookkeeping for scheduled jobs: where each one got to and how it last ended.
create table accounting.sync_runs (
  job          text primary key,
  synced_to    timestamptz,                      -- newest source timestamp seen
  last_run_at  timestamptz not null,
  last_ok_at   timestamptz,
  last_error   text,
  last_count   integer not null default 0
);

alter table accounting.stripe_balance_transactions enable row level security;
alter table accounting.sync_runs enable row level security;

-- Rows are upserted: a transaction's status moves from pending to available.
grant select, insert, update on accounting.stripe_balance_transactions to kickaccount_app;
grant select, insert, update on accounting.sync_runs to kickaccount_app;
create policy app_all on accounting.stripe_balance_transactions to kickaccount_app using (true) with check (true);
create policy app_all on accounting.sync_runs to kickaccount_app using (true) with check (true);
