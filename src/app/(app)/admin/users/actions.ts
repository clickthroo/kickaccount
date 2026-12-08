"use server";
import { revalidatePath } from "next/cache";
import { audit, type Role, requireUser } from "@/lib/auth";
import { accounts } from "@/lib/db";
import { MIN_PASSWORD_LENGTH, temporaryPassword } from "@/lib/passwords";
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

export type CreateResult =
  | { error: string }
  | { email: string; password: string; generated: boolean; mustChange: boolean }
  | null;

// Creates a login with an email and password the owner passes on. Two-step
// verification is still required: the new user sets up an authenticator app
// at first sign-in. The password is returned once, never stored or logged.
export async function createUserWithPassword(_prev: CreateResult, form: FormData): Promise<CreateResult> {
  const owner = await requireUser("owner");
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const role = String(form.get("role") ?? "") as Role;
  const typed = String(form.get("password") ?? "");
  const mustChange = form.get("mustChange") === "on";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Enter a valid email." };
  if (!ROLES.includes(role)) return { error: "Choose a role." };
  if (typed && typed.length < MIN_PASSWORD_LENGTH) {
    return { error: `Use at least ${MIN_PASSWORD_LENGTH} characters, or leave it blank to generate one.` };
  }
  const password = typed || temporaryPassword();

  const [existing] = await accounts()<{ user_id: string }[]>`
    select user_id from accounting.app_users where email = ${email}
  `;
  if (existing) return { error: "That email already has a login. Use Reset login on their row instead." };

  const admin = supabaseAdmin();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) {
    return {
      error: /already|registered|exists/i.test(error?.message ?? "")
        ? "That email already has a Supabase login (perhaps an unused invite). Use Create invite link for it instead."
        : (error?.message ?? "Could not create the login."),
    };
  }
  const userId = data.user.id;
  try {
    await accounts().begin(async (sql) => {
      await sql`
        insert into accounting.app_users (user_id, email, role, created_by, must_change_password)
        values (${userId}, ${email}, ${role}, ${owner.id}, ${mustChange})
      `;
      await audit(owner.id, "users.create_with_password", { email, role, userId, mustChange, generated: !typed }, sql);
    });
  } catch (e) {
    // Don't leave a Supabase login KickAccount doesn't know about.
    await admin.auth.admin.deleteUser(userId);
    throw e;
  }
  revalidatePath("/admin/users");
  return { email, password, generated: !typed, mustChange };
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
