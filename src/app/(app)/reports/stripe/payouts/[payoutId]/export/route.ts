import { notFound } from "next/navigation";
import { audit, requireUser } from "@/lib/auth";
import { csvResponse, pounds, toCsv } from "@/lib/csv";
import { loadPayout } from "@/lib/data/stripe";
import { lineFor, MOVEMENT_LABELS } from "@/lib/stripe-recon";

const PAYOUT = /^po_[A-Za-z0-9]{1,100}$/;

export async function GET(_request: Request, { params }: RouteContext<"/reports/stripe/payouts/[payoutId]/export">) {
  const user = await requireUser();
  const { payoutId } = await params;
  if (!PAYOUT.test(payoutId)) notFound();
  const detail = await loadPayout(payoutId);
  if (!detail) notFound();
  await audit(user.id, "stripe_payout.export", { payoutId });
  const csv = toCsv(
    ["payout_id", "arrival_date", "created_at", "transaction_id", "line", "type", "source_id", "amount_gbp", "fee_gbp", "net_gbp"],
    detail.txns.map((t) => [
      payoutId, detail.payout.arrival_date, t.created_at.toISOString(), t.id, MOVEMENT_LABELS[lineFor(t.reporting_category)],
      t.type, t.source_id, pounds(Number(t.amount_pence)), pounds(Number(t.fee_pence)), pounds(Number(t.net_pence)),
    ]),
  );
  return csvResponse(`stripe-payout-${payoutId}.csv`, csv);
}
