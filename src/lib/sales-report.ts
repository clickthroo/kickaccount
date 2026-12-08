// Sales & gross profit report: reporting periods and totals.
//
// Pure functions over SaleEconomics rows (sales.ts). Periods are UK local
// dates: a month runs from 00:00 Europe/London on the 1st, so a sale at
// 00:30 BST on 1 June counts in June, not May.
import { BOOKS_START, type SaleEconomics } from "./sales";

export type Period = { from: string; to: string; label: string; key: string };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// The UTC instant of 00:00 Europe/London on a YYYY-MM-DD date.
export function londonMidnight(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  // London's offset from UTC at that moment (0 in GMT, +1h in BST).
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(guess));
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  return new Date(guess - hour * 3_600_000);
}

export function londonToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(now);
}

function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

// Quick picks shown above the report.
export function presetPeriods(now = new Date()): Period[] {
  const today = londonToday(now);
  const ym = today.slice(0, 7);
  const [y, m] = ym.split("-").map(Number);
  const qStart = `${y}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, "0")}`;
  const tomorrow = new Date(Date.UTC(y, m - 1, Number(today.slice(8)) + 1)).toISOString().slice(0, 10);
  return [
    { key: "this-month", label: "This month", from: `${ym}-01`, to: `${addMonths(ym, 1)}-01` },
    { key: "last-month", label: "Last month", from: `${addMonths(ym, -1)}-01`, to: `${ym}-01` },
    { key: "this-quarter", label: "This quarter", from: `${qStart}-01`, to: `${addMonths(qStart, 3)}-01` },
    { key: "last-quarter", label: "Last quarter", from: `${addMonths(qStart, -3)}-01`, to: `${qStart}-01` },
    { key: "ytd", label: "Year to date", from: `${y}-01-01`, to: tomorrow },
    { key: "all", label: "Since books started", from: BOOKS_START, to: tomorrow },
  ];
}

// From ?period=<preset> or ?from=YYYY-MM-DD&to=YYYY-MM-DD (to inclusive in
// the URL, exclusive internally). Defaults to last month.
export function parsePeriod(params: Record<string, string | string[] | undefined>, now = new Date()): Period {
  const get = (k: string) => (typeof params[k] === "string" ? (params[k] as string) : undefined);
  const presets = presetPeriods(now);
  const from = get("from");
  const to = get("to");
  if (from && to && DATE.test(from) && DATE.test(to) && from <= to) {
    const [y, m, d] = to.split("-").map(Number);
    const toExclusive = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
    return { key: "custom", label: `${from} to ${to}`, from, to: toExclusive };
  }
  const preset = presets.find((p) => p.key === get("period")) ?? presets[1];
  if (preset.key === "this-month" || preset.key === "last-month") {
    return { ...preset, label: monthLabel(preset.from.slice(0, 7)) };
  }
  return preset;
}

export function periodRange(p: Period): { from: Date; to: Date } {
  return { from: londonMidnight(p.from), to: londonMidnight(p.to) };
}

// The inclusive last day, for showing and for the URL.
export function lastDay(p: Period): string {
  const [y, m, d] = p.to.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

export type SalesTotals = {
  sales: number;
  refunded: number;
  grossPence: number;
  checkoutVatPence: number;
  vatPence: number;
  netRevenuePence: number;
  refundedNetPence: number;
  stripeFeesPence: number;
  platformFeesPence: number;
  postagePence: number;
  dutyAbsorbedPence: number;
  costOfSalesPence: number;
  /** Over the sales that have every input except Stripe (see stripeMissing). */
  grossProfitPence: number;
  marginPct: number | null;
  missingCost: number;
  missingCostNetRevenuePence: number;
  stripeMissing: number;
  byTaxMode: Record<string, { sales: number; netRevenuePence: number }>;
};

// Revenue lost to a refund, ex VAT, in proportion to the gross refunded.
export function refundedNet(e: SaleEconomics): number {
  if (e.grossPence <= 0) return 0;
  return Math.round(e.netRevenuePence * Math.min(1, e.refundedPence / e.grossPence));
}

export function salesTotals(rows: SaleEconomics[]): SalesTotals {
  const t: SalesTotals = {
    sales: rows.length,
    refunded: 0,
    grossPence: 0,
    checkoutVatPence: 0,
    vatPence: 0,
    netRevenuePence: 0,
    refundedNetPence: 0,
    stripeFeesPence: 0,
    platformFeesPence: 0,
    postagePence: 0,
    dutyAbsorbedPence: 0,
    costOfSalesPence: 0,
    grossProfitPence: 0,
    marginPct: null,
    missingCost: 0,
    missingCostNetRevenuePence: 0,
    stripeMissing: 0,
    byTaxMode: {},
  };
  let profitableRevenue = 0;
  for (const e of rows) {
    if (e.refundedPence > 0) t.refunded += 1;
    t.grossPence += e.grossPence;
    t.checkoutVatPence += e.checkoutVatPence;
    t.vatPence += e.vatPence;
    t.netRevenuePence += e.netRevenuePence;
    t.refundedNetPence += refundedNet(e);
    t.stripeFeesPence += e.stripeFeePence ?? 0;
    t.platformFeesPence += e.platformFeesPence;
    t.postagePence += e.postageCostPence ?? 0;
    t.dutyAbsorbedPence += e.dutyAbsorbedPence;
    if (e.stripeFeePence === null) t.stripeMissing += 1;
    const mode = e.taxMode ?? "unknown";
    t.byTaxMode[mode] ??= { sales: 0, netRevenuePence: 0 };
    t.byTaxMode[mode].sales += 1;
    t.byTaxMode[mode].netRevenuePence += e.netRevenuePence - refundedNet(e);
    if (e.grossProfitPence === null) {
      t.missingCost += 1;
      t.missingCostNetRevenuePence += e.netRevenuePence - refundedNet(e);
    } else {
      t.costOfSalesPence += e.costOfSalePence ?? 0;
      t.grossProfitPence += e.grossProfitPence;
      profitableRevenue += e.netRevenuePence - refundedNet(e);
    }
  }
  t.marginPct = profitableRevenue > 0 ? Math.round((t.grossProfitPence / profitableRevenue) * 1000) / 10 : null;
  return t;
}
