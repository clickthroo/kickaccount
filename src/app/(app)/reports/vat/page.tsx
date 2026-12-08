import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { loadVatReport } from "@/lib/data/vat";
import { londonToday } from "@/lib/sales-report";
import { formatGbp } from "@/lib/stock-valuation";
import { FLAG_LABELS, parseQuarter, recentQuarters, RECORD_FLAGS, SALE_TREATMENT_LABELS } from "@/lib/vat-labels";
import type { SaleVatTreatment } from "@/lib/vat";

export default async function VatReportPage({ searchParams }: PageProps<"/reports/vat">) {
  await requireUser();
  const quarter = parseQuarter(await searchParams);
  const { gas, sales, summary: s, records } = await loadVatReport(quarter);
  const inProgress = londonToday() < quarter.to;
  const overCharged = s.checkoutVatPence - s.outputVatPence;
  const noRecord = s.byTreatment.unknown?.sales ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">VAT: margin scheme &amp; GAS</h1>
          <p className="text-sm text-muted">
            Working figures for the VAT quarter {quarter.label}
            {inProgress ? " (in progress)" : ""}, for Kickio Direct sales. For your accountant to check before filing;
            not a VAT return. Books start 1 Jan 2026; test orders (before Kickio opened on 10 Nov 2026, or for the £1 test listing) are left out.
          </p>
        </div>
        <a href={`/reports/vat/export?q=${quarter.key}`} className="btn btn-secondary">
          Export CSV
        </a>
      </div>

      <form className="card flex flex-wrap items-end gap-3 p-3 text-sm">
        <label>
          VAT quarter
          <select name="q" defaultValue={quarter.key} className="input mt-1">
            {recentQuarters().map((q) => (
              <option key={q.key} value={q.key}>
                {q.label}
              </option>
            ))}
          </select>
        </label>
        <button className="btn">Show</button>
        <p className="text-xs text-muted">Quarters assumed to end in March, June, September and December.</p>
      </form>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Output VAT due" value={formatGbp(s.outputVatPence)} note={`${s.sales} sales in the quarter`} />
        <Stat
          label="GAS VAT"
          value={formatGbp(s.gas.vatPence)}
          note={`margin ${formatGbp(s.gas.marginPence)}${s.gas.carriedForwardPence < 0 ? ` · ${formatGbp(-s.gas.carriedForwardPence)} loss carried forward` : ""}`}
        />
        <Stat
          label="Kickio’s 20% figure (not owed)"
          value={formatGbp(s.checkoutVatPence)}
          note={overCharged > 0 ? `${formatGbp(overCharged)} more than due under the schemes` : "Kickio's 20% of every UK order"}
        />
        <Stat
          label="Input VAT (estimate)"
          value={formatGbp(s.inputVat.vatReceiptsPence + s.inputVat.importPence)}
          note="VAT receipts from VAT-registered sellers + import VAT"
        />
      </section>

      {noRecord > 0 && (
        <p className="rounded-md bg-warn-bg p-3 text-sm text-warn">
          {noRecord} of {s.sales} sales have no purchase record, so they can&apos;t be shown to qualify for GAS or the
          margin scheme and are counted at full 20% VAT ({formatGbp(s.unknownGoodsVatPence)}). Add each shirt&apos;s
          purchase price, date and source to bring this down.
        </p>
      )}
      {(s.flags.export_evidence ?? 0) > 0 && (
        <p className="rounded-md bg-warn-bg p-3 text-sm text-warn">
          {s.flags.export_evidence} zero-rated overseas sales haven&apos;t shipped, so there&apos;s no proof of export yet.
        </p>
      )}

      <section className="grid gap-4 lg:grid-cols-3">
        <Breakdown
          title="Output VAT"
          rows={[
            ["GAS (quarter margin × 1/6)", formatGbp(s.gas.vatPence)],
            ["Margin scheme (items over £500)", formatGbp(s.marginVatPence)],
            ["Standard-rated goods", formatGbp(s.standardGoodsVatPence)],
            ["No purchase record (at 20%)", formatGbp(s.unknownGoodsVatPence)],
            ["Delivery & buyer fees (at 20%)", formatGbp(s.otherVatPence)],
            ["Total output VAT", formatGbp(s.outputVatPence)],
          ]}
        />
        <Breakdown
          title="Sales by VAT treatment (goods, VAT-inclusive)"
          rows={Object.entries(s.byTreatment).map(([k, v]) => [
            `${SALE_TREATMENT_LABELS[k as SaleVatTreatment]} · ${v.sales}`,
            formatGbp(v.goodsPence),
          ])}
        />
        <Breakdown
          title={`Purchase records · ${records.onHand} shirts in stock`}
          rows={RECORD_FLAGS.map((f) => [FLAG_LABELS[f], String(records.flags[f] ?? 0)])}
        />
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-medium">Global Accounting Scheme by quarter</h2>
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2">Quarter</th>
                <th className="px-3 py-2 text-right">GAS sales</th>
                <th className="px-3 py-2 text-right">GAS purchases</th>
                <th className="px-3 py-2 text-right">Brought forward</th>
                <th className="px-3 py-2 text-right">Margin</th>
                <th className="px-3 py-2 text-right">VAT</th>
                <th className="px-3 py-2 text-right">Carried forward</th>
              </tr>
            </thead>
            <tbody>
              {gas.slice(-8).map((g) => (
                <tr key={g.quarter.key} className={`border-b border-border last:border-0 ${g.quarter.key === quarter.key ? "font-medium" : ""}`}>
                  <td className="px-3 py-2">
                    <Link href={`/reports/vat?q=${g.quarter.key}`} className="hover:underline">
                      {g.quarter.label}
                    </Link>
                  </td>
                  <td className="num px-3 py-2">{formatGbp(g.salesPence)}</td>
                  <td className="num px-3 py-2">{formatGbp(g.purchasesPence)}</td>
                  <td className="num px-3 py-2">{formatGbp(g.broughtForwardPence)}</td>
                  <td className="num px-3 py-2">{formatGbp(g.marginPence)}</td>
                  <td className="num px-3 py-2">{formatGbp(g.vatPence)}</td>
                  <td className="num px-3 py-2">{formatGbp(g.carriedForwardPence)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {records.undatedGasPurchases > 0 && (
          <p className="text-xs text-muted">
            {records.undatedGasPurchases} GAS shirts have a price but no purchase date, so they aren&apos;t in any
            quarter&apos;s purchases.
          </p>
        )}
      </section>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-3 py-2">Ordered</th>
              <th className="px-3 py-2">Item</th>
              <th className="px-3 py-2">Dest.</th>
              <th className="px-3 py-2">Treatment</th>
              <th className="px-3 py-2 text-right">Goods</th>
              <th className="px-3 py-2 text-right">Bought for</th>
              <th className="px-3 py-2 text-right">Goods VAT</th>
              <th className="px-3 py-2 text-right">Delivery/fee VAT</th>
              <th className="px-3 py-2 text-right">Kickio 20% (not owed)</th>
              <th className="px-3 py-2">Records</th>
            </tr>
          </thead>
          <tbody>
            {sales.length === 0 && (
              <tr>
                <td colSpan={10} className="px-3 py-6 text-center text-muted">
                  No sales in this quarter.
                </td>
              </tr>
            )}
            {sales.map((v) => (
              <tr key={v.orderId} className="border-b border-border last:border-0">
                <td className="px-3 py-2 whitespace-nowrap">
                  {new Date(v.orderedAt).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "Europe/London" })}
                </td>
                <td className="px-3 py-2">
                  <Link href={`/stock/${v.listingId}`} className="hover:underline">
                    {v.listingId.slice(0, 8)}
                  </Link>
                </td>
                <td className="px-3 py-2">{v.country ?? "—"}</td>
                <td className="px-3 py-2">
                  {SALE_TREATMENT_LABELS[v.treatment]}
                  {v.keptShare < 1 && <span className="text-muted"> · refunded</span>}
                </td>
                <td className="num px-3 py-2">{formatGbp(v.goodsPence)}</td>
                <td className="num px-3 py-2">{formatGbp(v.purchasePence)}</td>
                <td className="num px-3 py-2">{v.treatment === "gas" ? "pooled" : formatGbp(v.goodsVatPence)}</td>
                <td className="num px-3 py-2">{formatGbp(v.otherVatPence)}</td>
                <td className="num px-3 py-2">{formatGbp(v.checkoutVatPence)}</td>
                <td className="px-3 py-2 text-xs text-muted">{v.flags.map((f) => FLAG_LABELS[f]).join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="card space-y-1 p-4 text-sm">
        <h2 className="font-medium">Rules used</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>
            VAT follows the seller, not whether the shirt is new. Bought without VAT being charged (private sellers,
            eBay/Vinted sellers and businesses that aren&apos;t VAT-registered, dealers selling under the margin scheme),
            new or used: Global Accounting Scheme for £500 or less, whatever it sells for.
          </li>
          <li>Bought that way for over £500: margin scheme, VAT on (sale − purchase) × 1/6, nothing on a loss.</li>
          <li>
            Bought from a VAT-registered seller who charged VAT (purchase source &ldquo;retailer&rdquo;), and imported
            stock: standard VAT on the sale; the VAT on the receipt is reclaimed. Keep the VAT receipt.
          </li>
          <li>No purchase source recorded: treated as bought without VAT, and flagged.</li>
          <li>EU and other overseas sales: zero-rated with proof of export. EU up to €150 goes through IOSS.</li>
          <li>To confirm: delivery charges and the buyer fee are taxed at 20%; VAT quarters are calendar quarters.</li>
        </ul>
      </section>
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="card p-4">
      <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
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
