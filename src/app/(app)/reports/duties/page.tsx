import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { loadDutiesReport } from "@/lib/data/duties";
import { lastDay, parsePeriod, presetPeriods } from "@/lib/sales-report";
import { formatGbp } from "@/lib/stock-valuation";

const TAX_MODES: Record<string, string> = {
  eu_ioss: "EU (IOSS)",
  import_ddp: "Rest of world",
};

export default async function DutiesReportPage({ searchParams }: PageProps<"/reports/duties">) {
  await requireUser();
  const period = parsePeriod(await searchParams);
  const { outbound, outboundTotals: o, imports } = await loadDutiesReport(period);
  const i = imports.totals;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Duties &amp; import VAT</h1>
          <p className="text-sm text-muted">
            {period.label}: duty on Kickio Direct orders sent abroad (collected from the buyer, absorbed by Kickio, or
            left to the buyer on delivery), and duty and import VAT paid on stock brought into the UK.
          </p>
        </div>
        <a href={`/reports/duties/export?from=${period.from}&to=${lastDay(period)}`} className="btn btn-secondary">
          Export CSV
        </a>
      </div>

      <form className="card flex flex-wrap items-end gap-3 p-3 text-sm">
        <div className="flex flex-wrap gap-2">
          {presetPeriods().map((p) => (
            <Link
              key={p.key}
              href={`/reports/duties?period=${p.key}`}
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
        <Stat label="Orders abroad" value={String(o.orders)} note={`${o.ddp} duty paid (DDP) · ${o.dap} buyer pays (DAP)`} />
        <Stat label="Duty collected" value={formatGbp(o.dutyCollectedPence)} note="from buyers on DDP orders, owed to carriers" />
        <Stat label="Duty absorbed" value={formatGbp(o.dutyAbsorbedPence)} note="paid by Kickio, a cost of sale" />
        <Stat
          label="Import VAT on stock"
          value={formatGbp(i.importVatPence)}
          note={`reclaimable · import duty ${formatGbp(i.dutyPence)} on ${i.items} shirts`}
        />
      </section>

      {o.unshippedDdp > 0 && (
        <p className="rounded-md bg-warn-bg p-3 text-sm text-warn">
          {o.unshippedDdp} duty-paid orders haven&apos;t shipped yet. Their duty is owed to the carrier once they do.
        </p>
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-medium">Orders abroad by destination</h2>
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2">Country</th>
                <th className="px-3 py-2 text-right">Orders</th>
                <th className="px-3 py-2 text-right">DDP / DAP</th>
                <th className="px-3 py-2 text-right">Customs value</th>
                <th className="px-3 py-2 text-right">Duty collected</th>
                <th className="px-3 py-2 text-right">Duty absorbed</th>
                <th className="px-3 py-2 text-right">Destination VAT / tax</th>
              </tr>
            </thead>
            <tbody>
              {o.byCountry.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-muted">
                    No orders sent abroad in this period.
                  </td>
                </tr>
              )}
              {o.byCountry.map((c) => (
                <tr key={c.country} className="border-b border-border last:border-0">
                  <td className="px-3 py-2">{c.country}</td>
                  <td className="num px-3 py-2">{c.orders}</td>
                  <td className="num px-3 py-2">
                    {c.ddp} / {c.dap}
                  </td>
                  <td className="num px-3 py-2">{formatGbp(c.customsGoodsPence)}</td>
                  <td className="num px-3 py-2">{formatGbp(c.dutyCollectedPence)}</td>
                  <td className="num px-3 py-2">{formatGbp(c.dutyAbsorbedPence)}</td>
                  <td className="num px-3 py-2">{formatGbp(c.destinationTaxPence)}</td>
                </tr>
              ))}
              {o.byCountry.length > 1 && (
                <tr className="border-t border-border font-medium">
                  <td className="px-3 py-2">Total</td>
                  <td className="num px-3 py-2">{o.orders}</td>
                  <td className="num px-3 py-2">
                    {o.ddp} / {o.dap}
                  </td>
                  <td className="num px-3 py-2">{formatGbp(o.customsGoodsPence)}</td>
                  <td className="num px-3 py-2">{formatGbp(o.dutyCollectedPence)}</td>
                  <td className="num px-3 py-2">{formatGbp(o.dutyAbsorbedPence)}</td>
                  <td className="num px-3 py-2">{formatGbp(o.destinationTaxPence)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {outbound.length > 0 && (
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2">Ordered</th>
                  <th className="px-3 py-2">Item</th>
                  <th className="px-3 py-2">Dest.</th>
                  <th className="px-3 py-2">Route</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Customs value</th>
                  <th className="px-3 py-2 text-right">Duty collected</th>
                  <th className="px-3 py-2 text-right">Duty absorbed</th>
                  <th className="px-3 py-2 text-right">Destination VAT / tax</th>
                </tr>
              </thead>
              <tbody>
                {outbound.map((r) => (
                  <tr key={r.orderId} className="border-b border-border last:border-0">
                    <td className="px-3 py-2 whitespace-nowrap">
                      {new Date(r.orderedAt).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "Europe/London" })}
                    </td>
                    <td className="px-3 py-2">
                      <Link href={`/stock/${r.listingId}`} className="hover:underline">
                        {r.listingId.slice(0, 8)}
                      </Link>
                    </td>
                    <td className="px-3 py-2">{r.country}</td>
                    <td className="px-3 py-2">
                      {TAX_MODES[r.taxMode ?? ""] ?? r.taxMode ?? "—"} · {r.dutyMode ?? "—"}
                    </td>
                    <td className="px-3 py-2">
                      {r.status}
                      {r.shipped ? "" : " · not shipped"}
                    </td>
                    <td className="num px-3 py-2">{formatGbp(r.customsGoodsPence)}</td>
                    <td className="num px-3 py-2">{formatGbp(r.dutyCollectedPence)}</td>
                    <td className="num px-3 py-2">{formatGbp(r.dutyAbsorbedPence)}</td>
                    <td className="num px-3 py-2">{formatGbp(r.destinationTaxPence)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-medium">Stock imported into the UK (by purchase date)</h2>
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2">Bought</th>
                <th className="px-3 py-2">Shirt</th>
                <th className="px-3 py-2 text-right">Purchase</th>
                <th className="px-3 py-2 text-right">Import duty</th>
                <th className="px-3 py-2 text-right">Import VAT</th>
              </tr>
            </thead>
            <tbody>
              {imports.items.length + imports.undated.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-muted">
                    No import duty or import VAT recorded for shirts bought in this period. Add them on a shirt&apos;s
                    stock page.
                  </td>
                </tr>
              )}
              {[...imports.items, ...imports.undated].map((r) => (
                <tr key={r.listingId} className="border-b border-border last:border-0">
                  <td className="px-3 py-2 whitespace-nowrap">{r.purchaseDate ?? "No date"}</td>
                  <td className="px-3 py-2">
                    <Link href={`/stock/${r.listingId}`} className="hover:underline">
                      {r.stockCode ? `${r.stockCode} · ` : ""}
                      {r.title}
                    </Link>
                  </td>
                  <td className="num px-3 py-2">{formatGbp(r.purchasePence)}</td>
                  <td className="num px-3 py-2">{formatGbp(r.dutyPence)}</td>
                  <td className="num px-3 py-2">{formatGbp(r.importVatPence)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {i.undated > 0 && (
          <p className="text-xs text-muted">
            {i.undated} imported shirts have no purchase date, so they&apos;re listed but not in the period totals.
          </p>
        )}
      </section>

      <section className="card space-y-1 p-4 text-sm">
        <h2 className="font-medium">How it&apos;s counted</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>DDP orders: duty quoted at checkout is collected from the buyer and paid to the carrier on delivery.</li>
          <li>DAP orders: the buyer pays any duty and tax to the carrier; nothing passes through Kickio.</li>
          <li>Duty absorbed is Kickio&apos;s cost and is in gross profit on the Sales report.</li>
          <li>Import duty is part of a shirt&apos;s landed cost. Import VAT isn&apos;t: it&apos;s reclaimed on the VAT return.</li>
          <li>Imported stock uses standard VAT accounting, not GAS or the margin scheme.</li>
          <li>Duty the carriers actually bill isn&apos;t recorded in Kickio yet, so it can&apos;t be checked against what was collected.</li>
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
