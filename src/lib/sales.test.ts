import { describe, expect, it } from "vitest";
import { allocateStripe, type HouseSaleRow, isTestOrder, saleEconomics, type StripeTxn } from "./sales";

// Shaped like a real Kickio Direct UK order: £44 shirt + £2.99 shipping +
// £2.50 buyer fee = £49.49, VAT 1/6 of the total.
function sale(over: Partial<HouseSaleRow> = {}): HouseSaleRow {
  return {
    order_id: "o1",
    listing_id: "l1",
    checkout_group_id: null,
    status: "completed",
    ordered_at: "2026-11-02T10:00:00Z",
    shipped_at: null,
    completed_at: null,
    quantity: 1,
    currency: "GBP",
    payment_intent_id: "pi_1",
    amount_cents: 4949,
    item_price_cents: 4400,
    shipping_cents: 299,
    discount_gbp_cents: null,
    code_discount_gbp_cents: null,
    credit_gbp_cents: 0,
    fee_cents: 0,
    application_fee_cents: 0,
    commission_gbp_cents: 0,
    authentication_fee_gbp_cents: 0,
    provider_shipping_cents: 221,
    shipment_cost_cents: null,
    return_received_at: null,
    country_code: "GB",
    tax_mode: "uk_vat",
    duty_mode: "DAP",
    ioss_eligible: false,
    vat_included: true,
    vat_rate_pct: "20.000",
    snapshot_vat_gbp_cents: 825,
    duty_gbp_cents: 0,
    customs_goods_gbp_cents: 4400,
    absorbed_gbp_cents: 0,
    base_gbp_cents: 4949,
    display_currency: "GBP",
    display_total_cents: 4949,
    ...over,
  };
}

const charge = (pi: string, amount: number, fee: number): StripeTxn => ({
  type: "charge",
  amount_pence: amount,
  fee_pence: fee,
  currency: "gbp",
  payment_intent_id: pi,
});

