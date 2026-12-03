-- Integrity fixes from the December 2026 audit.

-- At most one live purchase price per listing. The app checks this too, but
-- two concurrent saves could both pass that check.
create unique index stock_cost_components_one_purchase_idx
  on accounting.stock_cost_components (listing_id)
  where component = 'purchase' and voided_at is null;

-- Cover the foreign keys to auth.users (Supabase advisor 0001).
create index app_users_created_by_idx on accounting.app_users (created_by);
create index stock_cost_components_created_by_idx on accounting.stock_cost_components (created_by);
create index stock_cost_components_voided_by_idx on accounting.stock_cost_components (voided_by);
create index stock_valuation_snapshots_taken_by_idx on accounting.stock_valuation_snapshots (taken_by);
create index audit_log_user_id_idx on accounting.audit_log (user_id);

-- Ends every session a user has, so a login reset or deactivation takes
-- effect immediately. Deleting auth.sessions cascades to refresh tokens, and
-- Supabase rejects access tokens whose session no longer exists.
create function accounting.revoke_user_sessions(target uuid)
returns integer
language sql
security definer
set search_path = ''
as $$
  with gone as (delete from auth.sessions where user_id = target returning 1)
  select count(*)::integer from gone;
$$;

revoke all on function accounting.revoke_user_sessions(uuid) from public, anon, authenticated;
grant execute on function accounting.revoke_user_sessions(uuid) to kickaccount_app;
