import "server-only";
import { kickioStockItems } from "../kickio";
import { BOOKS_START } from "../sales";
import { londonMidnight } from "../sales-report";
import { isInStock, valueItem, type CostComponentRow, type ValuedItem } from "../stock-valuation";
import {
  gasQuarters,
  londonDate,
  purchaseFlags,
  type PurchaseFlag,
  type Quarter,
  quartersBetween,
  saleVat,
  vatSummary,
} from "../vat";
import { loadSaleEconomics } from "./sales";
import { loadActiveComponents } from "./stock";


export async function loadVatReport(quarter: Quarter) {
  const [rows, components, economics] = await Promise.all([
    kickioStockItems({}),
    loadActiveComponents(),
    loadSaleEconomics(londonMidnight(BOOKS_START), londonMidnight(quarter.to)),
  ]);
  const byListing = new Map<string, CostComponentRow[]>();
  for (const c of components) byListing.set(c.listing_id, [...(byListing.get(c.listing_id) ?? []), c]);

  const now = new Date();
  const items = new Map<string, ValuedItem>();
  for (const r of rows) items.set(r.listing_id, valueItem(r, byListing.get(r.listing_id) ?? [], now));

  const sales = economics.map((e) => saleVat(e, items.get(e.listingId)));
  const purchases = [...items.values()];

  // GAS carries a negative margin forward, so every quarter since the books
  // started is worked out to get this one's brought-forward figure.
  // GAS starts with the books: purchases before then aren't in any quarter.
  const quarters = quartersBetween(BOOKS_START, quarter);
  const gas = gasQuarters(sales, purchases, quarters.length ? quarters : [quarter]);
  const gasThis = gas[gas.length - 1];

  const inQuarter = sales.filter((s) => {
    const d = londonDate(s.orderedAt);
    return d >= quarter.from && d < quarter.to;
  });
  const summary = vatSummary(quarter, inQuarter, gasThis, purchases);

  // Record-keeping: the accountant's main priority. Stock on hand, by gap.
  const onHand = rows.filter(isInStock).map((r) => items.get(r.listing_id)!);
  const records = {
    onHand: onHand.length,
    flags: {} as Record<PurchaseFlag, number>,
    undatedGasPurchases: purchases.filter((p) => p.vatTreatment === "gas" && p.purchasePence !== null && !p.purchaseDate)
      .length,
  };
  for (const i of onHand) for (const f of purchaseFlags(i)) records.flags[f] = (records.flags[f] ?? 0) + 1;

  return { quarter, gas, sales: inQuarter, summary, records, items };
}
