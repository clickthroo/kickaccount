-- Stripe payouts, the transactions each one carries to the bank, daily
-- snapshots of the Stripe balance, and the accountant's bank reconciliation
-- of each payout. Synced by the same nightly job as the balance transactions.

-- Payouts from Stripe to Kickio's bank account. No bank details are kept.
create table accounting.stripe_payouts (
  id                      text primary key,          -- po_...
  amount_pence            bigint not null,
  currency                text not null,
  status                  text not null,             -- paid, pending, in_transit, canceled, failed
  automatic               boolean not null,
  method                  text not null,             -- standard or instant
  failure_code            text,
  balance_transaction_id  text,                      -- the payout's own txn_
  created_at              timestamptz not null,
  arrival_date            date not null,
  contents_synced_at      timestamptz,               -- when its transactions were listed
  contents_count          integer,                   -- transactions Stripe lists in it
  contents_missing        integer,                   -- of those, not in stripe_balance_transactions
  synced_at               timestamptz not null default now()
);
create index stripe_payouts_arrival_idx on accounting.stripe_payouts (arrival_date);

-- Which payout carried each transaction to the bank (automatic payouts only).
alter table accounting.stripe_balance_transactions add column payout_id text;
create index stripe_balance_transactions_payout_idx
  on accounting.stripe_balance_transactions (payout_id) where payout_id is not null;

-- The Stripe balance as Stripe reports it, taken before each sync. Pence by
-- currency, e.g. {"GBP": 12345}.
create table accounting.stripe_balance_snapshots (
  id               uuid primary key default gen_random_uuid(),
  taken_at         timestamptz not null default now(),
  available        jsonb not null,
  pending          jsonb not null,
  connect_reserved jsonb not null default '{}'::jsonb
);
create index stripe_balance_snapshots_taken_idx on accounting.stripe_balance_snapshots (taken_at);

-- An accountant's confirmation that a payout reached the bank. Append-only:
-- a mistake is voided and re-entered.
create table accounting.stripe_payout_reconciliations (
  id             uuid primary key default gen_random_uuid(),
  payout_id      text not null references accounting.stripe_payouts (id),
  bank_date      date not null,
  bank_reference text,
  note           text,
  created_by     uuid not null references auth.users (id),
  created_at     timestamptz not null default now(),
  voided_at      timestamptz,
  voided_by      uuid references auth.users (id),
  void_reason    text
);
create unique index stripe_payout_reconciliations_one_live_idx
  on accounting.stripe_payout_reconciliations (payout_id) where voided_at is null;
create index stripe_payout_reconciliations_created_by_idx on accounting.stripe_payout_reconciliations (created_by);
create index stripe_payout_reconciliations_voided_by_idx on accounting.stripe_payout_reconciliations (voided_by);

create function accounting.payout_reconciliation_void_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'stripe_payout_reconciliations rows cannot be deleted; void them instead';
  end if;
  if old.voided_at is not null
     or (new.id, new.payout_id, new.bank_date, new.bank_reference, new.note, new.created_by, new.created_at)
        is distinct from
        (old.id, old.payout_id, old.bank_date, old.bank_reference, old.note, old.created_by, old.created_at)
     or new.voided_at is null or new.voided_by is null then
    raise exception 'stripe_payout_reconciliations rows can only be voided';
  end if;
  return new;
end $$;

create trigger payout_reconciliations_void_only before update or delete on accounting.stripe_payout_reconciliations
  for each row execute function accounting.payout_reconciliation_void_only();

-- Snapshots are a record of what Stripe said; they never change.
create trigger stripe_balance_snapshots_immutable before update or delete on accounting.stripe_balance_snapshots
  for each row execute function accounting.forbid_change();

alter table accounting.stripe_payouts enable row level security;
alter table accounting.stripe_balance_snapshots enable row level security;
alter table accounting.stripe_payout_reconciliations enable row level security;
grant select, insert, update on accounting.stripe_payouts to kickaccount_app;
grant select, insert on accounting.stripe_balance_snapshots to kickaccount_app;
grant select, insert, update on accounting.stripe_payout_reconciliations to kickaccount_app;
create policy app_all on accounting.stripe_payouts to kickaccount_app using (true) with check (true);
create policy app_all on accounting.stripe_balance_snapshots to kickaccount_app using (true) with check (true);
create policy app_all on accounting.stripe_payout_reconciliations to kickaccount_app using (true) with check (true);
