"use client";
import { useActionState } from "react";
import { requestReset } from "./actions";

export function ForgotPasswordForm() {
  const [state, action, pending] = useActionState(requestReset, null);
  if (state?.sent) {
    return (
      <p className="rounded-md bg-ok-bg p-3 text-sm text-ok">
        If that email has a KickAccount login, a reset link is on its way. It works once and expires in an hour.
        Check your spam folder if it doesn&apos;t arrive.
      </p>
    );
  }
  return (
    <form action={action} className="space-y-3">
      <label className="block text-sm">
        Email
        <input name="email" type="email" autoComplete="username" required className="input mt-1" />
      </label>
      {state?.error && <p className="text-sm text-warn">{state.error}</p>}
      <button className="btn w-full justify-center" disabled={pending}>
        {pending ? "Sending…" : "Email me a reset link"}
      </button>
    </form>
  );
}
