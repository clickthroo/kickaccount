"use client";
import { useActionState } from "react";
import { type CreateResult, createUserWithPassword, inviteUser, type LinkResult, resetLogin } from "./actions";

function LinkNotice({ state }: { state: LinkResult }) {
  if (!state) return null;
  if (state.error) return <p className="w-full text-sm text-warn">{state.error}</p>;
  return (
    <div className="w-full rounded-md bg-warn-bg p-3 text-sm">
      <p className="text-warn">
        Send this one-time link to {state.email} privately. It works once and expires (1 hour by default). It
        won&apos;t be shown again.
      </p>
      <input readOnly value={state.link} className="input mt-2 font-mono text-xs" onFocus={(e) => e.target.select()} />
    </div>
  );
}

export function InviteForm() {
  const [state, action, pending] = useActionState(inviteUser, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3 text-sm">
      <label className="min-w-56 flex-1">
        Email
        <input name="email" type="email" required className="input mt-1" />
      </label>
      <label>
        Role
        <select name="role" defaultValue="accountant" className="input mt-1">
          <option value="accountant">Accountant: view, enter costs, take snapshots</option>
          <option value="viewer">Viewer: read-only</option>
          <option value="owner">Owner: everything, including users</option>
        </select>
      </label>
      <button className="btn" disabled={pending}>
        {pending ? "Creating…" : "Create invite link"}
      </button>
      <LinkNotice state={state} />
    </form>
  );
}

export function ResetLoginForm({ userId }: { userId: string }) {
  const [state, action, pending] = useActionState(resetLogin, null);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="userId" value={userId} />
      <button className="btn btn-secondary py-1 text-xs" disabled={pending}>
        Reset login
      </button>
      <LinkNotice state={state} />
    </form>
  );
}

export function CreateUserForm() {
  const [state, action, pending] = useActionState(createUserWithPassword, null);
  const created = state && "password" in state ? state : null;
  return (
    <form action={action} className="space-y-3 text-sm">
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-56 flex-1">
          Email
          <input name="email" type="email" required autoComplete="off" className="input mt-1" />
        </label>
        <label>
          Role
          <select name="role" defaultValue="accountant" className="input mt-1">
            <option value="accountant">Accountant: view, enter costs, take snapshots</option>
            <option value="viewer">Viewer: read-only</option>
            <option value="owner">Owner: everything, including users</option>
          </select>
        </label>
        <label className="min-w-56 flex-1">
          Password
          <input
            name="password"
            type="text"
            minLength={12}
            autoComplete="new-password"
            placeholder="Leave blank to generate one"
            className="input mt-1 font-mono"
          />
        </label>
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" name="mustChange" defaultChecked /> Make them choose their own password at first sign-in
      </label>
      <button className="btn" disabled={pending}>
        {pending ? "Creating…" : "Create login"}
      </button>
      {state && "error" in state && <p className="text-sm text-warn">{state.error}</p>}
      {created && (
        <div className="rounded-md bg-warn-bg p-3">
          <p className="text-warn">
            Login created. Send these to {created.email} privately; the password won&apos;t be shown again. At first
            sign-in they&apos;ll set up an authenticator app
            {created.mustChange ? " and then choose their own password" : ""}.
          </p>
          <dl className="mt-2 grid gap-2 sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted">Email</dt>
              <dd>
                <input readOnly value={created.email} className="input font-mono text-xs" onFocus={(e) => e.target.select()} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Password</dt>
              <dd>
                <input readOnly value={created.password} className="input font-mono text-xs" onFocus={(e) => e.target.select()} />
              </dd>
            </div>
          </dl>
        </div>
      )}
    </form>
  );
}
