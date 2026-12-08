import type { NextRequest } from "next/server";
import { audit, requireUser } from "@/lib/auth";
import { csvResponse, pounds, toCsv } from "@/lib/csv";
import { loadSaleEconomics } from "@/lib/data/sales";
import { lastDay, parsePeriod, periodRange, refundedNet } from "@/lib/sales-report";


export async function GET(request: NextRequest) {
  const user = await requireUser();
  const period = parsePeriod(Object.fromEntries(request.nextUrl.searchParams));
  const { from, to } = periodRange(period);
  const rows = await loadSaleEconomics(from, to);
  await audit(user.id, "sales.export", { rows: rows.length, from: period.from, to: lastDay(period) });

  const csv = toCsv(
    [
      "order_id", "listing_id", "ordered_at", "status", "country", "tax_mode", "duty_mode", "ioss_eligible",
      "gross_gbp", "item_gbp", "shipping_gbp", "buyer_fee_gbp", "discount_gbp", "checkout_vat_gbp", "vat_due_gbp", "vat_basis",
      "net_revenue_gbp", "refunded_gross_gbp", "refunded_net_gbp", "refund_source", "duty_collected_gbp",
      "duty_absorbed_gbp", "stripe_fee_gbp", "platform_fees_gbp", "postage_gbp", "landed_cost_gbp",
      "cost_of_sale_gbp", "gross_profit_gbp", "missing",
    ],
    rows.map((e) => [
      e.orderId, e.listingId, e.orderedAt, e.status, e.country, e.taxMode, e.dutyMode, e.iossEligible ? "yes" : "no",
      pounds(e.grossPence), pounds(e.itemPence), pounds(e.shippingPence), pounds(e.buyerFeePence),
      pounds(e.discountPence), pounds(e.checkoutVatPence), pounds(e.vatPence), e.vatBasis, pounds(e.netRevenuePence), pounds(e.refundedPence),
      pounds(refundedNet(e)), e.refundSource, pounds(e.dutyCollectedPence), pounds(e.dutyAbsorbedPence),
      pounds(e.stripeFeePence), pounds(e.platformFeesPence), pounds(e.postageCostPence), pounds(e.landedCostPence),
      pounds(e.costOfSalePence), pounds(e.grossProfitPence), e.gaps.join(" "),
    ]),
  );
  return csvResponse(`sales-${period.from}-to-${lastDay(period)}.csv`, csv);
}
