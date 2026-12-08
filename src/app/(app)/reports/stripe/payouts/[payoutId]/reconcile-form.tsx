"use client";
import { useActionState } from "react";
import { reconcileAction } from "./actions";

export function ReconcileForm({ payoutId, arrivalDate }: { payoutId: string; arrivalDate: string }) {
  const [error, action, pending] = useActionState(reconcileAction, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3 text-sm">
      <input type="hidden" name="payoutId" value={payoutId} />
      <label>
        Date on bank statement
        <input type="date" name="bankDate" defaultValue={arrivalDate} required className="input mt-1" />
      </label>
      <label className="min-w-40">
        Bank reference
        <input name="bankReference" placeholder="As shown on the statement" className="input mt-1" />
      </label>
      <label className="min-w-48 flex-1">
        Note
        <input name="note" className="input mt-1" />
      </label>
      <button className="btn" disabled={pending}>
        {pending ? "Saving…" : "Matched in bank"}
      </button>
      {error && <p className="w-full text-warn">{error}</p>}
    </form>
  );
}
