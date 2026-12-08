import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth-shell";
import { getSessionState } from "@/lib/auth";
import { ForgotPasswordForm } from "./form";

export default async function ForgotPasswordPage() {
  const state = await getSessionState();
  if (state.kind === "ok") redirect("/");
  return (
    <AuthShell title="Reset your password">
      <ForgotPasswordForm />
      <p className="mt-4 text-xs text-muted">
        After the link you&apos;ll enter a code from your authenticator app, then choose a new password. Lost your
        authenticator too? Ask an owner to reset your login.
      </p>
      <p className="mt-2 text-xs">
        <Link href="/login" className="underline">
          Back to sign in
        </Link>
      </p>
    </AuthShell>
  );
}
