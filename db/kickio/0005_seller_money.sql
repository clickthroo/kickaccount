-- Seller money: what Kickio holds for marketplace sellers.
--
-- 1. marketplace_sales gains seller_id and released_at (appended, so the
--    view can be replaced in place).
-- 2. marketplace_sellers: the sellers behind those orders, with their public
--    shop name, seller type and Stripe connected account (to match Stripe
--    transfers). No names, contact details or addresses.

create or replace view kickaccount.marketplace_sales as
select
  o.id                          as order_id,
  o.status::text                as status,
  o.created_at                  as ordered_at,
  o.shipped_at,
  o.deleted_at,
  o.fulfillment_mode,
  o.currency,
  o.payment_intent_id,
  o.amount_cents,
  o.seller_net_gbp_cents,
  o.shipping_cents,
  o.bpf_gbp_cents,
  o.discount_gbp_cents,
  o.code_discount_gbp_cents,
  o.credit_gbp_cents,
  o.fee_cents,
  o.application_fee_cents,
  o.commission_gbp_cents,
  o.authentication_fee_gbp_cents,
  o.provider_shipping_cents,
  o.shipment_cost_cents,
  o.return_received_at,
  s.country_code,
  s.tax_mode,
  s.duty_mode,
  s.vat_included,
  s.vat_gbp_cents               as snapshot_vat_gbp_cents,
  s.duty_gbp_cents,
  s.customs_goods_gbp_cents,
  s.absorbed_gbp_cents,
  s.base_gbp_cents,
  s.fx_rate,
  sh.cost_cents                 as label_cost_cents,
  sh.service_code               as label_service,
  -- Appended for seller money: whose order it is and when Kickio released
  -- the seller's net to them.
  o.seller_id,
  o.released_at
from public.orders o
left join kickaccount.house_sellers h on h.seller_id = o.seller_id
left join public.order_currency_snapshot s on s.order_id = o.id
left join lateral (
  select x.cost_cents, x.service_code
  from public.shipments x
  where x.order_id = o.id
  order by x.created_at desc
  limit 1
) sh on true
where h.seller_id is null
  and o.status::text not in ('pending_payment', 'cancelled');

revoke all on kickaccount.marketplace_sales from public, anon, authenticated;
grant select on kickaccount.marketplace_sales to kickaccount_reader;

create or replace view kickaccount.marketplace_sellers as
select
  p.id                                                as seller_id,
  p.username::text                                    as username,
  p.seller_type,
  coalesce(w.stripe_account_id, p.stripe_account_id)  as stripe_account_id,
  coalesce(p.payouts_frozen, false)                   as payouts_frozen
from public.profiles p
left join public.seller_wallets w on w.user_id = p.id
where exists (
  select 1 from kickaccount.marketplace_sales m where m.seller_id = p.id
);

revoke all on kickaccount.marketplace_sellers from public, anon, authenticated;
grant select on kickaccount.marketplace_sellers to kickaccount_reader;
