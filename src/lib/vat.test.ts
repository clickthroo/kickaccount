import { describe, expect, it } from "vitest";
import type { SaleEconomics } from "./sales";
import {
  gasQuarters,
  type ItemVatInfo,
  purchaseFlags,
  quarterEnding,
  quarterOf,
  quartersBetween,
  saleVat,
  saleVatDue,
  vatSummary,
} from "./vat";

function sale(over: Partial<SaleEconomics> = {}): SaleEconomics {
  return {
    orderId: "o",
    listingId: "l",
    orderedAt: "2026-11-02T10:00:00.000Z",
    shippedAt: "2026-11-03T10:00:00.000Z",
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
    stripeFeePence: null,
    platformFeesPence: 0,
    postageCostPence: 221,
    pddpPence: 0,
    landedCostPence: 2000,
    costOfSalePence: 2000,
    grossProfitPence: null,
    gaps: [],
    ...over,
  };
}

const item = (over: Partial<ItemVatInfo> = {}): ItemVatInfo => ({
  purchasePence: 2000,
  purchaseSource: "ebay",
  purchaseDate: "2026-10-05",
  condition: "Very Good",
  vatTreatment: "gas",
  ...over,
});

describe("quarters", () => {
  it("finds the calendar quarter", () => {
    expect(quarterOf("2026-11-15")).toMatchObject({ key: "2026-12", from: "2026-10-01", to: "2027-01-01" });
    expect(quarterOf("2026-01-01").key).toBe("2026-03");
  });
  it("labels and lists quarters", () => {
    expect(quarterEnding("2026-12").label).toBe("Oct–Dec 2026");
    expect(quartersBetween("2026-02-10", quarterEnding("2026-12")).map((q) => q.key)).toEqual([
      "2026-03",
      "2026-06",
      "2026-09",
      "2026-12",
    ]);
  });
});

describe("saleVat", () => {
  it("pools GAS goods and charges standard VAT on delivery and the buyer fee", () => {
    const v = saleVat(sale(), item());
    expect(v.treatment).toBe("gas");
    expect(v.goodsPence).toBe(4400);
    expect(v.goodsVatPence).toBe(0);
    expect(v.otherVatPence).toBe(Math.round(549 / 6));
  });

  it("charges margin-scheme VAT on the margin only", () => {
    const v = saleVat(sale({ itemPence: 70000, grossPence: 70549 }), item({ purchasePence: 60000, vatTreatment: "margin" }));
    expect(v.marginPence).toBe(10000);
    expect(v.goodsVatPence).toBe(1667);
    expect(v.flags).toContain("margin_check");
  });

  it("owes no margin-scheme VAT on a loss", () => {
    const v = saleVat(sale({ itemPence: 50000, grossPence: 50549 }), item({ purchasePence: 60000, vatTreatment: "margin" }));
    expect(v.goodsVatPence).toBe(0);
  });

  it("charges full VAT on standard-rated goods", () => {
    expect(saleVat(sale(), item({ vatTreatment: "standard", purchaseSource: "retailer" })).goodsVatPence).toBe(733);
  });

  it("assumes full VAT when there's no purchase record, and flags it", () => {
    const v = saleVat(sale(), item({ purchasePence: null, purchaseSource: null, purchaseDate: null, vatTreatment: "unknown" }));
    expect(v.goodsVatPence).toBe(733);
    expect(v.flags).toEqual(expect.arrayContaining(["no_cost", "no_source", "no_purchase_date"]));
  });

  it("zero-rates exports and flags missing proof of export", () => {
    const v = saleVat(sale({ country: "US", taxMode: "import_ddp", shippedAt: null }), item());
    expect(v.treatment).toBe("export");
    expect(v.goodsVatPence + v.otherVatPence).toBe(0);
    expect(v.flags).toContain("export_evidence");
    expect(saleVat(sale({ country: "BE", taxMode: "eu_ioss" }), item()).treatment).toBe("ioss");
  });

  it("drops a fully refunded sale", () => {
    const v = saleVat(sale({ refundedPence: 4949, status: "refunded" }), item());
    expect([v.goodsPence, v.otherPence, v.otherVatPence, v.checkoutVatPence]).toEqual([0, 0, 0, 0]);
  });
});

