-- Business overheads for the profit & loss report: bills that aren't the cost
-- of a particular sale (software, hosting, packaging, accountancy, the
-- intercompany management charge...). Entered by an accountant or owner.
-- Append-only like stock_cost_components: a mistake is voided and re-entered.
--   amount_gbp  the cost to the business, excluding any VAT that's reclaimed
--   vat_gbp     reclaimable input VAT on the bill (0 if none or not reclaimable)
create table accounting.overheads (
  id           uuid primary key default gen_random_uuid(),
  incurred_on  date not null,
  category     text not null check (category in
                 ('software', 'hosting', 'marketing', 'packaging', 'professional_fees', 'bank_charges',
                  'insurance', 'management_charge', 'staff', 'premises', 'travel', 'other')),
  supplier     text,
  description  text not null,
  amount_gbp   numeric(12, 2) not null check (amount_gbp >= 0),
  vat_gbp      numeric(12, 2) not null default 0 check (vat_gbp >= 0),
  reference    text,
  created_by   uuid not null references auth.users (id),
  created_at   timestamptz not null default now(),
  voided_at    timestamptz,
  voided_by    uuid references auth.users (id),
  void_reason  text
);
create index overheads_incurred_idx on accounting.overheads (incurred_on) where voided_at is null;
create index overheads_created_by_idx on accounting.overheads (created_by);
create index overheads_voided_by_idx on accounting.overheads (voided_by);

create function accounting.overhead_void_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'overheads rows cannot be deleted; void them instead';
  end if;
  if old.voided_at is not null
     or (new.id, new.incurred_on, new.category, new.supplier, new.description, new.amount_gbp, new.vat_gbp,
         new.reference, new.created_by, new.created_at)
        is distinct from
        (old.id, old.incurred_on, old.category, old.supplier, old.description, old.amount_gbp, old.vat_gbp,
         old.reference, old.created_by, old.created_at)
     or new.voided_at is null or new.voided_by is null then
    raise exception 'overheads rows can only be voided';
  end if;
  return new;
end $$;

create trigger overheads_void_only before update or delete on accounting.overheads
  for each row execute function accounting.overhead_void_only();

alter table accounting.overheads enable row level security;
grant select, insert, update on accounting.overheads to kickaccount_app;
create policy app_all on accounting.overheads to kickaccount_app using (true) with check (true);
