// Stock value at cost over time, rebuilt from Kickio's records.
//
// Kickio only keeps each listing's current quantity, so the quantity on an
// earlier day is worked back from today's: an item counts from the day it was
// acquired (purchase date, else check-in, else listing) and leaves on the day
// it was ordered, or the day it was deleted. Items are valued at today's
// landed cost, so a cost entered later is reflected all the way back. The
// snapshots, by contrast, are what was recorded at the time.
//
// Pure functions only. Money is pence; dates are YYYY-MM-DD (London).
import {
  type CostComponentRow,
  isInStock,
  type KickioStockRow,
  valueItem,
} from "./stock-valuation";

export type HistorySale = {
  listing_id: string;
  status: string;
  ordered_at: Date | string;
  quantity: number | null;
};

export type HistoryPoint = {
  date: string;
  valuePence: number;
  units: number;
  uncostedUnits: number;
};

const day = (d: Date | string): string => {
  const t = typeof d === "string" ? new Date(d) : d;
  return t.toLocaleDateString("en-CA", { timeZone: "Europe/London" });
};

const addDays = (date: string, n: number): string => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

// Days from `from` to `to` inclusive, every `step` days, always ending on `to`.
export function historyDates(from: string, to: string, step = 1): string[] {
  const out: string[] = [];
  for (let d = to; d >= from; d = addDays(d, -step)) out.push(d);
  return out.reverse();
}

type Track = { acquired: string; gone: string | null; base: number; unitCost: number | null; sold: { date: string; qty: number }[] };

export function stockHistory(
  rows: KickioStockRow[],
  components: CostComponentRow[],
  sales: HistorySale[],
  dates: string[],
  now: Date = new Date(),
): HistoryPoint[] {
  const byListing = new Map<string, CostComponentRow[]>();
  for (const c of components) {
    const list = byListing.get(c.listing_id);
    if (list) list.push(c);
    else byListing.set(c.listing_id, [c]);
  }
  const salesBy = new Map<string, HistorySale[]>();
  for (const s of sales) {
    const list = salesBy.get(s.listing_id);
    if (list) list.push(s);
    else salesBy.set(s.listing_id, [s]);
  }

  const tracks: Track[] = [];
  for (const row of rows) {
    const v = valueItem(row, byListing.get(row.listing_id) ?? [], now);
    if (!v.acquiredOn) continue;
    const inStock = isInStock(row);
    const deleted = row.deleted_at !== null;
    // What's on hand now, or what was on hand when the listing was deleted.
    const base = inStock || deleted ? Math.max(0, row.stock_quantity ?? 0) : 0;
    // A refunded order on an item that's back in stock was returned; it's in
    // `base` already, so it doesn't count as having left.
    const sold = (salesBy.get(row.listing_id) ?? [])
      .filter((s) => !(inStock && s.status === "refunded"))
      .map((s) => ({ date: day(s.ordered_at), qty: Math.max(1, s.quantity ?? 1) }));
    tracks.push({
      acquired: v.acquiredOn,
      gone: deleted ? day(row.deleted_at as Date | string) : null,
      base,
      unitCost: v.unitCostPence,
      sold,
    });
  }

  return dates.map((date) => {
    let valuePence = 0;
    let units = 0;
    let uncostedUnits = 0;
    for (const t of tracks) {
      if (t.acquired > date) continue;
      if (t.gone !== null && t.gone <= date) continue;
      // Held at the end of `date`: today's quantity plus whatever left after.
      let qty = t.base;
      for (const s of t.sold) if (s.date > date) qty += s.qty;
      if (qty === 0) continue;
      units += qty;
      if (t.unitCost === null) uncostedUnits += qty;
      else valuePence += t.unitCost * qty;
    }
    return { date, valuePence, units, uncostedUnits };
  });
}

// London day a daily snapshot stands for. The cron runs during the 23:00 UTC
// hour, which is 23:xx in winter and 00:xx the next day in summer; an hour
// back lands on the day being closed either way.
export function dailySnapshotDate(now = new Date()): string {
  return new Date(now.getTime() - 3_600_000).toLocaleDateString("en-CA", { timeZone: "Europe/London" });
}
