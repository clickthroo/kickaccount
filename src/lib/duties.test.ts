import { describe, expect, it } from "vitest";
import { importsInPeriod, isOverseas, outboundOrder, outboundTotals } from "./duties";
import type { SaleEconomics } from "./sales";

function sale(over: Partial<SaleEconomics> = {}): SaleEconomics {
  return {
    orderId: "o",
    listingId: "l",
    orderedAt: "2026-11-20T10:00:00.000Z",
    shippedAt: "2026-11-21T10:00:00.000Z",
    status: "completed",
    country: "US",
    taxMode: "import_ddp",
    dutyMode: "DDP",
    iossEligible: false,
    grossPence: 6000,
    itemPence: 4400,
    shippingPence: 1200,
    buyerFeePence: 400,
    discountPence: 0,
    checkoutVatPence: 0,
    vatPence: 0,
    vatBasis: "checkout",
    dutyCollectedPence: 528,
    customsGoodsPence: 4400,
    dutyAbsorbedPence: 0,
    netRevenuePence: 6000,
    refundedPence: 0,
    refundSource: null,
    stripeFeePence: null,
    platformFeesPence: 0,
    postageCostPence: 1100,
    pddpPence: 0,
    landedCostPence: 2000,
    costOfSalePence: 2000,
    grossProfitPence: null,
    gaps: [],
    ...over,
  };
}

describe("outbound duty", () => {
  it("only counts orders sent outside the UK", () => {
    expect(isOverseas(sale())).toBe(true);
    expect(isOverseas(sale({ country: "GB" }))).toBe(false);
  });

  it("totals duty collected and absorbed by country", () => {
    const t = outboundTotals([
      outboundOrder(sale()),
      outboundOrder(sale({ orderId: "b", country: "de", taxMode: "eu_ioss", dutyCollectedPence: 0, dutyAbsorbedPence: 300, checkoutVatPence: 800 })),
      outboundOrder(sale({ orderId: "c", dutyMode: "DAP", dutyCollectedPence: 0 })),
    ]);
    expect([t.orders, t.ddp, t.dap]).toEqual([3, 2, 1]);
    expect(t.dutyCollectedPence).toBe(528);
    expect(t.dutyAbsorbedPence).toBe(300);
    expect(t.destinationTaxPence).toBe(800);
    expect(t.byCountry.map((c) => [c.country, c.orders])).toEqual([["US", 2], ["DE", 1]]);
  });

  it("nets off a refund, but keeps absorbed duty once shipped", () => {
    const o = outboundOrder(sale({ refundedPence: 6000, status: "refunded", dutyAbsorbedPence: 300 }));
    expect(o.dutyCollectedPence).toBe(0);
    expect(o.dutyAbsorbedPence).toBe(300);
    expect(outboundOrder(sale({ refundedPence: 6000, shippedAt: null, dutyAbsorbedPence: 300 })).dutyAbsorbedPence).toBe(0);
  });

  it("flags duty-paid orders not yet shipped", () => {
    expect(outboundTotals([outboundOrder(sale({ shippedAt: null }))]).unshippedDdp).toBe(1);
  });
});

describe("importsInPeriod", () => {
  const item = (over = {}) => ({
    listingId: "l",
    stockCode: null,
    title: "Shirt",
    purchaseDate: "2026-11-05",
    purchasePence: 3000,
    dutyPence: 360,
    importVatPence: 672,
    ...over,
  });
  it("totals imports bought in the period by month, and lists undated ones", () => {
    const r = importsInPeriod(
      [item(), item({ purchaseDate: "2026-12-01" }), item({ purchaseDate: null }), item({ dutyPence: 0, importVatPence: 0 })],
      "2026-11-01",
      "2027-01-01",
    );
    expect(r.totals).toMatchObject({ items: 2, dutyPence: 720, importVatPence: 1344, undated: 1 });
    expect(r.totals.byMonth.map((m) => m.month)).toEqual(["2026-11", "2026-12"]);
  });
});
