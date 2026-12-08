"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { audit, canSetPassword, PASSWORD_RESET_COOKIE } from "@/lib/auth";
import { accounts } from "@/lib/db";
import { supabaseServer } from "@/lib/supabase/server";

export async function setPassword(_prev: string | null, form: FormData): Promise<string | null> {
  const password = String(form.get("password") ?? "");
  const confirm = String(form.get("confirm") ?? "");
  if (password.length < 12) return "Use at least 12 characters.";
  if (password !== confirm) return "The passwords don't match.";

  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  if (!(await canSetPassword())) redirect("/mfa");
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return error.message;
  await accounts()`update accounting.app_users set must_change_password = false where user_id = ${data.user.id}`;
  (await cookies()).delete(PASSWORD_RESET_COOKIE);
  await audit(data.user.id, "auth.password_set", {});
  redirect("/mfa");
}
