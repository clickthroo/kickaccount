-- Marketplace orders and actual postage labels, for KickAccount's profit and
-- loss and EU (Royal Mail PDDP) reports.
--
-- 1. house_sales gains the postage label Kickio bought for each order (its
--    actual cost and the carrier service, e.g. royal_mail_intl_tracked_pddp).
--    Columns are appended, so existing readers are unaffected.
-- 2. marketplace_sales: every order sold by a seller other than Kickio
--    Direct, with what the buyer paid, what the seller is due, Kickio's fees
--    and the label. Kickio keeps the difference between the buyer's payment
--    and the seller's net. No PII: no buyer or seller ids, names or
--    addresses; country only.

create or replace view kickaccount.house_sales as
select
  o.id                          as order_id,
  o.listing_id,
  o.checkout_group_id,
  o.bundle_id,
  o.status::text                as status,
  o.created_at                  as ordered_at,
  o.shipped_at,
  o.delivered_at,
  o.completed_at,
  o.updated_at,
  o.deleted_at,
  o.quantity,
  o.currency,
  o.payment_intent_id,
  o.fulfillment_mode,
  o.amount_cents,
  o.seller_net_gbp_cents        as item_price_cents,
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
  o.return_state,
  o.return_received_at,
  s.country_code,
  s.tax_mode,
  s.duty_mode,
  s.ioss_eligible,
  s.vat_included,
  s.vat_rate_pct,
  s.vat_gbp_cents               as snapshot_vat_gbp_cents,
  s.duty_gbp_cents,
  s.customs_goods_gbp_cents,
  s.absorbed_gbp_cents,
  s.base_gbp_cents,
  s.shipping_gbp_cents,
  s.display_currency,
  s.display_total_cents,
  s.fx_rate,
  s.captured_at                 as snapshot_captured_at,
  -- Appended: the postage label bought for the order.
  sh.cost_cents                 as label_cost_cents,
  sh.service_code               as label_service
from public.orders o
join kickaccount.house_sellers h on h.seller_id = o.seller_id
left join public.order_currency_snapshot s on s.order_id = o.id
left join lateral (
  select x.cost_cents, x.service_code
  from public.shipments x
  where x.order_id = o.id
  order by x.created_at desc
  limit 1
) sh on true
where o.status::text not in ('pending_payment', 'cancelled');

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
  sh.service_code               as label_service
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
