import Link from "next/link";
import { notFound } from "next/navigation";
import { hasRole, requireUser } from "@/lib/auth";
import { loadPayout } from "@/lib/data/stripe";
import { formatGbp } from "@/lib/stock-valuation";
import { lineFor, MOVEMENT_LABELS, MOVEMENT_ORDER } from "@/lib/stripe-recon";
import { voidReconciliationAction } from "./actions";
import { ReconcileForm } from "./reconcile-form";

const PAYOUT = /^po_[A-Za-z0-9]{1,100}$/;

export default async function PayoutPage({ params }: PageProps<"/reports/stripe/payouts/[payoutId]">) {
  const user = await requireUser();
  const { payoutId } = await params;
  if (!PAYOUT.test(payoutId)) notFound();
  const detail = await loadPayout(payoutId);
  if (!detail) notFound();
  const { payout: p, txns, contents, marks } = detail;
  const live = marks.find((m) => !m.voided_at) ?? null;
  const canEdit = hasRole(user, "accountant");
  const m = contents.movements;
  const inside = txns.filter((t) => t.id !== p.balance_transaction_id);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-muted">
            <Link href="/reports/stripe?tab=payouts" className="hover:underline">
              Stripe &amp; cash
            </Link>{" "}
            / Payout
          </p>
          <h1 className="text-2xl font-semibold">
            {formatGbp(Number(p.amount_pence))} <span className="text-base font-normal text-muted">arriving {p.arrival_date}</span>
          </h1>
          <p className="font-mono text-xs text-muted">{p.id}</p>
        </div>
        <a href={`/reports/stripe/payouts/${p.id}/export`} className="btn btn-secondary">
          Export CSV
        </a>
      </div>

      <section className="card space-y-3 p-4">
        <h2 className="text-sm font-medium">Bank match</h2>
        {live ? (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-ok">
              ✓ Matched to the bank statement on {live.bank_date}
              {live.bank_reference ? ` · ref ${live.bank_reference}` : ""}
              {live.note ? ` · ${live.note}` : ""}
            </span>
            {canEdit && (
              <form action={voidReconciliationAction} className="ml-auto flex gap-2">
                <input type="hidden" name="id" value={live.id} />
                <input name="reason" placeholder="Reason" className="input w-40 py-1 text-xs" />
                <button className="btn btn-secondary py-1 text-xs">Undo match</button>
              </form>
            )}
          </div>
        ) : p.status !== "paid" ? (
          <p className="text-sm text-muted">Can be matched once Stripe marks it paid (now: {p.status}).</p>
        ) : canEdit ? (
          <ReconcileForm payoutId={p.id} arrivalDate={p.arrival_date} />
        ) : (
          <p className="text-sm text-muted">Not matched to the bank yet.</p>
        )}
        {marks.some((x) => x.voided_at) && (
          <ul className="text-xs text-muted">
            {marks
              .filter((x) => x.voided_at)
              .map((x) => (
                <li key={x.id}>
                  Earlier match {x.bank_date} undone: {x.void_reason}
                </li>
              ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-medium">What it&apos;s made of</h2>
        {!p.automatic ? (
          <p className="text-sm text-muted">
            A manual payout: Stripe doesn&apos;t say which transactions it covered. It&apos;s simply taken from the balance.
          </p>
        ) : p.contents_count === null ? (
          <p className="text-sm text-muted">Its transactions are listed on the next nightly sync.</p>
        ) : (
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <tbody>
                {MOVEMENT_ORDER.filter((l) => l !== "payouts" && m.lines[l] !== 0).map((l) => (
                  <tr key={l} className="border-b border-border">
                    <td className="px-3 py-2">{MOVEMENT_LABELS[l]}</td>
                    <td className="num px-3 py-2">{formatGbp(m.lines[l])}</td>
                  </tr>
                ))}
                <tr className="border-b border-border font-semibold">
                  <td className="px-3 py-2">Adds up to</td>
                  <td className="num px-3 py-2">{formatGbp(contents.contentsPence)}</td>
                </tr>
                <tr>
                  <td className="px-3 py-2">
                    {contents.differencePence === 0 ? (
                      <span className="text-ok">✓ Equals the payout</span>
                    ) : (
                      <span className="text-warn">
                        {formatGbp(contents.differencePence)} not explained
                        {p.contents_missing ? ` (${p.contents_missing} transactions not synced yet)` : ""}
                      </span>
                    )}
                  </td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </section>

      {inside.length > 0 && (
        <section className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Reference</th>
                <th className="px-3 py-2 text-right">Amount</th>
                <th className="px-3 py-2 text-right">Fee</th>
                <th className="px-3 py-2 text-right">Net</th>
              </tr>
            </thead>
            <tbody>
              {inside.map((t) => (
                <tr key={t.id} className="border-b border-border last:border-0">
                  <td className="px-3 py-2 whitespace-nowrap">
                    {t.created_at.toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "Europe/London" })}
                  </td>
                  <td className="px-3 py-2">{MOVEMENT_LABELS[lineFor(t.reporting_category)]}</td>
                  <td className="px-3 py-2 font-mono text-xs">{t.source_id ?? t.id}</td>
                  <td className="num px-3 py-2">{formatGbp(Number(t.amount_pence))}</td>
                  <td className="num px-3 py-2">{formatGbp(-Number(t.fee_pence))}</td>
                  <td className="num px-3 py-2">{formatGbp(Number(t.net_pence))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
