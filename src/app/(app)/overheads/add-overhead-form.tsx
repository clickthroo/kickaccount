"use client";
import { useActionState } from "react";
import { OVERHEAD_CATEGORIES } from "@/lib/pnl";
import { addOverheadAction } from "./actions";

export function AddOverheadForm({ today }: { today: string }) {
  const [error, action, pending] = useActionState(addOverheadAction, null);
  return (
    <form action={action} className="card flex flex-wrap items-end gap-3 p-4 text-sm">
      <label>
        Date
        <input type="date" name="incurredOn" defaultValue={today} required className="input mt-1" />
      </label>
      <label>
        Category
        <select name="category" defaultValue="software" className="input mt-1">
          {Object.entries(OVERHEAD_CATEGORIES).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="min-w-40">
        Supplier
        <input name="supplier" placeholder="e.g. Vercel" className="input mt-1" />
      </label>
      <label className="min-w-48 flex-1">
        Description
        <input name="description" required placeholder="What it was for" className="input mt-1" />
      </label>
      <label className="w-28">
        Cost (£, ex VAT)
        <input name="amount" inputMode="decimal" required placeholder="0.00" className="input mt-1" />
      </label>
      <label className="w-28">
        VAT to reclaim (£)
        <input name="vat" inputMode="decimal" placeholder="0.00" className="input mt-1" />
      </label>
      <label className="min-w-32">
        Invoice no.
        <input name="reference" className="input mt-1" />
      </label>
      <button className="btn" disabled={pending}>
        {pending ? "Adding…" : "Add cost"}
      </button>
      {error && <p className="w-full text-warn">{error}</p>}
    </form>
  );
}
