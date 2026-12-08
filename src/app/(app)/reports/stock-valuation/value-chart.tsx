"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ValuationHistory } from "@/lib/data/stock";

type Range = "30" | "90" | "all";
const RANGES: { key: Range; label: string }[] = [
  { key: "30", label: "30 days" },
  { key: "90", label: "90 days" },
  { key: "all", label: "All" },
];

const HEIGHT = 240;
const PAD = { top: 16, right: 16, bottom: 28, left: 64 };

const gbp = (pence: number, whole = false) =>
  (pence / 100).toLocaleString("en-GB", {
    style: "currency",
    currency: "GBP",
    maximumFractionDigits: whole ? 0 : 2,
    minimumFractionDigits: whole ? 0 : 2,
  });
const shortGbp = (pence: number) => {
  const p = pence / 100;
  if (p >= 1_000_000) return `£${(p / 1_000_000).toLocaleString("en-GB", { maximumFractionDigits: 1 })}m`;
  return p >= 1000 ? `£${(p / 1000).toLocaleString("en-GB", { maximumFractionDigits: 1 })}k` : `£${Math.round(p)}`;
};
const dateLabel = (d: string, year = false) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(year ? { year: "numeric" } : {}),
  });

// A round step for about four gridlines.
function niceStep(max: number): number {
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
}

