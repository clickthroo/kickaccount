import { describe, expect, it } from "vitest";
import type { MarketplaceEconomics } from "./marketplace";
import { parsePounds, profitAndLoss } from "./pnl";
import type { SaleEconomics } from "./sales";

function sale(over: Partial<SaleEconomics> = {}): SaleEconomics {
  return {
    orderId: "o",
    listingId: "l",
    orderedAt: "2026-11-20T10:00:00.000Z",
    shippedAt: "2026-11-21T10:00:00.000Z",
    status: "completed",
    country: "GB",
    taxMode: "uk_vat",
    dutyMode: "DAP",
    iossEligible: false,
    grossPence: 5000,
    itemPence: 4700,
    shippingPence: 300,
    buyerFeePence: 0,
    discountPence: 0,
    checkoutVatPence: 833,
    vatPence: 500,
    vatBasis: "scheme",
    dutyCollectedPence: 0,
    customsGoodsPence: 0,
    dutyAbsorbedPence: 0,
    netRevenuePence: 4500,
    refundedPence: 0,
    refundSource: null,
    stripeFeePence: 100,
    platformFeesPence: 0,
    postageCostPence: 250,
    pddpPence: 0,
    landedCostPence: 2000,
    costOfSalePence: 2000,
    grossProfitPence: 2150,
    gaps: [],
    ...over,
  };
}

function mkt(over: Partial<MarketplaceEconomics> = {}): MarketplaceEconomics {
  return {
    orderId: "m",
    orderedAt: "2026-11-20T10:00:00.000Z",
    status: "completed",
    country: "GB",
    grossPence: 6000,
    sellerNetPence: 5400,
    passThroughVatPence: 0,
    takePence: 600,
    vatPence: 100,
    netTakePence: 500,
    refunded: false,
    stripeFeePence: 90,
    postageCostPence: 221,
    pddpPence: 0,
    profitPence: 189,
    gaps: [],
    ...over,
  };
}

describe("profitAndLoss", () => {
  it("adds direct and marketplace income, costs of sale and overheads", () => {
    const p = profitAndLoss({
      direct: [sale(), sale({ orderId: "o2", refundedPence: 5000, costOfSalePence: 0, postageCostPence: 0 })],
      marketplace: [mkt(), mkt({ orderId: "m2", pddpPence: 300 })],
      overheads: [
        { category: "software", amountPence: 2000 },
        { category: "software", amountPence: 500 },
        { category: "packaging", amountPence: 300 },
      ],
      stripeAccountFeesPence: 1441,
    });
    expect(p.income).toEqual({ directPence: 4500, marketplacePence: 1000, totalPence: 5500 });
    expect(p.costOfSales).toMatchObject({ shirtsPence: 2000, postagePence: 250 + 442, cardFeesPence: 380, pddpPence: 300 });
    expect(p.grossProfitPence).toBe(5500 - (2000 + 692 + 380 + 300));
    expect(p.overheads.lines.map((l) => [l.category, l.pence])).toEqual([
      ["software", 2500],
      ["packaging", 300],
      ["stripe_account", 1441],
    ]);
    expect(p.netProfitPence).toBe(p.grossProfitPence - 4241);
    expect(p.netMarginPct).toBe(Math.round((p.netProfitPence / 5500) * 1000) / 10);
  });

  it("counts income without a shirt cost and warns", () => {
    const p = profitAndLoss({
      direct: [sale({ costOfSalePence: null, grossProfitPence: null, stripeFeePence: null })],
      marketplace: [],
      overheads: [],
      stripeAccountFeesPence: 0,
    });
    expect(p.income.directPence).toBe(4500);
    expect(p.costOfSales.shirtsPence).toBe(0);
    expect(p.warnings).toMatchObject({ missingCost: 1, missingCostRevenuePence: 4500, stripeMissing: 1 });
    expect(p.overheads.lines).toEqual([]);
  });

  it("has no margin with no income", () => {
    const p = profitAndLoss({ direct: [], marketplace: [], overheads: [], stripeAccountFeesPence: 0 });
    expect(p.grossMarginPct).toBeNull();
    expect(p.netProfitPence).toBe(0);
  });
});

describe("parsePounds", () => {
  it("parses pounds into pence", () => {
    expect(parsePounds("12.34")).toBe(1234);
    expect(parsePounds("£1,200.5")).toBe(120050);
    expect(parsePounds("7")).toBe(700);
  });
  it("rejects anything else", () => {
    expect(parsePounds("")).toBeNull();
    expect(parsePounds("-1")).toBeNull();
    expect(parsePounds("1.234")).toBeNull();
    expect(parsePounds("abc")).toBeNull();
  });
});
