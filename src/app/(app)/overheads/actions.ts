"use server";
import { revalidatePath } from "next/cache";
import { audit, requireUser } from "@/lib/auth";
import { accounts } from "@/lib/db";
import { addOverhead, voidOverhead } from "@/lib/data/pnl";
import { OVERHEAD_CATEGORIES, type OverheadCategory, parsePounds } from "@/lib/pnl";
import { BOOKS_START } from "@/lib/sales";

const UUID = /^[0-9a-f-]{36}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function text(form: FormData, key: string, max: number): string | null {
  return String(form.get(key) ?? "").trim().slice(0, max) || null;
}

export async function addOverheadAction(_prev: string | null, form: FormData): Promise<string | null> {
  const user = await requireUser("accountant");
  const incurredOn = String(form.get("incurredOn") ?? "");
  const category = String(form.get("category") ?? "") as OverheadCategory;
  const description = text(form, "description", 300);
  const supplier = text(form, "supplier", 200);
  const reference = text(form, "reference", 200);
  const amount = parsePounds(String(form.get("amount") ?? ""));
  const vatRaw = String(form.get("vat") ?? "").trim();
  const vat = vatRaw === "" ? 0 : parsePounds(vatRaw);

  if (!DATE.test(incurredOn) || Number.isNaN(Date.parse(incurredOn))) return "Enter the date of the bill.";
  if (incurredOn < BOOKS_START) return `The books start on ${BOOKS_START}.`;
  if (!(category in OVERHEAD_CATEGORIES)) return "Choose a category.";
  if (!description) return "Describe the cost.";
  if (amount === null) return "Enter the amount in pounds, e.g. 49.99.";
  if (vat === null) return "Enter the reclaimable VAT in pounds, or leave it blank.";

  const amountGbp = (amount / 100).toFixed(2);
  const vatGbp = (vat / 100).toFixed(2);
  await accounts().begin(async (sql) => {
    const id = await addOverhead(
      { incurredOn, category, supplier, description, amountGbp, vatGbp, reference, userId: user.id },
      sql,
    );
    await audit(user.id, "overhead.add", { id, incurredOn, category, amountGbp, vatGbp, supplier, reference }, sql);
  });
  revalidatePath("/overheads");
  revalidatePath("/reports/profit-loss");
  return null;
}

export async function voidOverheadAction(form: FormData) {
  const user = await requireUser("accountant");
  const id = String(form.get("id") ?? "");
  const reason = String(form.get("reason") ?? "").trim().slice(0, 300) || "Entered in error";
  if (!UUID.test(id)) return;
  await accounts().begin(async (sql) => {
    if (await voidOverhead(id, user.id, reason, sql)) await audit(user.id, "overhead.void", { id, reason }, sql);
  });
  revalidatePath("/overheads");
  revalidatePath("/reports/profit-loss");
}