describe("saleEconomics", () => {
  it("splits a UK sale and works out gross profit", () => {
    const e = saleEconomics(sale(), { feePence: 95, refundedPence: 0 }, { landedCostPence: 2000, backInStock: false });
    expect(e.grossPence).toBe(4949);
    expect(e.buyerFeePence).toBe(250);
    expect(e.netRevenuePence).toBe(4124);
    expect(e.postageCostPence).toBe(221);
    // 4124 - 95 Stripe - 221 postage - 2000 cost
    expect(e.grossProfitPence).toBe(1808);
    expect(e.gaps).toEqual([]);
  });

  it("uses the sterling snapshot, not the buyer's currency", () => {
    const e = saleEconomics(
      sale({
        currency: "EUR",
        amount_cents: 1499,
        item_price_cents: 100,
        shipping_cents: 1050,
        base_gbp_cents: 1200,
        snapshot_vat_gbp_cents: 208,
        tax_mode: "eu_ioss",
        duty_mode: "DDP",
        ioss_eligible: true,
        country_code: "BE",
      }),
      undefined,
      { landedCostPence: 50, backInStock: false },
    );
    expect(e.grossPence).toBe(1200);
    expect(e.buyerFeePence).toBe(50);
    expect(e.netRevenuePence).toBe(992);
    expect(e.iossEligible).toBe(true);
    expect(e.gaps).toContain("stripe");
  });

  it("leaves export VAT out of the gross when it wasn't included", () => {
    const e = saleEconomics(
      sale({ vat_included: false, snapshot_vat_gbp_cents: 0, duty_mode: "DDP", duty_gbp_cents: 45, base_gbp_cents: 1350, item_price_cents: 100, shipping_cents: 1200 }),
      undefined,
      undefined,
    );
    expect(e.netRevenuePence).toBe(1350);
    expect(e.dutyCollectedPence).toBe(45);
  });

  it("reverses a refunded sale, keeping Stripe's fee as a cost", () => {
    const e = saleEconomics(
      sale({ status: "refunded", shipped_at: "2026-11-03T10:00:00Z" }),
      { feePence: 95, refundedPence: 4949 },
      { landedCostPence: 2000, backInStock: true },
    );
    expect(e.refundSource).toBe("stripe");
    expect(e.costOfSalePence).toBe(0);
    // Revenue cancelled, item back in stock; Stripe fee and postage are lost.
    expect(e.grossProfitPence).toBe(-95 - 221);
  });

  it("falls back to the order status for refunds before Stripe is synced", () => {
    const e = saleEconomics(sale({ status: "refunded" }), undefined, { landedCostPence: 2000, backInStock: true });
    expect(e.refundedPence).toBe(4949);
    expect(e.refundSource).toBe("status");
  });

  it("charges no postage or cost on a refund before shipping, even if the listing was removed", () => {
    const e = saleEconomics(sale({ status: "refunded" }), undefined, { landedCostPence: 2000, backInStock: false });
    expect(e.postageCostPence).toBe(0);
    expect(e.costOfSalePence).toBe(0);
    expect(e.grossProfitPence).toBe(0);
  });

  it("charges postage and cost when a refunded order shipped and didn't come back", () => {
    const e = saleEconomics(
      sale({ status: "refunded", shipped_at: "2026-11-03T10:00:00Z" }),
      undefined,
      { landedCostPence: 2000, backInStock: false },
    );
    expect(e.postageCostPence).toBe(221);
    expect(e.grossProfitPence).toBe(-221 - 2000);
  });

  it("charges postage but not cost when a shipped order was returned", () => {
    const e = saleEconomics(
      sale({ status: "refunded", shipped_at: "2026-11-03T10:00:00Z", return_received_at: "2026-11-09T10:00:00Z" }),
      undefined,
      { landedCostPence: 2000, backInStock: false },
    );
    expect(e.costOfSalePence).toBe(0);
    expect(e.grossProfitPence).toBe(-221);
  });

  it("keeps the postage quote for a paid order not yet posted", () => {
    expect(saleEconomics(sale({ status: "paid" }), undefined, { landedCostPence: 2000, backInStock: false }).postageCostPence).toBe(221);
  });

  it("takes the scheme VAT off instead of checkout VAT when given", () => {
    const e = saleEconomics(sale(), { feePence: 95, refundedPence: 0 }, { landedCostPence: 2000, backInStock: false }, 492);
    expect(e.vatPence).toBe(492);
    expect(e.vatBasis).toBe("scheme");
    expect(e.netRevenuePence).toBe(4949 - 492);
    expect(e.checkoutVatPence).toBe(825);
  });

  it("flags a missing landed cost instead of guessing", () => {
    const e = saleEconomics(sale(), { feePence: 95, refundedPence: 0 }, { landedCostPence: null, backInStock: false });
    expect(e.grossProfitPence).toBeNull();
    expect(e.gaps).toEqual(["landed_cost"]);
  });
});

describe("allocateStripe", () => {
  it("gives a single order its payment intent's fee and refunds", () => {
    const m = allocateStripe(
      [sale()],
      [charge("pi_1", 4949, 95), { ...charge("pi_1", -2000, 0), type: "refund" }, charge("pi_other", 100, 5)],
    );
    expect(m.get("o1")).toEqual({ feePence: 95, refundedPence: 2000 });
  });

  it("splits a shared checkout's fee by gross, adding up exactly", () => {
    const a = sale({ order_id: "a", base_gbp_cents: 3000 });
    const b = sale({ order_id: "b", base_gbp_cents: 1000 });
    const m = allocateStripe([a, b], [charge("pi_1", 4000, 101)]);
    expect(m.get("a")!.feePence + m.get("b")!.feePence).toBe(101);
    expect(m.get("a")!.feePence).toBe(76);
  });

  it("ignores non-GBP balance transactions", () => {
    const m = allocateStripe([sale()], [{ ...charge("pi_1", 100, 9), currency: "eur" }]);
    expect(m.get("o1")).toBeUndefined();
  });
});

describe("isTestOrder", () => {
  it("picks out orders for the £1 test listing", () => {
    expect(isTestOrder({ listing_id: "8ad773ed-ff15-4bf9-8ac0-8004d21914d5" })).toBe(true);
    expect(isTestOrder({ listing_id: "l1" })).toBe(false);
  });
});
