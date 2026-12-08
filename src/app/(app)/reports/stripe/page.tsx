import Link from "next/link";
import { hasRole, requireUser } from "@/lib/auth";
import { loadStripeReport } from "@/lib/data/stripe";
import { lastDay, parsePeriod, presetPeriods } from "@/lib/sales-report";
import { formatGbp } from "@/lib/stock-valuation";
import { MOVEMENT_LABELS, MOVEMENT_ORDER } from "@/lib/stripe-recon";
import { SyncNowButton } from "./sync-now-button";

// Room for "Sync now", which runs the Stripe sync in the request.
export const maxDuration = 120;

const TABS = { reconciliation: "Reconciliation", payouts: "Payouts" } as const;
type Tab = keyof typeof TABS;

const STATUS: Record<string, string> = {
  paid: "Paid",
  pending: "Pending",
  in_transit: "In transit",
  canceled: "Cancelled",
  failed: "Failed",
};

function when(d: Date) {
  return d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" });
}

export default async function StripeReportPage({ searchParams }: PageProps<"/reports/stripe">) {
  const user = await requireUser();
  const params = await searchParams;
  const period = parsePeriod(params);
  const tab: Tab = params.tab === "payouts" ? "payouts" : "reconciliation";
  const r = await loadStripeReport(period);
  const range = `from=${period.from}&to=${lastDay(period)}`;
  const m = r.movements;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Stripe &amp; cash</h1>
          <p className="text-sm text-muted">
            {period.label}: money in and out of Kickio&apos;s Stripe balance, when it actually moved, and each payout to
            the bank.
          </p>
        </div>
        <div className="flex items-start gap-2">
          <a href={`/reports/stripe/export?${range}`} className="btn btn-secondary">
            Export CSV
          </a>
          <a href={`/reports/stripe/export?format=xero&${range}`} className="btn btn-secondary">
            Xero statement
          </a>
          {hasRole(user, "accountant") && <SyncNowButton />}
        </div>
      </div>

      <form className="card flex flex-wrap items-end gap-3 p-3 text-sm">
        <input type="hidden" name="tab" value={tab} />
        <div className="flex flex-wrap gap-2">
          {presetPeriods().map((p) => (
            <Link
              key={p.key}
              href={`/reports/stripe?tab=${tab}&period=${p.key}`}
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
        <Stat
          label="In Stripe now"
          value={r.latest ? formatGbp(r.latest.availablePence + r.latest.pendingPence) : "—"}
          note={
            r.latest
              ? `${formatGbp(r.latest.availablePence)} available · ${formatGbp(r.latest.pendingPence)} pending · at ${when(r.latest.takenAt)}`
              : "Stripe's balance is read on the next nightly sync"
          }
        />
        <Stat label="Not yet paid out" value={formatGbp(r.notPaidOut.netPence)} note={`${r.notPaidOut.count} transactions in no payout`} />
        <Stat label="Payouts in period" value={String(r.payoutsInPeriod.length)} note={`${r.payoutsTotal} since records start`} />
        <Stat label="Awaiting bank match" value={String(r.unreconciled)} note="paid payouts not yet ticked off" />
      </section>

      <CheckBanner r={r} />

      <nav className="flex gap-1 border-b border-border text-sm">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <Link
            key={t}
            href={`/reports/stripe?tab=${t}&${range}`}
            className={`-mb-px border-b-2 px-3 py-2 ${t === tab ? "border-accent font-medium" : "border-transparent text-muted hover:text-foreground"}`}
          >
            {TABS[t]}
          </Link>
        ))}
      </nav>

      {tab === "reconciliation" ? (
        <section className="space-y-3">
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <tbody>
                <tr className="border-b border-border font-semibold">
                  <td className="px-3 py-2">Opening balance ({period.from})</td>
                  <td className="num px-3 py-2">{r.balanceKnown ? formatGbp(r.opening) : "—"}</td>
                </tr>
                {MOVEMENT_ORDER.filter((l) => m.lines[l] !== 0 || l === "payments" || l === "payouts").map((l) => (
                  <tr key={l} className="border-b border-border">
                    <td className="px-3 py-2">{MOVEMENT_LABELS[l]}</td>
                    <td className="num px-3 py-2">{formatGbp(m.lines[l])}</td>
                  </tr>
                ))}
                <tr className="border-b border-border text-muted">
                  <td className="px-3 py-2">Movement ({m.count} transactions)</td>
                  <td className="num px-3 py-2">{formatGbp(m.netPence)}</td>
                </tr>
                <tr className="font-semibold">
                  <td className="px-3 py-2">Closing balance ({lastDay(period)})</td>
                  <td className="num px-3 py-2">{r.balanceKnown ? formatGbp(r.closing) : "—"}</td>
                </tr>
              </tbody>
            </table>
          </div>
          {!r.balanceKnown && (
            <p className="text-xs text-muted">
              Opening and closing balances appear once the nightly sync has read Stripe&apos;s balance.
            </p>
          )}
          <div className="card space-y-1 p-4 text-sm">
            <h2 className="font-medium">How it&apos;s counted</h2>
            <ul className="list-disc space-y-1 pl-5 text-muted">
              <li>Everything here is by the date money moved in Stripe, not the order date the P&amp;L uses.</li>
              <li>Payments are gross; the card fee Stripe kept on each is shown on its own line.</li>
              <li>
                Transfers to marketplace sellers aren&apos;t Kickio&apos;s costs: that money was always theirs. Reversals
                (when a seller order is refunded) come back in on the same line.
              </li>
              <li>Balances are worked back from the balance Stripe reports each night.</li>
            </ul>
          </div>
        </section>
      ) : (
        <section className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2">Arrives</th>
                <th className="px-3 py-2">Payout</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-right">Transactions</th>
                <th className="px-3 py-2 text-right">Amount</th>
                <th className="px-3 py-2">Adds up</th>
                <th className="px-3 py-2">Bank</th>
              </tr>
            </thead>
            <tbody>
              {r.payoutsInPeriod.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-muted">
                    {r.payoutsTotal === 0
                      ? "Stripe hasn't paid anything out to the bank since records start. Check the payout schedule in Stripe (Settings → Payouts)."
                      : "No payouts arrive in this period."}
                  </td>
                </tr>
              )}
              {r.payoutsInPeriod.map((p) => (
                <tr key={p.id} className="border-b border-border last:border-0">
                  <td className="px-3 py-2 whitespace-nowrap">{p.arrival_date}</td>
                  <td className="px-3 py-2">
                    <Link href={`/reports/stripe/payouts/${p.id}`} className="font-mono text-xs hover:underline">
                      {p.id}
                    </Link>
                    {!p.automatic && <span className="ml-2 text-xs text-muted">manual</span>}
                  </td>
                  <td className="px-3 py-2">
                    {STATUS[p.status] ?? p.status}
                    {p.failure_code ? ` (${p.failure_code})` : ""}
                  </td>
                  <td className="num px-3 py-2">{p.contents_count === null ? "—" : Math.max(0, p.contents_count - 1)}</td>
                  <td className="num px-3 py-2">{formatGbp(Number(p.amount_pence))}</td>
                  <td className="px-3 py-2">
                    {p.contents === null ? (
                      <span className="text-muted">{p.automatic ? "listing…" : "n/a"}</span>
                    ) : p.contents.differencePence === 0 ? (
                      "✓"
                    ) : (
                      <span className="text-warn">off by {formatGbp(p.contents.differencePence)}</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {p.reconciled ? (
                      <span>✓ {p.reconciled.bank_date}</span>
                    ) : p.status === "paid" ? (
                      <Link href={`/reports/stripe/payouts/${p.id}`} className="text-warn hover:underline">
                        Match
                      </Link>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <SyncStatus jobs={r.jobs} />
    </div>
  );
}

function CheckBanner({ r }: { r: Awaited<ReturnType<typeof loadStripeReport>> }) {
  const c = r.check;
  if (c.kind === "checked" && c.differencePence === 0 && !r.unexplained) {
    return (
      <p className="rounded-md bg-ok-bg p-3 text-sm text-ok">
        ✓ Matches Stripe: the synced transactions explain every change in Stripe&apos;s balance from {when(c.from)} to{" "}
        {when(c.to)}.
      </p>
    );
  }
  return (
    <div className="space-y-1 rounded-md bg-warn-bg p-3 text-sm text-warn">
      {c.kind === "none" && <p>Stripe&apos;s balance hasn&apos;t been read yet. The check starts after the next nightly sync.</p>}
      {c.kind === "single" && <p>One balance reading so far ({when(c.at)}). The check runs from the second one.</p>}
      {c.kind === "checked" && c.differencePence !== 0 && (
        <p>
          Stripe&apos;s balance is {formatGbp(c.actualPence)}, but the synced transactions give {formatGbp(c.expectedPence)}{" "}
          (difference {formatGbp(c.differencePence)}). Some transactions may be missing.
        </p>
      )}
      {r.unexplained !== null && r.unexplained !== 0 && (
        <p>
          {formatGbp(r.unexplained)} of the balance comes from before KickAccount&apos;s Stripe records start, or from
          transactions not synced.
        </p>
      )}
    </div>
  );
}

function SyncStatus({ jobs }: { jobs: { job: string; last_ok_at: Date | null; last_error: string | null }[] }) {
  if (jobs.length === 0) return null;
  const names: Record<string, string> = {
    stripe_balance_snapshot: "Balance",
    stripe_balance_transactions: "Transactions",
    stripe_payouts: "Payouts",
  };
  return (
    <p className="text-xs text-muted">
      Last synced from Stripe:{" "}
      {jobs
        .map((j) => `${names[j.job] ?? j.job} ${j.last_ok_at ? when(j.last_ok_at) : "never"}${j.last_error ? " (last run failed)" : ""}`)
        .join(" · ")}
    </p>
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
