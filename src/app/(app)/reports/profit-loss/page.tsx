import Link from "next/link";
import { hasRole, requireUser } from "@/lib/auth";
import { loadProfitAndLoss } from "@/lib/data/pnl";
import { marketplaceTotals } from "@/lib/marketplace";
import { lastDay, parsePeriod, presetPeriods } from "@/lib/sales-report";
import { formatGbp } from "@/lib/stock-valuation";

export default async function ProfitLossPage({ searchParams }: PageProps<"/reports/profit-loss">) {
  const user = await requireUser();
  const period = parsePeriod(await searchParams);
  const { pnl, marketplace } = await loadProfitAndLoss(period);
  const m = marketplaceTotals(marketplace);
  const { income: i, costOfSales: c, warnings: w } = pnl;
  const range = `from=${period.from}&to=${lastDay(period)}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Profit &amp; loss</h1>
          <p className="text-sm text-muted">
            {period.label}: Kickio Direct sales and Kickio&apos;s share of marketplace orders, less the cost of making
            them and the running costs of the business. All figures exclude VAT.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href={`/overheads?${range}`} className="btn btn-secondary">
            Overheads
          </Link>
          <a href={`/reports/profit-loss/export?${range}`} className="btn btn-secondary">
            Export CSV
          </a>
        </div>
      </div>

      <form className="card flex flex-wrap items-end gap-3 p-3 text-sm">
        <div className="flex flex-wrap gap-2">
          {presetPeriods().map((p) => (
            <Link
              key={p.key}
              href={`/reports/profit-loss?period=${p.key}`}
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
        <Stat label="Income" value={formatGbp(i.totalPence)} note={`${pnl.counts.directSales} direct sales · ${pnl.counts.marketplaceOrders} marketplace orders`} />
        <Stat label="Gross profit" value={formatGbp(pnl.grossProfitPence)} note={pnl.grossMarginPct === null ? undefined : `${pnl.grossMarginPct}% of income`} />
        <Stat label="Overheads" value={formatGbp(pnl.overheads.totalPence)} />
        <Stat label="Net profit" value={formatGbp(pnl.netProfitPence)} note={pnl.netMarginPct === null ? undefined : `${pnl.netMarginPct}% of income`} />
      </section>

      {(w.missingCost > 0 || w.stripeMissing > 0 || w.postageMissing > 0) && (
        <div className="space-y-1 rounded-md bg-warn-bg p-3 text-sm text-warn">
          {w.missingCost > 0 && (
            <p>
              {w.missingCost} direct sales ({formatGbp(w.missingCostRevenuePence)} income) have no shirt cost recorded,
              so cost of sales is understated. Add costs on the{" "}
              <Link href="/reports/sales" className="underline">
                Sales report
              </Link>
              .
            </p>
          )}
          {w.stripeMissing > 0 && <p>{w.stripeMissing} orders have no Stripe fee synced yet.</p>}
          {w.postageMissing > 0 && <p>{w.postageMissing} orders have no postage cost recorded.</p>}
        </div>
      )}

      <section className="card overflow-x-auto">
        <table className="w-full text-sm">
          <tbody>
            <Heading>Income</Heading>
            <Line label="Kickio Direct sales, after refunds" pence={i.directPence} href={`/reports/sales?${range}`} />
            <Line
              label="Marketplace commission & fees"
              note={`${formatGbp(m.takePence)} kept from ${formatGbp(m.grossPence)} of orders, less UK VAT ${formatGbp(m.vatPence)}`}
              pence={i.marketplacePence}
            />
            <Total label="Total income" pence={i.totalPence} />

            <Heading>Cost of sales</Heading>
            <Line label="Shirts sold (landed cost)" pence={-c.shirtsPence} />
            <Line label="Postage labels" pence={-c.postagePence} />
            <Line label="Card processing (Stripe)" pence={-c.cardFeesPence} />
            {c.platformFeesPence !== 0 && <Line label="Platform fees" pence={-c.platformFeesPence} />}
            {c.dutyAbsorbedPence !== 0 && <Line label="Duty absorbed" pence={-c.dutyAbsorbedPence} />}
            <Line
              label="EU duty & handling (Royal Mail PDDP)"
              note="estimate: €3 duty per item + 50p, until Royal Mail invoices are matched"
              pence={-c.pddpPence}
            />
            <Total label="Gross profit" pence={pnl.grossProfitPence} />

            <Heading>Overheads</Heading>
            {pnl.overheads.lines.length === 0 && (
              <tr>
                <td colSpan={2} className="px-3 py-2 text-muted">
                  None recorded.{" "}
                  {hasRole(user, "accountant") && (
                    <Link href={`/overheads?${range}`} className="underline">
                      Add overheads
                    </Link>
                  )}
                </td>
              </tr>
            )}
            {pnl.overheads.lines.map((l) => (
              <Line key={l.category} label={l.label} pence={-l.pence} />
            ))}
            <Total label="Net profit" pence={pnl.netProfitPence} />
          </tbody>
        </table>
      </section>

      <section className="card space-y-1 p-4 text-sm">
        <h2 className="font-medium">How it&apos;s counted</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>Orders count in the period they were placed, from Kickio&apos;s opening on 10 Nov 2026. Test orders are left out.</li>
          <li>Direct sales are net of the VAT due under each shirt&apos;s scheme (GAS, margin or standard) and of refunds.</li>
          <li>
            Marketplace income is what the buyer paid less the seller&apos;s payout and any EU VAT paid over. UK VAT of
            1/6 is taken off UK orders (to confirm with the accountant); orders abroad carry none. Refunded orders
            earn nothing, but a label already bought is still a cost.
          </li>
          <li>Shirts returned or never shipped have no cost of sale.</li>
          <li>Stripe account fees are Stripe&apos;s monthly charges, not per-payment fees.</li>
          <li>Not yet included: Royal Mail&apos;s actual PDDP invoices, stock write-offs, depreciation and corporation tax.</li>
        </ul>
      </section>
    </div>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return (
    <tr className="border-b border-border">
      <th colSpan={2} className="px-3 pt-4 pb-2 text-left text-xs uppercase tracking-wide text-muted">
        {children}
      </th>
    </tr>
  );
}

function Line({ label, pence, note, href }: { label: string; pence: number; note?: string; href?: string }) {
  return (
    <tr className="border-b border-border last:border-0">
      <td className="px-3 py-2">
        {href ? (
          <Link href={href} className="hover:underline">
            {label}
          </Link>
        ) : (
          label
        )}
        {note && <p className="text-xs text-muted">{note}</p>}
      </td>
      <td className="num px-3 py-2 align-top">{formatGbp(pence)}</td>
    </tr>
  );
}

function Total({ label, pence }: { label: string; pence: number }) {
  return (
    <tr className="border-b border-border font-semibold">
      <td className="px-3 py-2">{label}</td>
      <td className="num px-3 py-2">{formatGbp(pence)}</td>
    </tr>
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
