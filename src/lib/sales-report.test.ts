import { describe, expect, it } from "vitest";
import type { SaleEconomics } from "./sales";
import { lastDay, londonMidnight, parsePeriod, refundedNet, salesTotals } from "./sales-report";

function row(over: Partial<SaleEconomics> = {}): SaleEconomics {
  return {
    orderId: "o",
    listingId: "l",
    orderedAt: "2026-11-02T10:00:00.000Z",
    shippedAt: null,
    status: "completed",
    country: "GB",
    taxMode: "uk_vat",
    dutyMode: "DAP",
    iossEligible: false,
    grossPence: 4949,
    itemPence: 4400,
    shippingPence: 299,
    buyerFeePence: 250,
    discountPence: 0,
    checkoutVatPence: 825,
    vatPence: 825,
    vatBasis: "checkout",
    dutyCollectedPence: 0,
    customsGoodsPence: 4400,
    dutyAbsorbedPence: 0,
    netRevenuePence: 4124,
    refundedPence: 0,
    refundSource: null,
    stripeFeePence: 95,
    platformFeesPence: 0,
    postageCostPence: 221,
    pddpPence: 0,
    landedCostPence: 2000,
    costOfSalePence: 2000,
    grossProfitPence: 1808,
    gaps: [],
    ...over,
  };
}

describe("londonMidnight", () => {
  it("is 00:00 UTC in winter (GMT)", () => {
    expect(londonMidnight("2026-12-01").toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });
  it("is 23:00 UTC the day before in summer (BST)", () => {
    expect(londonMidnight("2026-06-01").toISOString()).toBe("2026-05-31T23:00:00.000Z");
  });
});

describe("parsePeriod", () => {
  const now = new Date("2026-12-03T12:00:00Z");
  it("defaults to last month", () => {
    const p = parsePeriod({}, now);
    expect([p.from, p.to, p.label]).toEqual(["2026-11-01", "2026-12-01", "November 2026"]);
  });
  it("reads a custom range with an inclusive end", () => {
    const p = parsePeriod({ from: "2026-10-01", to: "2026-12-31" }, now);
    expect([p.from, p.to, lastDay(p)]).toEqual(["2026-10-01", "2027-01-01", "2026-12-31"]);
  });
  it("ignores a backwards range", () => {
    expect(parsePeriod({ from: "2026-12-01", to: "2026-11-01" }, now).key).toBe("last-month");
  });
  it("works out the quarter", () => {
    const p = parsePeriod({ period: "this-quarter" }, now);
    expect([p.from, p.to]).toEqual(["2026-10-01", "2027-01-01"]);
  });
});

describe("salesTotals", () => {
  it("adds up sales and gross profit", () => {
    const t = salesTotals([row(), row({ orderId: "b" })]);
    expect(t.sales).toBe(2);
    expect(t.netRevenuePence).toBe(8248);
    expect(t.grossProfitPence).toBe(3616);
    expect(t.marginPct).toBe(43.8);
  });

  it("keeps sales without a landed cost out of gross profit and counts them", () => {
    const t = salesTotals([row(), row({ orderId: "b", grossProfitPence: null, costOfSalePence: null, landedCostPence: null })]);
    expect(t.grossProfitPence).toBe(1808);
    expect(t.missingCost).toBe(1);
    expect(t.missingCostNetRevenuePence).toBe(4124);
    expect(t.marginPct).toBe(43.8);
  });

  it("nets refunds off revenue", () => {
    const r = row({ refundedPence: 4949, refundSource: "status", costOfSalePence: 0, grossProfitPence: -316 });
    expect(refundedNet(r)).toBe(4124);
    const t = salesTotals([r]);
    expect(t.refunded).toBe(1);
    expect(t.byTaxMode.uk_vat.netRevenuePence).toBe(0);
  });

  it("counts sales still waiting on Stripe", () => {
    expect(salesTotals([row({ stripeFeePence: null })]).stripeMissing).toBe(1);
  });
});
