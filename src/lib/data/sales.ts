import "server-only";
import { accounts } from "../db";
import { kickioSales, kickioStockItems } from "../kickio";
import { allocateStripe, saleEconomics, type SaleEconomics, isTestOrder, type StripeTxn, TRADING_START } from "../sales";
import { londonMidnight } from "../sales-report";
import { isInStock, valueItem } from "../stock-valuation";
import { saleVat, saleVatDue } from "../vat";
import { loadActiveComponents } from "./stock";

// Kickio Direct's sales ordered in [from, to), with Stripe fees and refunds
// and each item's landed cost: the shared input for the sales, VAT, duty and
// IOSS reports.
export async function loadSaleEconomics(from: Date, to: Date): Promise<SaleEconomics[]> {
  // Orders before Kickio opened were tests and aren't part of the accounts.
  const opened = londonMidnight(TRADING_START);
  if (from < opened) from = opened;
  if (from >= to) return [];
  const sales = (await kickioSales(from, to)).filter((s) => !isTestOrder(s));
  if (sales.length === 0) return [];

  const listingIds = [...new Set(sales.map((s) => s.listing_id))];
  const pis = [...new Set(sales.map((s) => s.payment_intent_id).filter((p): p is string => p !== null))];
  const sql = accounts();
  const [items, components, txns] = await Promise.all([
    kickioStockItems({ listing_ids: listingIds }),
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
    const valued = row
      ? valueItem(row, components.filter((c) => c.listing_id === s.listing_id), new Date())
      : undefined;
    const item = row && valued ? { landedCostPence: valued.unitCostPence, backInStock: isInStock(row) } : undefined;
    // No Stripe rows for the order leaves its fee as a gap rather than zero:
    // it may not be synced yet, or may have been paid some other way.
    const checkout = saleEconomics(s, stripe.get(s.order_id), item);
    // UK sales: take off the VAT actually due under the shirt's scheme, not
    // Kickio's 20% of the whole order. Worked out on the full sale; refunds
    // are netted off afterwards. EU (IOSS) VAT stays as charged: it's owed.
    if ((s.country_code ?? "GB").toUpperCase() !== "GB") return checkout;
    const due = saleVatDue(saleVat({ ...checkout, refundedPence: 0 }, valued));
    return saleEconomics(s, stripe.get(s.order_id), item, due);
  });
}

export async function stripeSyncedTo(): Promise<Date | null> {
  const [row] = await accounts()<{ synced_to: Date | null }[]>`
    select synced_to from accounting.sync_runs where job = 'stripe_balance_transactions'
  `;
  return row?.synced_to ?? null;
}
