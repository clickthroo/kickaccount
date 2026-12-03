"use server";
import { revalidatePath } from "next/cache";
import { audit, type Role, requireUser } from "@/lib/auth";
import { accounts } from "@/lib/db";
import { supabaseAdmin } from "@/lib/supabase/server";

const ROLES: Role[] = ["owner", "accountant", "viewer"];
const UUID = /^[0-9a-f-]{36}$/i;

export type LinkResult = { error?: string; link?: string; email?: string } | null;

// Links are built only from APP_URL: deriving them from request headers would
// let a forged Host header point an invite at someone else's site.
function appOrigin() {
  const url = process.env.APP_URL;
  if (!url) throw new Error("APP_URL is not set; it's needed to build invite and reset links.");
  return url.replace(/\/$/, "");
}

// Deletes every Supabase session the user has (see migration 0003), so the
// change takes effect now rather than when their access token expires.
async function revokeSessions(userId: string) {
  await accounts()`select accounting.revoke_user_sessions(${userId})`;
}

// Invite links are generated here and handed to the owner to pass on, so
// KickAccount doesn't depend on Supabase's email templates or SMTP setup.
export async function inviteUser(_prev: LinkResult, form: FormData): Promise<LinkResult> {
  const owner = await requireUser("owner");
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const role = String(form.get("role") ?? "") as Role;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Enter a valid email." };
  if (!ROLES.includes(role)) return { error: "Choose a role." };
  const origin = appOrigin();

  const { data, error } = await supabaseAdmin().auth.admin.generateLink({ type: "invite", email });
  if (error || !data.user) return { error: error?.message ?? "Could not create the invite." };

  const userId = data.user.id;
  await accounts().begin(async (sql) => {
    await sql`
      insert into accounting.app_users (user_id, email, role, created_by)
      values (${userId}, ${email}, ${role}, ${owner.id})
      on conflict (user_id) do update set role = excluded.role, active = true
    `;
    await audit(owner.id, "users.invite", { email, role, userId }, sql);
  });
  revalidatePath("/admin/users");
  const link = `${origin}/auth/confirm?token_hash=${data.properties.hashed_token}&type=invite`;
  return { link, email };
}

// Issues a one-time link to set a new password, then clears the user's
// authenticator and signs them out everywhere; they enrol a new authenticator
// after setting the password. The link is created first so a failure leaves
// their existing login intact.
export async function resetLogin(_prev: LinkResult, form: FormData): Promise<LinkResult> {
  const owner = await requireUser("owner");
  const userId = String(form.get("userId") ?? "");
  if (!UUID.test(userId)) return { error: "Unknown user." };
  const [row] = await accounts()<{ email: string }[]>`
    select email from accounting.app_users where user_id = ${userId}
  `;
  if (!row) return { error: "Unknown user." };

  const origin = appOrigin();
  const admin = supabaseAdmin();
  const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email: row.email });
  if (error) return { error: error.message };

  const factors = await admin.auth.admin.mfa.listFactors({ userId });
  if (factors.error) return { error: factors.error.message };
  for (const f of factors.data.factors) {
    const { error: deleteError } = await admin.auth.admin.mfa.deleteFactor({ userId, id: f.id });
    if (deleteError) return { error: deleteError.message };
  }
  // Deleting a factor downgrades existing sessions to AAL1, where they could
  // enrol a new authenticator; revoke them so only the link holder can.
  await revokeSessions(userId);
  await audit(owner.id, "users.reset_login", { userId, email: row.email });
  const link = `${origin}/auth/confirm?token_hash=${data.properties.hashed_token}&type=recovery`;
  return { link, email: row.email };
}

export async function updateUser(form: FormData) {
  const owner = await requireUser("owner");
  const userId = String(form.get("userId") ?? "");
  const role = String(form.get("role") ?? "") as Role;
  const active = form.get("active") === "on";
  // The form only offers valid values, so anything else is a forged request.
  if (!UUID.test(userId) || !ROLES.includes(role)) throw new Error("Invalid user update.");
  // Your own row can't be changed here, so you can't lock yourself out (its
  // active box is disabled, so it never submits as active).
  if (userId === owner.id) return;

  await accounts().begin(async (sql) => {
    await sql`
      update accounting.app_users set role = ${role}, active = ${active} where user_id = ${userId}
    `;
    await audit(owner.id, "users.update", { userId, role, active }, sql);
  });
  // A ban stops the user signing in or refreshing; the active flag already
  // blocks every request, and revoking their sessions ends them now.
  const { error } = await supabaseAdmin().auth.admin.updateUserById(userId, { ban_duration: active ? "none" : "876000h" });
  if (error) throw new Error(`Saved, but Supabase didn't update the sign-in ban: ${error.message}`);
  if (!active) await revokeSessions(userId);
  revalidatePath("/admin/users");
}
