import "server-only";
import { accounts } from "../db";
import {
  balanceTransactionsSince,
  byCurrency,
  fetchBalance,
  payoutTransactionIds,
  payoutsSince,
  toPayoutRow,
  toRow,
} from "../stripe";

// Re-read a little history each run: a transaction's status changes from
// pending to available, and a payout's from in_transit to paid.
const OVERLAP_MS = 14 * 86_400_000;
// Where the first run starts: before Kickio Direct's first sale.
const FIRST_RUN_FROM = new Date("2026-08-01T00:00:00Z");
// Payouts whose contents are listed per run, so a backlog can't time out.
const CONTENTS_PER_RUN = 25;

// Runs one job, recording in sync_runs how far it got and how it ended.
async function runJob(job: string, fn: (syncedTo: Date | null) => Promise<{ count: number; syncedTo: Date | null }>) {
  const sql = accounts();
  const [state] = await sql<{ synced_to: Date | null }[]>`select synced_to from accounting.sync_runs where job = ${job}`;
  try {
    const result = await fn(state?.synced_to ?? null);
    await sql`
      insert into accounting.sync_runs (job, synced_to, last_run_at, last_ok_at, last_error, last_count)
      values (${job}, ${result.syncedTo}, now(), now(), null, ${result.count})
      on conflict (job) do update set
        synced_to = excluded.synced_to, last_run_at = now(), last_ok_at = now(),
        last_error = null, last_count = excluded.last_count
    `;
    return result;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await sql`
      insert into accounting.sync_runs (job, last_run_at, last_error)
      values (${job}, now(), ${message.slice(0, 1000)})
      on conflict (job) do update set last_run_at = now(), last_error = excluded.last_error
    `;
    throw e;
  }
}

function since(syncedTo: Date | null): Date {
  return syncedTo ? new Date(syncedTo.getTime() - OVERLAP_MS) : FIRST_RUN_FROM;
}

export function syncStripeBalanceTransactions(key: string) {
  return runJob("stripe_balance_transactions", async (syncedTo) => {
    const sql = accounts();
    // Transfers synced before their seller's account was recorded: read the
    // whole history again to fill it in.
    const [{ backfill }] = await sql<{ backfill: boolean }[]>`
      select exists (
        select 1 from accounting.stripe_balance_transactions
        where (type = 'transfer' and connected_account is null)
           or (type = 'transfer_refund' and transfer_id is null)
      ) as backfill
    `;
    let count = 0;
    let newest = syncedTo;
    for await (const page of balanceTransactionsSince(key, backfill ? FIRST_RUN_FROM : since(syncedTo))) {
      const rows = page.map(toRow);
      for (const r of rows) if (!newest || r.created_at > newest) newest = r.created_at;
      await sql`
        insert into accounting.stripe_balance_transactions ${sql(
          rows.map((r) => ({ ...r, fee_details: sql.json(r.fee_details as never) })),
        )}
        on conflict (id) do update set
          status = excluded.status,
          payment_intent_id = coalesce(excluded.payment_intent_id, accounting.stripe_balance_transactions.payment_intent_id),
          connected_account = coalesce(excluded.connected_account, accounting.stripe_balance_transactions.connected_account),
          transfer_id = coalesce(excluded.transfer_id, accounting.stripe_balance_transactions.transfer_id),
          synced_at = now()
      `;
      count += rows.length;
    }
    return { count, syncedTo: newest };
  });
}

// The balance as Stripe reports it. Taken before the transactions are
// synced, so every transaction up to the snapshot is in the table after.
export function snapshotStripeBalance(key: string) {
  return runJob("stripe_balance_snapshot", async () => {
    const b = await fetchBalance(key);
    const sql = accounts();
    const [row] = await sql<{ taken_at: Date }[]>`
      insert into accounting.stripe_balance_snapshots (available, pending, connect_reserved)
      values (${sql.json(byCurrency(b.available))}, ${sql.json(byCurrency(b.pending))},
              ${sql.json(byCurrency(b.connect_reserved))})
      returning taken_at
    `;
    return { count: 1, syncedTo: row.taken_at };
  });
}

export function syncStripePayouts(key: string) {
  return runJob("stripe_payouts", async (syncedTo) => {
    const sql = accounts();
    let count = 0;
    let newest = syncedTo;
    for await (const page of payoutsSince(key, since(syncedTo))) {
      const rows = page.map(toPayoutRow);
      for (const r of rows) if (!newest || r.created_at > newest) newest = r.created_at;
      await sql`
        insert into accounting.stripe_payouts ${sql(rows)}
        on conflict (id) do update set
          status = excluded.status, failure_code = excluded.failure_code,
          arrival_date = excluded.arrival_date, synced_at = now()
      `;
      count += rows.length;
    }

    // Which transactions each automatic payout carried. Fixed once the payout
    // is made, so listed once; retried while any weren't synced yet.
    const todo = await sql<{ id: string }[]>`
      select id from accounting.stripe_payouts
      where automatic and status not in ('canceled', 'failed')
        and (contents_synced_at is null or contents_missing > 0)
      order by created_at
      limit ${CONTENTS_PER_RUN}
    `;
    for (const { id } of todo) {
      const ids = await payoutTransactionIds(key, id);
      await sql.begin(async (tx) => {
        const linked = ids.length
          ? await tx`
              update accounting.stripe_balance_transactions set payout_id = ${id}
              where id in ${tx(ids)} returning id
            `
          : [];
        await tx`
          update accounting.stripe_payouts
          set contents_synced_at = now(), contents_count = ${ids.length},
              contents_missing = ${ids.length - linked.length}
          where id = ${id}
        `;
      });
    }
    return { count, syncedTo: newest };
  });
}

// The nightly run. The snapshot comes first (see above); a failure in one
// part doesn't stop the others, but the run reports it.
export async function syncStripe(key: string) {
  const out: Record<string, { count: number } | { error: string }> = {};
  const steps: [string, () => Promise<{ count: number }>][] = [
    ["balance", () => snapshotStripeBalance(key)],
    ["transactions", () => syncStripeBalanceTransactions(key)],
    ["payouts", () => syncStripePayouts(key)],
  ];
  for (const [name, step] of steps) {
    try {
      out[name] = { count: (await step()).count };
    } catch (e) {
      out[name] = { error: e instanceof Error ? e.message : String(e) };
    }
  }
  return out;
}
