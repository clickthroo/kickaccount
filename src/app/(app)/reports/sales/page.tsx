import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { loadSaleEconomics } from "@/lib/data/sales";
import { lastDay, parsePeriod, periodRange, presetPeriods, refundedNet, salesTotals } from "@/lib/sales-report";
import { formatGbp } from "@/lib/stock-valuation";

const TAX_MODES: Record<string, string> = {
  uk_vat: "UK VAT",
  eu_ioss: "EU (IOSS)",
  import_ddp: "Export, duty paid",
  unknown: "Not recorded",
};

const GAP_LABELS: Record<string, string> = {
  stripe: "Stripe fee",
  landed_cost: "Landed cost",
  postage_cost: "Postage cost",
  snapshot: "GBP snapshot",
};

export default async function SalesReportPage({ searchParams }: PageProps<"/reports/sales">) {
  await requireUser();
  const period = parsePeriod(await searchParams);
  const { from, to } = periodRange(period);
  const rows = await loadSaleEconomics(from, to);
  const t = salesTotals(rows);
  const exportQuery = `?from=${period.from}&to=${lastDay(period)}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Sales &amp; gross profit</h1>
          <p className="text-sm text-muted">
            Kickio Direct sales ordered {fmtDay(period.from)} to {fmtDay(lastDay(period))}
            {period.key === "custom" ? "" : ` (${period.label})`}, UK time. Revenue is ex the VAT actually due: on a GAS or margin-scheme shirt, 1/6 of its own margin; on delivery, fees and standard-rated stock, 20%; gross profit is revenue less refunds,
            Stripe and platform fees, postage, absorbed duty and the item&apos;s landed cost. Books start 1 Jan 2026; test orders (before Kickio opened on 10 Nov 2026, or for the £1 test listing) are left out.
          </p>
        </div>
        <a href={`/reports/sales/export${exportQuery}`} className="btn btn-secondary">
          Export CSV
        </a>
      </div>

      <form className="card flex flex-wrap items-end gap-3 p-3 text-sm">
        <div className="flex flex-wrap gap-2">
          {presetPeriods().map((p) => (
            <Link
              key={p.key}
              href={`/reports/sales?period=${p.key}`}
              className={`btn ${p.key === period.key ? "" : "btn-secondary"}`}
            >
              {p.label}
            </Link>
          ))}
        </div>
        <label>
          From
          <input type="date" name="from" defaultValue={period.from} className="input mt-1" required />
        </label>
        <label>
          To
          <input type="date" name="to" defaultValue={lastDay(period)} className="input mt-1" required />
        </label>
        <button className="btn">Show</button>
      </form>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Sales" value={String(t.sales)} note={`${t.refunded} refunded · gross ${formatGbp(t.grossPence)}`} />
        <Stat
          label="Net revenue ex VAT"
          value={formatGbp(t.netRevenuePence - t.refundedNetPence)}
          note={`after ${formatGbp(t.refundedNetPence)} refunded`}
        />
        <Stat
          label="Gross profit"
          value={formatGbp(t.grossProfitPence)}
          note={t.missingCost ? `excludes ${t.missingCost} uncosted sales` : "all sales costed"}
          warn={t.grossProfitPence < 0}
        />
        <Stat
          label="Margin"
          value={t.marginPct === null ? "—" : `${t.marginPct}%`}
          note="of net revenue on costed sales"
          warn={t.marginPct !== null && t.marginPct < 0}
        />
      </section>

      {t.missingCost > 0 && (
        <p className="rounded-md bg-warn-bg p-3 text-sm text-warn">
          {t.missingCost} sales ({formatGbp(t.missingCostNetRevenuePence)} net revenue) have no landed cost, so
          they&apos;re left out of gross profit and margin. Add a purchase price on the item&apos;s stock page.
        </p>
      )}
      {t.stripeMissing > 0 && (
        <p className="rounded-md bg-warn-bg p-3 text-sm text-warn">
          Stripe fees aren&apos;t synced yet, so {t.stripeMissing} of {t.sales} sales show no card fee and gross profit
          is overstated by that amount (typically about 1.5% + 20p a sale). Refunds come from the order status until
          Stripe is connected.
        </p>
      )}

      <section className="grid gap-4 lg:grid-cols-3">
        <Breakdown
          title="Revenue"
          rows={[
            ["Gross paid by buyers", formatGbp(t.grossPence)],
            ["VAT due (GAS / margin / standard)", formatGbp(-t.vatPence)],
            ["Net revenue", formatGbp(t.netRevenuePence)],
            ["Refunded (ex VAT)", formatGbp(-t.refundedNetPence)],
            ["Net revenue after refunds", formatGbp(t.netRevenuePence - t.refundedNetPence)],
          ]}
        />
        <Breakdown
          title="Costs (costed sales)"
          rows={[
            ["Landed cost of goods sold", formatGbp(t.costOfSalesPence)],
            ["Postage", formatGbp(t.postagePence)],
            ["Stripe fees", t.stripeMissing === t.sales && t.sales > 0 ? "not synced" : formatGbp(t.stripeFeesPence)],
            ["Platform fees", formatGbp(t.platformFeesPence)],
            ["Duty absorbed", formatGbp(t.dutyAbsorbedPence)],
          ]}
        />
        <Breakdown
          title="By tax treatment (net after refunds)"
          rows={Object.entries(t.byTaxMode).map(([mode, v]) => [
            `${TAX_MODES[mode] ?? mode} · ${v.sales} sales`,
            formatGbp(v.netRevenuePence),
          ])}
        />
      </section>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-3 py-2">Ordered</th>
              <th className="px-3 py-2">Item</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">Dest.</th>
              <th className="px-3 py-2 text-right">Gross</th>
              <th className="px-3 py-2 text-right">Net</th>
              <th className="px-3 py-2 text-right">Refunded</th>
              <th className="px-3 py-2 text-right">Fees</th>
              <th className="px-3 py-2 text-right">Postage</th>
              <th className="px-3 py-2 text-right">Cost</th>
              <th className="px-3 py-2 text-right">Gross profit</th>
              <th className="px-3 py-2">Missing</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={12} className="px-3 py-6 text-center text-muted">
                  No sales in this period.
                </td>
              </tr>
            )}
            {rows.map((e) => (
              <tr key={e.orderId} className="border-b border-border last:border-0">
                <td className="px-3 py-2 whitespace-nowrap">
                  {new Date(e.orderedAt).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "Europe/London" })}
                </td>
                <td className="px-3 py-2">
                  <Link href={`/stock/${e.listingId}`} className="hover:underline">
                    {e.listingId.slice(0, 8)}
                  </Link>
                </td>
                <td className="px-3 py-2">{e.status}</td>
                <td className="px-3 py-2">{e.country ?? "—"}</td>
                <td className="num px-3 py-2">{formatGbp(e.grossPence)}</td>
                <td className="num px-3 py-2">{formatGbp(e.netRevenuePence)}</td>
                <td className="num px-3 py-2">{e.refundedPence ? formatGbp(-refundedNet(e)) : "—"}</td>
                <td className="num px-3 py-2">
                  {e.stripeFeePence === null && e.platformFeesPence === 0
                    ? "—"
                    : formatGbp((e.stripeFeePence ?? 0) + e.platformFeesPence)}
                </td>
                <td className="num px-3 py-2">{formatGbp(e.postageCostPence)}</td>
                <td className="num px-3 py-2">{formatGbp(e.costOfSalePence)}</td>
                <td className={`num px-3 py-2 ${e.grossProfitPence !== null && e.grossProfitPence < 0 ? "text-warn" : ""}`}>
                  {formatGbp(e.grossProfitPence)}
                </td>
                <td className="px-3 py-2 text-xs text-muted">{e.gaps.map((g) => GAP_LABELS[g] ?? g).join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function fmtDay(d: string): string {
  return new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" });
}

function Stat({ label, value, note, warn }: { label: string; value: string; note?: string; warn?: boolean }) {
  return (
    <div className="card p-4">
      <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums ${warn ? "text-warn" : ""}`}>{value}</p>
      {note && <p className="mt-1 text-xs text-muted">{note}</p>}
    </div>
  );
}

function Breakdown({ title, rows }: { title: string; rows: [string, string][] }) {
  return (
    <div className="card p-4">
      <h2 className="text-sm font-medium">{title}</h2>
      <dl className="mt-2 space-y-1 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="text-muted">{k}</dt>
            <dd className="num">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
