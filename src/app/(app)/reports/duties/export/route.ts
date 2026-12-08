import type { NextRequest } from "next/server";
import { audit, requireUser } from "@/lib/auth";
import { csvResponse, pounds, toCsv } from "@/lib/csv";
import { loadDutiesReport } from "@/lib/data/duties";
import { lastDay, parsePeriod } from "@/lib/sales-report";

// One CSV: orders sent abroad, then imported stock.
export async function GET(request: NextRequest) {
  const user = await requireUser();
  const period = parsePeriod(Object.fromEntries(request.nextUrl.searchParams));
  const { outbound, imports } = await loadDutiesReport(period);
  const importRows = [...imports.items, ...imports.undated];
  await audit(user.id, "duties.export", {
    orders: outbound.length,
    imports: importRows.length,
    from: period.from,
    to: lastDay(period),
  });

  const csv = toCsv(
    [
      "kind", "date", "order_id", "listing_id", "country", "tax_mode", "duty_mode", "status", "shipped",
      "customs_value_gbp", "duty_collected_gbp", "duty_absorbed_gbp", "destination_tax_gbp", "purchase_gbp",
      "import_duty_gbp", "import_vat_gbp",
    ],
    [
      ...outbound.map((o) => [
        "order_abroad", o.orderedAt, o.orderId, o.listingId, o.country, o.taxMode, o.dutyMode, o.status,
        o.shipped ? "yes" : "no", pounds(o.customsGoodsPence), pounds(o.dutyCollectedPence),
        pounds(o.dutyAbsorbedPence), pounds(o.destinationTaxPence), "", "", "",
      ]),
      ...importRows.map((i) => [
        "import", i.purchaseDate, "", i.listingId, "", "", "", "", "", "", "", "", "", pounds(i.purchasePence),
        pounds(i.dutyPence), pounds(i.importVatPence),
      ]),
    ],
  );
  return csvResponse(`duties-${period.from}-to-${lastDay(period)}.csv`, csv);
}
