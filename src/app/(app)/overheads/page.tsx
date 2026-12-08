import Link from "next/link";
import { hasRole, requireUser } from "@/lib/auth";
import { loadOverheads } from "@/lib/data/pnl";
import { OVERHEAD_CATEGORIES } from "@/lib/pnl";
import { lastDay, londonToday, parsePeriod, presetPeriods } from "@/lib/sales-report";
import { formatGbp, toPence } from "@/lib/stock-valuation";
import { voidOverheadAction } from "./actions";
import { AddOverheadForm } from "./add-overhead-form";

export default async function OverheadsPage({ searchParams }: PageProps<"/overheads">) {
  const user = await requireUser();
  const period = parsePeriod(await searchParams);
  const rows = await loadOverheads(period.from, lastDay(period), true);
  const canEdit = hasRole(user, "accountant");
  const live = rows.filter((r) => !r.voided_at);
  const total = live.reduce((a, r) => a + (toPence(r.amount_gbp) ?? 0), 0);
  const vat = live.reduce((a, r) => a + (toPence(r.vat_gbp) ?? 0), 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Overheads</h1>
        <p className="text-sm text-muted">
          {period.label}: running costs that aren&apos;t tied to a sale. They feed the{" "}
          <Link href={`/reports/profit-loss?from=${period.from}&to=${lastDay(period)}`} className="underline">
            profit &amp; loss
          </Link>
          . Enter the cost excluding any VAT you&apos;ll reclaim; a mistake is voided, not edited.
        </p>
      </div>

      {canEdit && <AddOverheadForm today={londonToday()} />}

      <div className="flex flex-wrap gap-2 text-sm">
        {presetPeriods().map((p) => (
          <Link key={p.key} href={`/overheads?period=${p.key}`} className={`btn ${p.key === period.key ? "" : "btn-secondary"}`}>
            {p.label}
          </Link>
        ))}
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-3 py-2">Date</th>
              <th className="px-3 py-2">Category</th>
              <th className="px-3 py-2">Supplier</th>
              <th className="px-3 py-2">Description</th>
              <th className="px-3 py-2">Invoice</th>
              <th className="px-3 py-2 text-right">Cost</th>
              <th className="px-3 py-2 text-right">VAT</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-muted">
                  No overheads recorded in this period.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} className={`border-b border-border last:border-0 ${r.voided_at ? "text-muted line-through" : ""}`}>
                <td className="px-3 py-2 whitespace-nowrap">{r.incurred_on}</td>
                <td className="px-3 py-2">{OVERHEAD_CATEGORIES[r.category]}</td>
                <td className="px-3 py-2">{r.supplier ?? "—"}</td>
                <td className="px-3 py-2">{r.description}</td>
                <td className="px-3 py-2">{r.reference ?? "—"}</td>
                <td className="num px-3 py-2">{formatGbp(toPence(r.amount_gbp))}</td>
                <td className="num px-3 py-2">{formatGbp(toPence(r.vat_gbp))}</td>
                <td className="px-3 py-2 text-right no-underline">
                  {r.voided_at ? (
                    <span className="text-xs">void: {r.void_reason}</span>
                  ) : (
                    canEdit && (
                      <form action={voidOverheadAction} className="flex justify-end gap-2">
                        <input type="hidden" name="id" value={r.id} />
                        <input name="reason" placeholder="Reason" className="input w-32 py-1 text-xs" />
                        <button className="btn btn-secondary py-1 text-xs">Void</button>
                      </form>
                    )
                  )}
                </td>
              </tr>
            ))}
            {live.length > 1 && (
              <tr className="border-t border-border font-medium">
                <td colSpan={5} className="px-3 py-2">
                  Total
                </td>
                <td className="num px-3 py-2">{formatGbp(total)}</td>
                <td className="num px-3 py-2">{formatGbp(vat)}</td>
                <td />
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
