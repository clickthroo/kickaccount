import "server-only";
import { importsInPeriod, isOverseas, outboundOrder, outboundTotals, type ImportedItem } from "../duties";
import { kickioStockItems } from "../kickio";
import { type Period, periodRange } from "../sales-report";
import { valueItem } from "../stock-valuation";
import { loadSaleEconomics } from "./sales";
import { loadActiveComponents } from "./stock";

export async function loadDutiesReport(period: Period) {
  const { from, to } = periodRange(period);
  const [economics, components] = await Promise.all([loadSaleEconomics(from, to), loadActiveComponents()]);

  const outbound = economics.filter(isOverseas).map(outboundOrder);

  // Only shirts with import costs recorded are needed from Kickio.
  const importIds = [
    ...new Set(components.filter((c) => c.component === "import_duty" || c.component === "import_vat").map((c) => c.listing_id)),
  ];
  const rows = importIds.length ? await kickioStockItems({ listing_ids: importIds }) : [];
  const now = new Date();
  const imported: ImportedItem[] = rows.map((r) => {
    const v = valueItem(r, components.filter((c) => c.listing_id === r.listing_id), now);
    return {
      listingId: v.listingId,
      stockCode: v.stockCode,
      title: v.title,
      purchaseDate: v.purchaseDate,
      purchasePence: v.purchasePence,
      dutyPence: v.dutyPence,
      importVatPence: v.importVatPence,
    };
  });

  return { outbound, outboundTotals: outboundTotals(outbound), imports: importsInPeriod(imported, period.from, period.to) };
}
