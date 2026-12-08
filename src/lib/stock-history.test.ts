import { describe, expect, it } from "vitest";
import { dailySnapshotDate, historyDates, stockHistory } from "./stock-history";
import type { KickioStockRow } from "./stock-valuation";

const row = (over: Partial<KickioStockRow> = {}): KickioStockRow => ({
  listing_id: "a",
  title: "Shirt",
  team: null,
  season: null,
  player_name: null,
  size: null,
  condition: null,
  status: "active",
  stock_quantity: 1,
  price_cents: 5000,
  currency: "GBP",
  created_at: "2026-06-01T10:00:00Z",
  deleted_at: null,
  cost_price_gbp: "20.00",
  purchase_date: null,
  purchase_source: "ebay",
  stock_code: null,
  checked_in_at: "2026-06-01T10:00:00Z",
  location: null,
  ...over,
});

const dates = ["2026-05-31", "2026-06-01", "2026-06-10", "2026-06-20"];
const values = (pts: ReturnType<typeof stockHistory>) => pts.map((p) => p.valuePence);

describe("historyDates", () => {
  it("steps back from the end date", () => {
    expect(historyDates("2026-06-01", "2026-06-15", 7)).toEqual(["2026-06-01", "2026-06-08", "2026-06-15"]);
    expect(historyDates("2026-06-02", "2026-06-15", 7)).toEqual(["2026-06-08", "2026-06-15"]);
  });
});

describe("stockHistory", () => {
  it("counts stock from the day it was checked in", () => {
    expect(values(stockHistory([row()], [], [], dates))).toEqual([0, 2000, 2000, 2000]);
  });
  it("counts a sold item until the day it was ordered", () => {
    const sold = row({ status: "sold", stock_quantity: 0 });
    const sale = { listing_id: "a", status: "completed", ordered_at: "2026-06-10T12:00:00Z", quantity: 1 };
    expect(values(stockHistory([sold], [], [sale], dates))).toEqual([0, 2000, 0, 0]);
  });
  it("adds back units sold later for multi-quantity listings", () => {
    const multi = row({ stock_quantity: 2 });
    const sale = { listing_id: "a", status: "paid", ordered_at: "2026-06-15T12:00:00Z", quantity: 1 };
    expect(stockHistory([multi], [], [sale], dates).map((p) => p.units)).toEqual([0, 3, 3, 2]);
  });
  it("ignores a refunded order on an item that's back in stock", () => {
    const sale = { listing_id: "a", status: "refunded", ordered_at: "2026-06-05T12:00:00Z", quantity: 1 };
    expect(values(stockHistory([row()], [], [sale], dates))).toEqual([0, 2000, 2000, 2000]);
  });
  it("drops a deleted listing on the day it was deleted", () => {
    const gone = row({ status: "removed", deleted_at: "2026-06-10T09:00:00Z" });
    expect(values(stockHistory([gone], [], [], dates))).toEqual([0, 2000, 0, 0]);
  });
  it("counts uncosted units separately and uses the landed-cost ledger", () => {
    const pts = stockHistory(
      [row(), row({ listing_id: "b", cost_price_gbp: null })],
      [{ listing_id: "a", component: "inbound_shipping", amount_gbp: "3.50" }],
      [],
      ["2026-06-10"],
    );
    expect(pts[0]).toEqual({ date: "2026-06-10", valuePence: 2350, units: 2, uncostedUnits: 1 });
  });
});

describe("dailySnapshotDate", () => {
  it("closes the London day whether the cron runs at 23:xx GMT or 00:xx BST", () => {
    expect(dailySnapshotDate(new Date("2026-12-08T23:41:00Z"))).toBe("2026-12-08");
    expect(dailySnapshotDate(new Date("2026-07-08T23:41:00Z"))).toBe("2026-07-08"); // 00:41 BST on the 9th
    expect(dailySnapshotDate(new Date("2026-07-08T23:05:00Z"))).toBe("2026-07-08");
  });
});
