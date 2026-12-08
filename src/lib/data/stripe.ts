import "server-only";
import { accounts, type Db } from "../db";
import { type Period, periodRange } from "../sales-report";
import {
  balanceBefore,
  checkSnapshots,
  movements,
  type PayoutRow,
  payoutContents,
  type ReconTxn,
  type Snapshot,
} from "../stripe-recon";

type SnapshotRow = {
  taken_at: Date;
  available: Record<string, number>;
  pending: Record<string, number>;
  connect_reserved: Record<string, number>;
};

function total(s: SnapshotRow): number {
  return (s.available.GBP ?? 0) + (s.pending.GBP ?? 0);
}

async function allTxns(sql: Db): Promise<ReconTxn[]> {
  return sql<ReconTxn[]>`
    select id, type, reporting_category, amount_pence, fee_pence, net_pence, currency, created_at, source_id, payout_id
    from accounting.stripe_balance_transactions
    order by created_at, id
  `;
}

export type ReconciledMark = {
  id: string;
  payout_id: string;
  bank_date: string;
  bank_reference: string | null;
  note: string | null;
  created_at: Date;
};

export async function loadStripeReport(period: Period) {
  const { from, to } = periodRange(period);
  const sql = accounts();
  const [txns, snapRows, payouts, marks, jobs] = await Promise.all([
    allTxns(sql),
    sql<SnapshotRow[]>`select taken_at, available, pending, connect_reserved from accounting.stripe_balance_snapshots order by taken_at`,
    sql<(PayoutRow & { method: string; failure_code: string | null })[]>`
      select id, amount_pence, currency, status, automatic, method, failure_code, arrival_date::text, created_at,
             balance_transaction_id, contents_count, contents_missing
      from accounting.stripe_payouts order by created_at desc
    `,
    sql<ReconciledMark[]>`
      select id, payout_id, bank_date::text, bank_reference, note, created_at
      from accounting.stripe_payout_reconciliations where voided_at is null
    `,
    sql<{ job: string; last_ok_at: Date | null; last_error: string | null; synced_to: Date | null }[]>`
      select job, last_ok_at, last_error, synced_to from accounting.sync_runs where job like 'stripe%'
    `,
  ]);

  const snapshots: Snapshot[] = snapRows.map((s) => ({ takenAt: s.taken_at, totalPence: total(s) }));
  const latest = snapRows.at(-1) ?? null;
  const anchor = snapshots.at(-1) ?? null;
  // Without a snapshot yet, assume the balance was nil before records start.
  const fallback: Snapshot = { takenAt: new Date(0), totalPence: 0 };
  const inPeriod = txns.filter((t) => t.created_at >= from && t.created_at < to);
  const now = new Date();

  const opening = balanceBefore(from, anchor ?? fallback, txns);
  const closing = balanceBefore(to < now ? to : now, anchor ?? fallback, txns);
  // The balance before the first synced transaction: should be nil.
  const unexplained =
    anchor && txns.length ? balanceBefore(txns[0].created_at, anchor, txns) : null;

  const marked = new Map(marks.map((m) => [m.payout_id, m]));
  const byPayout = new Map<string, ReconTxn[]>();
  for (const t of txns) if (t.payout_id) byPayout.set(t.payout_id, [...(byPayout.get(t.payout_id) ?? []), t]);
  const payoutRows = payouts.map((p) => ({
    ...p,
    contents: p.automatic && p.contents_count !== null ? payoutContents(p, byPayout.get(p.id) ?? []) : null,
    reconciled: marked.get(p.id) ?? null,
  }));

  // Money in Stripe that no payout has taken yet: every transaction no
  // automatic payout lists. A manual payout lists nothing, so its own
  // transaction stays in and takes its amount off.
  const notPaidOut = movements(txns.filter((t) => !t.payout_id));

  return {
    movements: movements(inPeriod),
    opening,
    closing,
    balanceKnown: anchor !== null,
    check: checkSnapshots(snapshots, txns),
    latest: latest && {
      takenAt: latest.taken_at,
      availablePence: latest.available.GBP ?? 0,
      pendingPence: latest.pending.GBP ?? 0,
      connectReservedPence: latest.connect_reserved.GBP ?? 0,
    },
    unexplained,
    payoutsInPeriod: payoutRows.filter((p) => p.arrival_date >= period.from && p.arrival_date < period.to),
    payoutsTotal: payoutRows.length,
    unreconciled: payoutRows.filter((p) => p.status === "paid" && !p.reconciled).length,
    notPaidOut,
    txnsInPeriod: inPeriod,
    jobs,
  };
}

export async function loadPayout(id: string) {
  const sql = accounts();
  const [payout] = await sql<(PayoutRow & { method: string; failure_code: string | null })[]>`
    select id, amount_pence, currency, status, automatic, method, failure_code, arrival_date::text, created_at,
           balance_transaction_id, contents_count, contents_missing
    from accounting.stripe_payouts where id = ${id}
  `;
  if (!payout) return null;
  const [txns, marks] = await Promise.all([
    sql<ReconTxn[]>`
      select id, type, reporting_category, amount_pence, fee_pence, net_pence, currency, created_at, source_id, payout_id
      from accounting.stripe_balance_transactions where payout_id = ${id}
      order by created_at, id
    `,
    sql<(ReconciledMark & { voided_at: Date | null; void_reason: string | null })[]>`
      select id, payout_id, bank_date::text, bank_reference, note, created_at, voided_at, void_reason
      from accounting.stripe_payout_reconciliations where payout_id = ${id}
      order by created_at
    `,
  ]);
  return { payout, txns, contents: payoutContents(payout, txns), marks };
}

export async function reconcilePayout(
  m: { payoutId: string; bankDate: string; bankReference: string | null; note: string | null; userId: string },
  sql: Db,
): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into accounting.stripe_payout_reconciliations (payout_id, bank_date, bank_reference, note, created_by)
    values (${m.payoutId}, ${m.bankDate}, ${m.bankReference}, ${m.note}, ${m.userId})
    returning id
  `;
  return row.id;
}

export async function voidReconciliation(id: string, userId: string, reason: string, sql: Db): Promise<string | null> {
  const rows = await sql<{ payout_id: string }[]>`
    update accounting.stripe_payout_reconciliations
    set voided_at = now(), voided_by = ${userId}, void_reason = ${reason}
    where id = ${id} and voided_at is null
    returning payout_id
  `;
  return rows[0]?.payout_id ?? null;
}
