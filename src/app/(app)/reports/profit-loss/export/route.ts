import type { NextRequest } from "next/server";
import { audit, requireUser } from "@/lib/auth";
import { csvResponse, pounds, toCsv } from "@/lib/csv";
import { loadProfitAndLoss } from "@/lib/data/pnl";
import { lastDay, parsePeriod, refundedNet } from "@/lib/sales-report";

// The P&L summary lines, then every order and overhead behind them.
export async function GET(request: NextRequest) {
  const user = await requireUser();
  const period = parsePeriod(Object.fromEntries(request.nextUrl.searchParams));
  const { pnl, direct, marketplace, overheads } = await loadProfitAndLoss(period);
  await audit(user.id, "pnl.export", { from: period.from, to: lastDay(period) });

  const c = pnl.costOfSales;
  const summary: [string, string, number][] = [
    ["income", "Kickio Direct sales, after refunds", pnl.income.directPence],
    ["income", "Marketplace commission & fees", pnl.income.marketplacePence],
    ["income", "Total income", pnl.income.totalPence],
    ["cost_of_sales", "Shirts sold", -c.shirtsPence],
    ["cost_of_sales", "Postage labels", -c.postagePence],
    ["cost_of_sales", "Card processing", -c.cardFeesPence],
    ["cost_of_sales", "Platform fees", -c.platformFeesPence],
    ["cost_of_sales", "Duty absorbed", -c.dutyAbsorbedPence],
    ["cost_of_sales", "EU duty & handling (PDDP, estimate)", -c.pddpPence],
    ["gross_profit", "Gross profit", pnl.grossProfitPence],
    ...pnl.overheads.lines.map((l): [string, string, number] => ["overheads", l.label, -l.pence]),
    ["net_profit", "Net profit", pnl.netProfitPence],
  ];

  const csv = toCsv(
    [
      "section", "line", "amount_gbp", "date", "id", "status", "country", "income_gbp", "cost_of_goods_gbp",
      "postage_gbp", "card_fee_gbp", "pddp_estimate_gbp", "profit_gbp", "note",
    ],
    [
      ...summary.map(([section, line, p]) => [section, line, pounds(p), "", "", "", "", "", "", "", "", "", "", ""]),
      ...direct.map((e) => [
        "direct_sale", "", "", e.orderedAt, e.orderId, e.status, e.country,
        pounds(e.netRevenuePence - refundedNet(e)),
        pounds(e.costOfSalePence), pounds(e.postageCostPence), pounds(e.stripeFeePence), pounds(e.pddpPence),
        pounds(e.grossProfitPence === null ? null : e.grossProfitPence - e.pddpPence), e.gaps.join(" "),
      ]),
      ...marketplace.map((m) => [
        "marketplace_order", "", "", m.orderedAt, m.orderId, m.status, m.country, pounds(m.netTakePence), "",
        pounds(m.postageCostPence), pounds(m.stripeFeePence), pounds(m.pddpPence), pounds(m.profitPence),
        m.gaps.join(" "),
      ]),
      ...overheads.map((o) => [
        "overhead", o.category, o.amount_gbp, o.incurred_on, o.id, "", "", "", "", "", "", "", "",
        [o.supplier, o.description, o.reference].filter(Boolean).join(" · "),
      ]),
    ],
  );
  return csvResponse(`profit-loss-${period.from}-to-${lastDay(period)}.csv`, csv);
}
