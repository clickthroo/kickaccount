import "server-only";
import { accounts } from "../db";
import { balanceTransactionsSince, toRow } from "../stripe";

const JOB = "stripe_balance_transactions";
// Re-read a little history each run: a transaction's status changes from
// pending to available after it's created.
const OVERLAP_MS = 14 * 86_400_000;
// Where the first run starts: before Kickio Direct's first sale.
const FIRST_RUN_FROM = new Date("2026-08-01T00:00:00Z");

export async function syncStripeBalanceTransactions(key: string): Promise<{ count: number; syncedTo: Date | null }> {
  const sql = accounts();
  const [state] = await sql<{ synced_to: Date | null }[]>`
    select synced_to from accounting.sync_runs where job = ${JOB}
  `;
  const since = state?.synced_to ? new Date(state.synced_to.getTime() - OVERLAP_MS) : FIRST_RUN_FROM;

  let count = 0;
  let newest = state?.synced_to ?? null;
  try {
    for await (const page of balanceTransactionsSince(key, since)) {
      const rows = page.map(toRow);
      for (const r of rows) if (!newest || r.created_at > newest) newest = r.created_at;
      await sql`
        insert into accounting.stripe_balance_transactions ${sql(
          rows.map((r) => ({ ...r, fee_details: sql.json(r.fee_details as never) })),
        )}
        on conflict (id) do update set
          status = excluded.status,
          payment_intent_id = coalesce(excluded.payment_intent_id, accounting.stripe_balance_transactions.payment_intent_id),
          synced_at = now()
      `;
      count += rows.length;
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await sql`
      insert into accounting.sync_runs (job, last_run_at, last_error)
      values (${JOB}, now(), ${message.slice(0, 1000)})
      on conflict (job) do update set last_run_at = now(), last_error = excluded.last_error
    `;
    throw e;
  }
  await sql`
    insert into accounting.sync_runs (job, synced_to, last_run_at, last_ok_at, last_error, last_count)
    values (${JOB}, ${newest}, now(), now(), null, ${count})
    on conflict (job) do update set
      synced_to = excluded.synced_to, last_run_at = now(), last_ok_at = now(),
      last_error = null, last_count = excluded.last_count
  `;
  return { count, syncedTo: newest };
}
