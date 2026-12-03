-- Kickio Direct's sales, for KickAccount's sales, VAT, duty and IOSS reports.
--
-- One row per order sold by the house seller, from the order and the
-- currency/tax snapshot Kickio captures at checkout. Amounts are pence.
-- No buyer PII: country only, never names, addresses or contact details.
--
-- What the buyer paid (amount_cents) is the listing price
-- (seller_net_gbp_cents) + shipping + Kickio's buyer protection fee, less any
-- discounts or credit. snapshot_vat_gbp_cents is the VAT Kickio calculated at
-- checkout on that total; KickAccount decides the VAT treatment it reports.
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
  -- What the buyer paid and how it splits.
  o.amount_cents,
  o.seller_net_gbp_cents        as item_price_cents,
  o.shipping_cents,
  o.bpf_gbp_cents,
  o.discount_gbp_cents,
  o.code_discount_gbp_cents,
  o.credit_gbp_cents,
  -- Platform charges (zero for the house seller today, kept for completeness).
  o.fee_cents,
  o.application_fee_cents,
  o.commission_gbp_cents,
  o.authentication_fee_gbp_cents,
  -- Outbound postage: quoted at checkout, and the label's actual cost.
  o.provider_shipping_cents,
  o.shipment_cost_cents,
  o.return_state,
  o.return_received_at,
  -- Tax and customs, as captured at checkout.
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
  s.captured_at                 as snapshot_captured_at
from public.orders o
join kickaccount.house_sellers h on h.seller_id = o.seller_id
left join public.order_currency_snapshot s on s.order_id = o.id
where o.status::text not in ('pending_payment', 'cancelled');

grant select on kickaccount.house_sales to kickaccount_reader;
