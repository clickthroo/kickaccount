-- Automatic daily stock valuation snapshots, taken by Vercel Cron.
-- A daily snapshot has no user behind it and is one per London day; manual
-- snapshots stay as they were. Both remain append-only.
alter table accounting.stock_valuation_snapshots
  alter column taken_by drop not null,
  add column kind text not null default 'manual' check (kind in ('manual', 'daily')),
  add column as_of_date date;

alter table accounting.stock_valuation_snapshots
  add constraint stock_valuation_snapshots_kind_fields check (
    (kind = 'manual' and taken_by is not null)
    or (kind = 'daily' and taken_by is null and as_of_date is not null)
  );

create unique index stock_valuation_snapshots_daily_uniq
  on accounting.stock_valuation_snapshots (as_of_date) where kind = 'daily';
