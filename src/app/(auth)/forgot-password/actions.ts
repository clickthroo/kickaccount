"use server";
import { audit } from "@/lib/auth";
import { accounts } from "@/lib/db";
import { supabaseServer } from "@/lib/supabase/server";

export type ForgotResult = { sent?: true; error?: string } | null;

const MAX_PER_HOUR = 3;

// Emails a password-reset link through Supabase Auth. The reply is the same
// whether or not the address has an account, so the form can't be used to
// find out who has one. Only active KickAccount users are sent a link, and
// each address gets at most a few an hour.
export async function requestReset(_prev: ForgotResult, form: FormData): Promise<ForgotResult> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Enter a valid email." };

  const origin = process.env.APP_URL?.replace(/\/$/, "");
  if (!origin) return { error: "Password reset isn't set up yet. Ask an owner to reset your login." };

  const sql = accounts();
  const [user] = await sql<{ user_id: string }[]>`
    select user_id from accounting.app_users where email = ${email} and active
  `;
  const [{ n }] = await sql<{ n: number }[]>`
    select count(*)::int as n from accounting.audit_log
    where action = 'auth.password_reset_requested' and detail->>'email' = ${email}
      and at > now() - interval '1 hour'
  `;
  if (user && n < MAX_PER_HOUR) {
    const supabase = await supabaseServer();
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${origin}/auth/confirm` });
    await audit(user.user_id, "auth.password_reset_requested", { email, ...(error ? { error: error.message } : {}) });
    if (error) console.error("password reset email failed", error.message);
  } else {
    await audit(null, "auth.password_reset_ignored", { email, reason: user ? "rate_limited" : "no_account" });
  }
  return { sent: true };
}
