import type { NextRequest } from "next/server";
import { audit, requireUser } from "@/lib/auth";
import { csvResponse, pounds, toCsv } from "@/lib/csv";
import { loadVatReport } from "@/lib/data/vat";
import { parseQuarter } from "@/lib/vat-labels";

export async function GET(request: NextRequest) {
  const user = await requireUser();
  const quarter = parseQuarter(Object.fromEntries(request.nextUrl.searchParams));
  const { sales, items } = await loadVatReport(quarter);
  await audit(user.id, "vat.export", { rows: sales.length, quarter: quarter.key });

  const csv = toCsv(
    [
      "order_id", "listing_id", "stock_code", "ordered_at", "status", "country", "vat_treatment", "kept_share",
      "goods_gbp", "delivery_and_fee_gbp", "purchase_gbp", "purchase_source", "purchase_date", "condition",
      "margin_gbp", "goods_vat_gbp", "delivery_and_fee_vat_gbp", "checkout_vat_gbp", "flags",
    ],
    sales.map((v) => {
      const i = items.get(v.listingId);
      return [
        v.orderId, v.listingId, i?.stockCode, v.orderedAt, v.status, v.country, v.treatment, v.keptShare.toFixed(4),
        pounds(v.goodsPence), pounds(v.otherPence), pounds(v.purchasePence), i?.purchaseSource, i?.purchaseDate,
        i?.condition, pounds(v.marginPence), v.treatment === "gas" ? "pooled" : pounds(v.goodsVatPence),
        pounds(v.otherVatPence), pounds(v.checkoutVatPence), v.flags.join(" "),
      ];
    }),
  );
  return csvResponse(`vat-${quarter.key}.csv`, csv);
}