describe("purchaseFlags", () => {
  it("doesn't flag new-with-tags shirts bought without VAT: they qualify for GAS", () => {
    expect(purchaseFlags(item({ condition: "Brand New (With Tags)" }))).toEqual([]);
  });
  it("flags a missing purchase source", () => {
    expect(purchaseFlags(item({ purchaseSource: null }))).toEqual(["no_source"]);
  });
});

describe("gasQuarters", () => {
  const q3 = quarterEnding("2026-09");
  const q4 = quarterEnding("2026-12");

  it("charges VAT on sales less purchases for the quarter", () => {
    const sales = [saleVat(sale(), item())]; // £44 GAS goods in Q4
    const [g] = gasQuarters(sales, [{ purchaseDate: "2026-11-01", purchasePence: 2000, vatTreatment: "gas" }], [q4]);
    expect(g.marginPence).toBe(2400);
    expect(g.vatPence).toBe(400);
  });

  it("carries a negative margin into the next quarter", () => {
    const sales = [saleVat(sale(), item())];
    const purchases = [{ purchaseDate: "2026-08-01", purchasePence: 3000, vatTreatment: "gas" as const }];
    const [a, b] = gasQuarters(sales, purchases, [q3, q4]);
    expect(a).toMatchObject({ marginPence: -3000, vatPence: 0, carriedForwardPence: -3000 });
    expect(b).toMatchObject({ broughtForwardPence: -3000, marginPence: 1400, vatPence: 233 });
  });

  it("ignores standard-rated purchases", () => {
    const [g] = gasQuarters([], [{ purchaseDate: "2026-11-01", purchasePence: 2000, vatTreatment: "standard" }], [q4]);
    expect(g.purchasesPence).toBe(0);
  });
});

describe("vatSummary", () => {
  it("adds up output VAT and estimates input VAT", () => {
    const q4 = quarterEnding("2026-12");
    const sales = [saleVat(sale(), item()), saleVat(sale({ orderId: "b" }), item({ vatTreatment: "standard", purchaseSource: "retailer" }))];
    const [g] = gasQuarters(sales, [], [q4]);
    const s = vatSummary(q4, sales, g, [
      { purchaseDate: "2026-10-10", purchasePence: 2400, vatTreatment: "standard", purchaseSource: "retailer", importVatPence: 0 },
      { purchaseDate: "2026-10-10", purchasePence: 2400, vatTreatment: "standard", purchaseSource: "ebay", importVatPence: 500 },
    ]);
    expect(s.standardGoodsVatPence).toBe(733);
    expect(s.gas.vatPence).toBe(733);
    expect(s.outputVatPence).toBe(733 + 733 + 2 * 92);
    expect(s.checkoutVatPence).toBe(1650);
    expect(s.inputVat).toEqual({ vatReceiptsPence: 400, importPence: 500 });
  });
});

describe("saleVatDue", () => {
  it("charges a GAS shirt 1/6 of its own margin plus 20% of delivery and fees", () => {
    // £44 shirt bought for £20: margin £24 → £4.00; delivery + fee £5.49 → £0.92.
    expect(saleVatDue(saleVat(sale(), item()))).toBe(400 + 92);
  });
  it("owes nothing on a GAS shirt sold at a loss, except on delivery and fees", () => {
    expect(saleVatDue(saleVat(sale(), item({ purchasePence: 5000 })))).toBe(92);
  });
  it("charges full VAT when there's no purchase record", () => {
    expect(saleVatDue(saleVat(sale(), item({ purchasePence: null, vatTreatment: "unknown" })))).toBe(733 + 92);
  });
});
