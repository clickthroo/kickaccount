"use server";
import { revalidatePath } from "next/cache";
import { audit, requireUser } from "@/lib/auth";
import { accounts } from "@/lib/db";
import { loadPayout, reconcilePayout, voidReconciliation } from "@/lib/data/stripe";

const PAYOUT = /^po_[A-Za-z0-9]{1,100}$/;
const UUID = /^[0-9a-f-]{36}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function reconcileAction(_prev: string | null, form: FormData): Promise<string | null> {
  const user = await requireUser("accountant");
  const payoutId = String(form.get("payoutId") ?? "");
  const bankDate = String(form.get("bankDate") ?? "");
  const bankReference = String(form.get("bankReference") ?? "").trim().slice(0, 200) || null;
  const note = String(form.get("note") ?? "").trim().slice(0, 500) || null;
  if (!PAYOUT.test(payoutId)) return "Unknown payout.";
  if (!DATE.test(bankDate) || Number.isNaN(Date.parse(bankDate))) return "Enter the date it reached the bank.";
  const detail = await loadPayout(payoutId);
  if (!detail) return "Unknown payout.";
  if (detail.payout.status !== "paid") return "Only a paid payout can be matched to the bank.";

  try {
    await accounts().begin(async (sql) => {
      const id = await reconcilePayout({ payoutId, bankDate, bankReference, note, userId: user.id }, sql);
      await audit(user.id, "stripe_payout.reconcile", { id, payoutId, bankDate, bankReference }, sql);
    });
  } catch (e) {
    if ((e as { code?: string }).code === "23505") return "This payout is already matched; void that first.";
    throw e;
  }
  revalidatePath(`/reports/stripe/payouts/${payoutId}`);
  revalidatePath("/reports/stripe");
  return null;
}

export async function voidReconciliationAction(form: FormData) {
  const user = await requireUser("accountant");
  const id = String(form.get("id") ?? "");
  const reason = String(form.get("reason") ?? "").trim().slice(0, 300) || "Entered in error";
  if (!UUID.test(id)) return;
  const payoutId = await accounts().begin(async (sql) => {
    const payoutId = await voidReconciliation(id, user.id, reason, sql);
    if (payoutId) await audit(user.id, "stripe_payout.unreconcile", { id, payoutId, reason }, sql);
    return payoutId;
  });
  if (payoutId) {
    revalidatePath(`/reports/stripe/payouts/${payoutId}`);
    revalidatePath("/reports/stripe");
  }
}
