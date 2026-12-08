import type { NextRequest } from "next/server";
import { audit, requireUser } from "@/lib/auth";
import { csvResponse, pounds, toCsv } from "@/lib/csv";
import { loadStripeReport } from "@/lib/data/stripe";
import { lastDay, parsePeriod } from "@/lib/sales-report";
import { lineFor, MOVEMENT_LABELS, MOVEMENT_ORDER, xeroLines } from "@/lib/stripe-recon";

// format=xero: a bank statement for a "Stripe" account in Xero (Date, Amount,
// Payee, Description, Reference). Otherwise the reconciliation summary and
// every transaction in the period.
export async function GET(request: NextRequest) {
  const user = await requireUser();
  const params = Object.fromEntries(request.nextUrl.searchParams);
  const period = parsePeriod(params);
  const r = await loadStripeReport(period);
  const xero = params.format === "xero";
  await audit(user.id, "stripe.export", { format: xero ? "xero" : "summary", from: period.from, to: lastDay(period) });

  if (xero) {
    const csv = toCsv(
      ["Date", "Amount", "Payee", "Description", "Reference"],
      xeroLines(r.txnsInPeriod).map((l) => [l.date, pounds(l.amountPence), l.payee, l.description, l.reference]),
    );
    return csvResponse(`stripe-xero-${period.from}-to-${lastDay(period)}.csv`, csv);
  }

  const summary: [string, number | null][] = [
    [`Opening balance ${period.from}`, r.balanceKnown ? r.opening : null],
    ...MOVEMENT_ORDER.map((l): [string, number] => [MOVEMENT_LABELS[l], r.movements.lines[l]]),
    [`Closing balance ${lastDay(period)}`, r.balanceKnown ? r.closing : null],
  ];
  const csv = toCsv(
    ["section", "line", "date", "transaction_id", "type", "source_id", "payout_id", "amount_gbp", "fee_gbp", "net_gbp"],
    [
      ...summary.map(([line, p]) => ["summary", line, "", "", "", "", "", pounds(p), "", ""]),
      ...r.txnsInPeriod.map((t) => [
        "transaction", MOVEMENT_LABELS[lineFor(t.reporting_category)], t.created_at.toISOString(), t.id, t.type,
        t.source_id, t.payout_id, pounds(Number(t.amount_pence)), pounds(Number(t.fee_pence)), pounds(Number(t.net_pence)),
      ]),
    ],
  );
  return csvResponse(`stripe-${period.from}-to-${lastDay(period)}.csv`, csv);
}
