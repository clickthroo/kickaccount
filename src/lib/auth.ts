import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { accounts, type Db } from "./db";
import { supabaseServer } from "./supabase/server";

export type Role = "owner" | "accountant" | "viewer";

const RANK: Record<Role, number> = { viewer: 1, accountant: 2, owner: 3 };

export type AppUser = { id: string; email: string; role: Role; mustChangePassword: boolean };

// Set when someone follows a forgot-password link: once they're through
// two-step verification they're sent to choose a new password.
export const PASSWORD_RESET_COOKIE = "ka_pw_reset";

export type SessionState =
  | { kind: "signed-out" }
  | { kind: "needs-mfa" }
  | { kind: "not-authorised"; email: string }
  | { kind: "ok"; user: AppUser };

// Resolves the current request's session. Every check is server-side:
//  1. Supabase validates the session with the Auth server (getUser, not getSession).
//  2. The session must be at AAL2, i.e. the user has passed a TOTP challenge.
//  3. The user must have an active row in accounting.app_users.
export const getSessionState = cache(async (): Promise<SessionState> => {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return { kind: "signed-out" };

  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel !== "aal2") return { kind: "needs-mfa" };

  const rows = await accounts()<{ email: string; role: Role; must_change_password: boolean }[]>`
    select email, role, must_change_password from accounting.app_users
    where user_id = ${data.user.id} and active
  `;
  if (rows.length === 0) return { kind: "not-authorised", email: data.user.email ?? "" };
  return {
    kind: "ok",
    user: { id: data.user.id, email: rows[0].email, role: rows[0].role, mustChangePassword: rows[0].must_change_password },
  };
});

// Who may set a password at /set-password: a session that has passed TOTP, or
// one for an account with no verified authenticator yet (a new invite, or a
// login the owner has reset). A session that has only the password of an
// account with an authenticator can't, so a leaked password can't be used to
// take over the account.
export async function canSetPassword(): Promise<boolean> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return false;
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return aal?.currentLevel === "aal2" || aal?.nextLevel === "aal1";
}

export async function requireUser(minRole: Role = "viewer"): Promise<AppUser> {
  const state = await getSessionState();
  if (state.kind === "signed-out") redirect("/login");
  if (state.kind === "needs-mfa") redirect("/mfa");
  if (state.kind === "not-authorised") redirect("/not-authorised");
  if (state.user.mustChangePassword || (await cookies()).has(PASSWORD_RESET_COOKIE)) redirect("/set-password");
  if (RANK[state.user.role] < RANK[minRole]) redirect("/not-authorised");
  return state.user;
}

export function hasRole(user: AppUser, minRole: Role): boolean {
  return RANK[user.role] >= RANK[minRole];
}

// Pass the transaction when auditing a change, so the change and its audit
// row commit or roll back together.
export async function audit(
  userId: string | null,
  action: string,
  detail: Record<string, unknown> = {},
  sql: Db = accounts(),
) {
  await sql`
    insert into accounting.audit_log (user_id, action, detail)
    values (${userId}, ${action}, ${sql.json(detail as never)})
  `;
}
