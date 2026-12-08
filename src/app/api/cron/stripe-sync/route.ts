import { timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { syncStripe } from "@/lib/jobs/stripe-sync";

// Called by Vercel Cron (vercel.json), which sends
// `Authorization: Bearer $CRON_SECRET`. Nothing else can run it.
export const maxDuration = 300;

function authorised(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(request: Request) {
  if (!authorised(request)) return new Response("Unauthorised", { status: 401 });
  const result = await syncStripe(env.stripeSecretKey);
  const ok = Object.values(result).every((r) => !("error" in r));
  return Response.json({ ok, result }, { status: ok ? 200 : 500 });
}
