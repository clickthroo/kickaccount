import Link from "next/link";
import { hasRole, requireUser } from "@/lib/auth";
import { loadSellerMoney, loadStripeReport } from "@/lib/data/stripe";
import { lastDay, parsePeriod, presetPeriods } from "@/lib/sales-report";
import { formatGbp } from "@/lib/stock-valuation";
import type { SellerMoneyIssue } from "@/lib/seller-money";
import { MOVEMENT_LABELS, MOVEMENT_ORDER } from "@/lib/stripe-recon";
import { SyncNowButton } from "./sync-now-button";

// Room for "Sync now", which runs the Stripe sync in the request.
export const maxDuration = 120;

const TABS = { reconciliation: "Reconciliation", sellers: "Seller money", payouts: "Payouts" } as const;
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
  const tab: Tab = params.tab === "payouts" || params.tab === "sellers" ? params.tab : "reconciliation";
  // Seller money comes from Kickio; if that's unavailable the rest still shows.
  const [r, sm] = await Promise.all([
    loadStripeReport(period),
    loadSellerMoney(period).catch((e: unknown) => {
      console.error("seller money", e);
      return null;
    }),
  ]);
  const inStripe = r.latest ? r.latest.availablePence + r.latest.pendingPence : null;
  // What's owed now, to set against the balance Stripe reports now.
  const owedNow = sm ? sm.owedPence : null;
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
          value={inStripe === null ? "—" : formatGbp(inStripe)}
          note={
            r.latest
              ? `${formatGbp(r.latest.availablePence)} available · ${formatGbp(r.latest.pendingPence)} pending · at ${when(r.latest.takenAt)}`
              : "Stripe's balance is read on the next sync"
          }
        />
        <Stat
          label="Owed to sellers"
          value={owedNow === null ? "—" : formatGbp(owedNow)}
          note={sm ? `${sm.owedOrders} orders not yet released to ${sm.sellers.filter((l) => l.owedPence > 0).length} sellers` : "Kickio didn't respond; try again"}
        />
        <Stat
          label="Kickio's own money"
          value={inStripe === null || owedNow === null ? "—" : formatGbp(inStripe - owedNow)}
          note="in Stripe, less what's owed to sellers (before VAT owed)"
        />
        <Stat label="Awaiting bank match" value={String(r.unreconciled)} note={`${r.payoutsTotal} payouts since records start`} />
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
                  <td className="px-3 py-2">
                    Opening balance ({period.from})
                    {sm && (
                      <p className="text-xs font-normal text-muted">
                        of which owed to sellers {formatGbp(sm.owedAtOpeningPence)}
                      </p>
                    )}
                  </td>
                  <td className="num px-3 py-2 align-top">{r.balanceKnown ? formatGbp(r.opening) : "—"}</td>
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
                <tr className="border-b border-border font-semibold">
                  <td className="px-3 py-2">Closing balance ({lastDay(period)})</td>
                  <td className="num px-3 py-2">{r.balanceKnown ? formatGbp(r.closing) : "—"}</td>
                </tr>
                {sm && (
                  <>
                    <tr className="border-b border-border">
                      <td className="px-3 py-2 pl-6">of which owed to sellers</td>
                      <td className="num px-3 py-2">{formatGbp(sm.owedAtClosingPence)}</td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 pl-6">of which Kickio&apos;s own</td>
                      <td className="num px-3 py-2">{r.balanceKnown ? formatGbp(r.closing - sm.owedAtClosingPence) : "—"}</td>
                    </tr>
                  </>
                )}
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
      ) : tab === "sellers" ? (
        <SellerMoneyTab sm={sm} period={period.label} />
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

const SELLER_TYPES: Record<string, string> = {
  pro_managed: "Managed pro",
  pro_seller: "Pro",
  approved_partner: "Partner",
  standard: "Private",
};

function SellerMoneyTab({ sm, period }: { sm: Awaited<ReturnType<typeof loadSellerMoney>> | null; period: string }) {
  if (!sm) {
    return <p className="text-sm text-warn">Kickio didn&apos;t respond, so seller balances can&apos;t be shown. Reload to try again.</p>;
  }
  const issues = sm.issues;
  return (
    <section className="space-y-4">
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-3 py-2">Seller</th>
              <th className="px-3 py-2 text-right">Owed now</th>
              <th className="px-3 py-2 text-right">Orders</th>
              <th className="px-3 py-2">Oldest</th>
              <th className="px-3 py-2 text-right">Released ({period})</th>
              <th className="px-3 py-2 text-right">Paid by Stripe ({period})</th>
            </tr>
          </thead>
          <tbody>
            {sm.sellers.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted">
                  No marketplace sellers yet.
                </td>
              </tr>
            )}
            {sm.sellers.map((l) => (
              <tr key={l.sellerId} className="border-b border-border last:border-0">
                <td className="px-3 py-2">
                  {l.username}
                  <span className="ml-2 text-xs text-muted">
                    {SELLER_TYPES[l.sellerType ?? ""] ?? l.sellerType ?? ""}
                    {!l.stripeAccountId && " · no Stripe account"}
                    {l.payoutsFrozen && " · payouts frozen"}
                  </span>
                </td>
                <td className="num px-3 py-2 font-medium">{formatGbp(l.owedPence)}</td>
                <td className="num px-3 py-2">{l.owedOrders}</td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {l.oldestOwedAt
                    ? new Date(l.oldestOwedAt).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "Europe/London" })
                    : "—"}
                </td>
                <td className="num px-3 py-2">{formatGbp(l.releasedInPeriodPence)}</td>
                <td className="num px-3 py-2">{l.stripeAccountId ? formatGbp(l.transferredInPeriodPence) : "—"}</td>
              </tr>
            ))}
            {sm.sellers.length > 1 && (
              <tr className="border-t border-border font-medium">
                <td className="px-3 py-2">Total</td>
                <td className="num px-3 py-2">{formatGbp(sm.owedPence)}</td>
                <td className="num px-3 py-2">{sm.owedOrders}</td>
                <td />
                <td className="num px-3 py-2">{formatGbp(sm.releasedInPeriodPence)}</td>
                <td className="num px-3 py-2">{formatGbp(sm.transferredInPeriodPence)}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {!sm.accountsBackfilled && (
        <p className="text-xs text-muted">
          Older Stripe transfers are being matched to sellers: press Sync now (or wait for tonight&apos;s sync) for the
          &ldquo;Paid by Stripe&rdquo; column and the checks below to be complete.
        </p>
      )}

      {issues.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-medium">Needs a look ({issues.length})</h2>
          <ul className="card divide-y divide-border text-sm">
            {issues.map((i, k) => (
              <li key={k} className="px-3 py-2">
                <IssueText i={i} />
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card space-y-1 p-4 text-sm">
        <h2 className="font-medium">How it&apos;s counted</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>
            Owed: the seller&apos;s net on every paid order not yet released to them and not refunded. It&apos;s in
            Kickio&apos;s Stripe balance but belongs to the seller: a liability on the balance sheet.
          </li>
          <li>Released is Kickio&apos;s record; paid by Stripe is the transfer to the seller&apos;s Stripe account.</li>
          <li>
            The balance at a past date counts refunds from the order date, as Kickio doesn&apos;t record when an order
            was refunded.
          </li>
          <li>Sellers without a Stripe account are paid outside Stripe, so Stripe shows nothing for them.</li>
        </ul>
      </div>
    </section>
  );
}

function IssueText({ i }: { i: SellerMoneyIssue }) {
  switch (i.kind) {
    case "no_stripe_account":
      return (
        <>
          <b>{i.username}</b> is owed {formatGbp(i.owedPence)} but has no Stripe account. Record how they&apos;re paid.
        </>
      );
    case "payouts_frozen":
      return (
        <>
          <b>{i.username}</b>&apos;s payouts are frozen with {formatGbp(i.owedPence)} owed.
        </>
      );
    case "pre_launch_unrefunded":
      return (
        <>
          Order {i.orderId.slice(0, 8)} for <b>{i.username}</b> ({formatGbp(i.pence)}) is from before Kickio opened and
          hasn&apos;t been refunded or released. If it was a test, refund it.
        </>
      );
    case "refunded_after_release":
      return (
        <>
          Order {i.orderId.slice(0, 8)} for <b>{i.username}</b> was refunded after {formatGbp(i.pence)} was released to
          the seller. Check it was reversed or recovered.
        </>
      );
    case "transfers_differ":
      return (
        <>
          <b>{i.username}</b>: Kickio released {formatGbp(i.releasedPence)} in all, but Stripe transferred{" "}
          {formatGbp(i.transferredPence)} (difference {formatGbp(i.transferredPence - i.releasedPence)}). Early-payout
          fees and reversals account for small differences.
        </>
      );
    case "unmatched_transfers":
      return (
        <>
          {formatGbp(i.pence)} was transferred to a Stripe account ({i.account === "unknown" ? "not recorded" : i.account})
          that isn&apos;t a marketplace seller on Kickio.
        </>
      );
  }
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
