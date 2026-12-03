import "server-only";
import { accounts, kickio } from "../db";
import { allocateStripe, type HouseSaleRow, saleEconomics, type SaleEconomics, type StripeTxn } from "../sales";
import { isInStock, type KickioStockRow, valueItem } from "../stock-valuation";
import { loadActiveComponents } from "./stock";

// Kickio Direct's sales ordered in [from, to), with Stripe fees and refunds
// and each item's landed cost: the shared input for the sales, VAT, duty and
// IOSS reports.
export async function loadSaleEconomics(from: Date, to: Date): Promise<SaleEconomics[]> {
  const sales = await kickio()<HouseSaleRow[]>`
    select order_id, listing_id, checkout_group_id, status, ordered_at, shipped_at, completed_at,
           quantity, currency, payment_intent_id, amount_cents, item_price_cents, shipping_cents,
           discount_gbp_cents, code_discount_gbp_cents, credit_gbp_cents, fee_cents,
           application_fee_cents, commission_gbp_cents, authentication_fee_gbp_cents,
           provider_shipping_cents, shipment_cost_cents, return_received_at, country_code,
           tax_mode, duty_mode, ioss_eligible, vat_included, vat_rate_pct, snapshot_vat_gbp_cents,
           duty_gbp_cents, customs_goods_gbp_cents, absorbed_gbp_cents, base_gbp_cents,
           display_currency, display_total_cents
    from kickaccount.house_sales
    where deleted_at is null and ordered_at >= ${from} and ordered_at < ${to}
    order by ordered_at
  `;
  if (sales.length === 0) return [];

  const listingIds = [...new Set(sales.map((s) => s.listing_id))];
  const pis = [...new Set(sales.map((s) => s.payment_intent_id).filter((p): p is string => p !== null))];
  const sql = accounts();
  const [items, components, txns] = await Promise.all([
    kickio()<KickioStockRow[]>`
      select listing_id, title, team, season, player_name, size, condition, status,
             stock_quantity, price_cents, currency, created_at, deleted_at,
             cost_price_gbp, purchase_date, purchase_source, stock_code, checked_in_at, location
      from kickaccount.house_stock_items where listing_id in ${kickio()(listingIds)}
    `,
    loadActiveComponents(listingIds),
    pis.length === 0
      ? Promise.resolve([] as StripeTxn[])
      : sql<StripeTxn[]>`
          select type, amount_pence, fee_pence, currency, payment_intent_id
          from accounting.stripe_balance_transactions where payment_intent_id in ${sql(pis)}
        `,
  ]);

  const stripe = allocateStripe(sales, txns);
  const byListing = new Map(items.map((i) => [i.listing_id, i]));
  return sales.map((s) => {
    const row = byListing.get(s.listing_id);
    const item = row
      ? {
          landedCostPence: valueItem(row, components.filter((c) => c.listing_id === s.listing_id), new Date()).unitCostPence,
          backInStock: isInStock(row),
        }
      : undefined;
    // No Stripe rows for the order leaves its fee as a gap rather than zero:
    // it may not be synced yet, or may have been paid some other way.
    return saleEconomics(s, stripe.get(s.order_id), item);
  });
}

export async function stripeSyncedTo(): Promise<Date | null> {
  const [row] = await accounts()<{ synced_to: Date | null }[]>`
    select synced_to from accounting.sync_runs where job = 'stripe_balance_transactions'
  `;
  return row?.synced_to ?? null;
}