export function ValueChart({ history }: { history: ValuationHistory }) {
  const [range, setRange] = useState<Range>("all");
  const [hover, setHover] = useState<number | null>(null);
  const [width, setWidth] = useState(720);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const points = useMemo(
    () => (range === "all" ? history.points : history.points.slice(-Number(range))),
    [history.points, range],
  );
  const from = points[0]?.date ?? "";
  const snapshots = history.snapshots.filter((s) => s.date >= from);
  const daily = history.daily.filter((d) => d.date >= from);
  const dailyBy = new Map(daily.map((d) => [d.date, d]));

  if (points.length < 2) {
    return <p className="text-sm text-muted">Not enough history to chart yet.</p>;
  }

  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const max = Math.max(...points.map((p) => p.valuePence), ...snapshots.map((s) => s.valuePence), ...daily.map((d) => d.valuePence), 1);
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);

  const index = new Map(points.map((p, i) => [p.date, i]));
  const x = (i: number) => PAD.left + (i / (points.length - 1)) * plotW;
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.valuePence).toFixed(1)}`).join("");
  // The recorded line, broken wherever a day has no daily snapshot.
  let recorded = "";
  points.forEach((p, i) => {
    const d = dailyBy.get(p.date);
    if (!d) return;
    const joined = i > 0 && dailyBy.has(points[i - 1].date);
    recorded += `${joined ? "L" : "M"}${x(i).toFixed(1)},${y(d.valuePence).toFixed(1)}`;
  });
  const lone = daily.length === 1 ? index.get(daily[0].date) : undefined;
  const area = `${path}L${x(points.length - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z`;

  const xTicks = Math.min(6, Math.max(2, Math.floor(plotW / 110)));
  const xTickIdx = Array.from({ length: xTicks }, (_, k) => Math.round((k / (xTicks - 1)) * (points.length - 1)));

  const last = points[points.length - 1];
  const first = points[0];
  const change = last.valuePence - first.valuePence;
  const h = hover === null ? null : points[hover];
  const hSnap = h ? snapshots.find((s) => s.date === h.date) : undefined;
  const hDaily = h ? dailyBy.get(h.date) : undefined;

  const pick = (clientX: number) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return;
    const i = Math.round(((clientX - rect.left - PAD.left) / plotW) * (points.length - 1));
    setHover(Math.min(points.length - 1, Math.max(0, i)));
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium">Value at cost over time</h2>
          <p className="text-xs text-muted">
            {gbp(last.valuePence, true)} today · {change >= 0 ? "up" : "down"} {gbp(Math.abs(change), true)} since{" "}
            {dateLabel(first.date, true)}
          </p>
        </div>
        <div className="flex gap-1" role="group" aria-label="Time range">
          {RANGES.map((r) => (
            <button
              key={r.key}
              type="button"
              onClick={() => {
                setRange(r.key);
                setHover(null);
              }}
              aria-pressed={range === r.key}
              className={`rounded-md border px-2 py-1 text-xs ${
                range === r.key ? "border-foreground font-medium" : "border-border text-muted"
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <div ref={box} className="relative" onPointerLeave={() => setHover(null)}>
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={`Stock value at cost from ${dateLabel(first.date, true)} to ${dateLabel(last.date, true)}: ${gbp(first.valuePence, true)} to ${gbp(last.valuePence, true)}`}
          className="block touch-none"
          onPointerMove={(e) => pick(e.clientX)}
          onPointerDown={(e) => pick(e.clientX)}
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") setHover((i) => Math.max(0, (i ?? points.length) - 1));
            if (e.key === "ArrowRight") setHover((i) => Math.min(points.length - 1, (i ?? -1) + 1));
          }}
          onBlur={() => setHover(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} />
              <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--muted)">
                {shortGbp(t)}
              </text>
            </g>
          ))}
          {xTickIdx.map((i, k) => (
            <text
              key={i}
              x={x(i)}
              y={HEIGHT - 8}
              textAnchor={k === 0 ? "start" : k === xTickIdx.length - 1 ? "end" : "middle"}
              fontSize={11}
              fill="var(--muted)"
            >
              {dateLabel(points[i].date)}
            </text>
          ))}
          <path d={area} fill="var(--series-1)" opacity={0.08} />
          <path d={path} fill="none" stroke="var(--series-1)" strokeWidth={2} strokeLinejoin="round" />
          {recorded && (
            <path d={recorded} fill="none" stroke="var(--series-2)" strokeWidth={2} strokeLinejoin="round" />
          )}
          {lone !== undefined && (
            <circle cx={x(lone)} cy={y(daily[0].valuePence)} r={4} fill="var(--series-2)" stroke="var(--surface)" strokeWidth={2} />
          )}
          {snapshots.map((s) => {
            const i = index.get(s.date);
            if (i === undefined) return null;
            return (
              <circle
                key={s.id}
                cx={x(i)}
                cy={y(s.valuePence)}
                r={4.5}
                fill="var(--surface)"
                stroke="var(--foreground)"
                strokeWidth={2}
              />
            );
          })}
          {h && hover !== null && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + plotH} stroke="var(--muted)" strokeWidth={1} />
              <circle cx={x(hover)} cy={y(h.valuePence)} r={4} fill="var(--series-1)" stroke="var(--surface)" strokeWidth={2} />
              {hDaily && (
                <circle cx={x(hover)} cy={y(hDaily.valuePence)} r={4} fill="var(--series-2)" stroke="var(--surface)" strokeWidth={2} />
              )}
            </g>
          )}
        </svg>

        {h && hover !== null && (
          <div
            className="pointer-events-none absolute top-2 z-10 min-w-40 rounded-md border border-border bg-surface p-2 text-xs shadow-sm"
            style={x(hover) > width / 2 ? { right: width - x(hover) + 12 } : { left: x(hover) + 12 }}
          >
            <p className="text-muted">{dateLabel(h.date, true)}</p>
            {hDaily && (
              <p className="mt-1 flex items-center gap-2">
                <span className="inline-block h-0.5 w-3 bg-series-2" />
                <span className="num text-sm font-semibold text-foreground">{gbp(hDaily.valuePence)}</span>
                <span className="text-muted">recorded</span>
              </p>
            )}
            <p className="mt-1 flex items-center gap-2">
              <span className="inline-block h-0.5 w-3 bg-series-1" />
              <span className="num text-sm font-semibold text-foreground">{gbp(h.valuePence)}</span>
              <span className="text-muted">rebuilt</span>
            </p>
            <p className="text-muted">
              {h.units} units{h.uncostedUnits ? ` · ${h.uncostedUnits} uncosted` : ""}
            </p>
            {hSnap && (
              <p className="mt-1 border-t border-border pt-1">
                <span className="num font-semibold">{gbp(hSnap.valuePence)}</span>{" "}
                <span className="text-muted">snapshot: {hSnap.label}</span>
              </p>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-4 text-xs text-muted">
        <span className="flex items-center gap-2">
          <span className="inline-block h-0.5 w-4 bg-series-1" /> Rebuilt from Kickio records, at today&apos;s costs
        </span>
        {daily.length > 0 && (
          <span className="flex items-center gap-2">
            <span className="inline-block h-0.5 w-4 bg-series-2" /> Recorded at the end of each day
          </span>
        )}
        {snapshots.length > 0 && (
          <span className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-foreground" /> Snapshot (as
            recorded at the time)
          </span>
        )}
      </div>

      <details className="text-sm">
        <summary className="cursor-pointer text-xs text-muted">Show as a table</summary>
        <div className="mt-2 max-h-72 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="py-1">Date</th>
                <th className="py-1 text-right">Rebuilt</th>
                <th className="py-1 text-right">Recorded</th>
                <th className="py-1 text-right">Units</th>
                <th className="py-1 text-right">Uncosted</th>
              </tr>
            </thead>
            <tbody>
              {[...points].reverse().map((p) => (
                <tr key={p.date} className="border-t border-border">
                  <td className="py-1">{dateLabel(p.date, true)}</td>
                  <td className="num py-1">{gbp(p.valuePence)}</td>
                  <td className="num py-1">{dailyBy.has(p.date) ? gbp(dailyBy.get(p.date)!.valuePence) : "—"}</td>
                  <td className="num py-1">{p.units}</td>
                  <td className="num py-1">{p.uncostedUnits}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
