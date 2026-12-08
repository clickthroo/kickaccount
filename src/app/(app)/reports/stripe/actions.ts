"use server";
import { revalidatePath } from "next/cache";
import { audit, requireUser } from "@/lib/auth";
import { accounts } from "@/lib/db";
import { env } from "@/lib/env";
import { syncStripe } from "@/lib/jobs/stripe-sync";

// Once a minute at most, so the button can't hammer Stripe.
const MIN_GAP_MS = 60_000;

export type SyncResult = { ok: boolean; message: string } | null;

export async function syncNowAction(): Promise<SyncResult> {
  const user = await requireUser("accountant");
  const [last] = await accounts()<{ last_run_at: Date }[]>`
    select max(last_run_at) as last_run_at from accounting.sync_runs where job like 'stripe%'
  `;
  if (last?.last_run_at && Date.now() - last.last_run_at.getTime() < MIN_GAP_MS) {
    return { ok: false, message: "Synced less than a minute ago. Try again shortly." };
  }

  const result = await syncStripe(env.stripeSecretKey);
  await audit(user.id, "stripe.sync_now", result);
  revalidatePath("/reports/stripe");

  const failed = Object.entries(result).filter(([, r]) => "error" in r);
  if (failed.length > 0) {
    return { ok: false, message: `Sync finished with errors: ${failed.map(([k, r]) => `${k}: ${"error" in r ? r.error : ""}`).join("; ")}` };
  }
  const n = (k: string) => (result[k] && "count" in result[k] ? result[k].count : 0);
  return { ok: true, message: `Synced: balance read, ${n("transactions")} transactions and ${n("payouts")} payouts checked.` };
}
