"use client";
import { useActionState } from "react";
import { syncNowAction } from "./actions";

export function SyncNowButton() {
  const [result, action, pending] = useActionState(syncNowAction, null);
  return (
    <form action={action} className="flex flex-col items-end gap-1">
      <button className="btn" disabled={pending}>
        {pending ? "Syncing with Stripe…" : "Sync now"}
      </button>
      {result && <p className={`max-w-xs text-right text-xs ${result.ok ? "text-ok" : "text-warn"}`}>{result.message}</p>}
    </form>
  );
}
