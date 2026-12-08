import { timingSafeEqual } from "node:crypto";
import { audit } from "@/lib/auth";
import { takeDailySnapshot } from "@/lib/data/stock";

// Called by Vercel Cron (vercel.json) once a day, late evening London time,
// with `Authorization: Bearer $CRON_SECRET`. Nothing else can run it.
export const maxDuration = 120;

function authorised(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(request: Request) {
  if (!authorised(request)) return new Response("Unauthorised", { status: 401 });
  try {
    const snap = await takeDailySnapshot();
    if (snap.created) {
      await audit(null, "stock_valuation.daily_snapshot", { snapshotId: snap.id, asOfDate: snap.asOfDate, items: snap.items });
    }
    return Response.json({ ok: true, ...snap });
  } catch (e) {
    console.error("daily stock snapshot failed", e);
    return Response.json({ ok: false, error: "snapshot failed" }, { status: 500 });
  }
}
