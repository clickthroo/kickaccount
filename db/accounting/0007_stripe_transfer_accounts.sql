-- Which marketplace seller each Stripe transfer went to, so money held for
-- sellers can be reconciled seller by seller. connected_account is the
-- transfer's destination (acct_...); transfer_id links a reversal to the
-- transfer it reverses. Older rows are filled in by the next sync, which
-- re-reads history while any transfer is missing its account.
alter table accounting.stripe_balance_transactions
  add column connected_account text,
  add column transfer_id text;

create index stripe_balance_transactions_account_idx
  on accounting.stripe_balance_transactions (connected_account) where connected_account is not null;
