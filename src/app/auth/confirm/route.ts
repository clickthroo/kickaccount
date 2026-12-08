import type { EmailOtpType } from "@supabase/supabase-js";
import { type NextRequest, NextResponse } from "next/server";
import { PASSWORD_RESET_COOKIE } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";

// Landing point for invite and password-reset links: the ones generated on
// the Users page (token_hash) and the forgot-password email (token_hash, or a
// PKCE code with Supabase's default email template). Verifies the one-time
// token and starts a session, then sends the user to choose a password. A
// user with an authenticator has to pass two-step verification first; the
// reset cookie brings them back to /set-password after it.
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const tokenHash = params.get("token_hash");
  const code = params.get("code");
  const type = (params.get("type") ?? (code ? "recovery" : null)) as EmailOtpType | null;
  const target = request.nextUrl.clone();
  target.search = "";

  if (type === "invite" || type === "recovery") {
    const supabase = await supabaseServer();
    const { error } = tokenHash
      ? await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
      : code
        ? await supabase.auth.exchangeCodeForSession(code)
        : { error: new Error("no token") };
    if (!error) {
      target.pathname = "/set-password";
      const res = NextResponse.redirect(target);
      if (type === "recovery") {
        res.cookies.set(PASSWORD_RESET_COOKIE, "1", {
          httpOnly: true,
          secure: true,
          sameSite: "lax",
          path: "/",
          maxAge: 3600,
        });
      }
      return res;
    }
  }
  target.pathname = "/login";
  target.searchParams.set("link", "invalid");
  return NextResponse.redirect(target);
}
