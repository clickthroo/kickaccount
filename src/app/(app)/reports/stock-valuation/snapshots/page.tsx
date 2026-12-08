import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { listSnapshots } from "@/lib/data/stock";
import { formatGbp } from "@/lib/stock-valuation";

export default async function SnapshotsPage({ searchParams }: PageProps<"/reports/stock-valuation/snapshots">) {
  await requireUser();
  const kind = (await searchParams).kind === "daily" ? "daily" : "manual";
  const snapshots = await listSnapshots(kind);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Stock valuation snapshots</h1>
        <p className="text-sm text-muted">
          Frozen copies of the valuation. They can&apos;t be edited or deleted. One is also taken automatically at
          the end of every day.
        </p>
      </div>
      <nav className="flex gap-2 text-sm">
        {(
          [
            ["manual", "Taken by hand"],
            ["daily", "Daily (automatic)"],
          ] as const
        ).map(([k, label]) => (
          <Link
            key={k}
            href={k === "daily" ? "/reports/stock-valuation/snapshots?kind=daily" : "/reports/stock-valuation/snapshots"}
            aria-current={kind === k ? "page" : undefined}
            className={`rounded-md border px-3 py-1 ${kind === k ? "border-foreground font-medium" : "border-border text-muted"}`}
          >
            {label}
          </Link>
        ))}
      </nav>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-3 py-2">Label</th>
              <th className="px-3 py-2">Taken</th>
              <th className="px-3 py-2">By</th>
              <th className="px-3 py-2 text-right">Units</th>
              <th className="px-3 py-2 text-right">Uncosted</th>
              <th className="px-3 py-2 text-right">Value at cost</th>
            </tr>
          </thead>
          <tbody>
            {snapshots.map((s) => (
              <tr key={s.id} className="border-b border-border last:border-0">
                <td className="px-3 py-2">
                  <Link href={`/reports/stock-valuation/snapshots/${s.id}`} className="hover:underline">
                    {s.label}
                  </Link>
                </td>
                <td className="px-3 py-2">
                  {s.taken_at.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })}
                </td>
                <td className="px-3 py-2">{s.taken_by_email ?? "Automatic"}</td>
                <td className="num px-3 py-2">{s.totals.units}</td>
                <td className="num px-3 py-2">{s.totals.uncostedUnits}</td>
                <td className="num px-3 py-2 font-medium">{formatGbp(s.totals.valueAtCostPence)}</td>
              </tr>
            ))}
            {snapshots.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted">
                  {kind === "daily" ? "No daily snapshots yet. The first is taken tonight." : "No snapshots yet. Take one from the stock valuation report."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
