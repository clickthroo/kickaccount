import { describe, expect, it } from "vitest";
import { type MarketplaceSaleRow, marketplaceEconomics, marketplaceTotals, pddpEstimatePence } from "./marketplace";

function row(over: Partial<MarketplaceSaleRow> = {}): MarketplaceSaleRow {
  return {
    order_id: "m1",
    status: "completed",
    ordered_at: "2026-11-20T10:00:00.000Z",
    shipped_at: "2026-11-21T10:00:00.000Z",
    fulfillment_mode: "hub_import",
    currency: "GBP",
    payment_intent_id: "pi_1",
    amount_cents: 6198,
    seller_net_gbp_cents: 5634,
    shipping_cents: 299,
    bpf_gbp_cents: 0,
    provider_shipping_cents: 221,
    shipment_cost_cents: null,
    return_received_at: null,
    country_code: "GB",
    tax_mode: "uk_vat",
    duty_mode: "DAP",
    snapshot_vat_gbp_cents: 1033,
    duty_gbp_cents: 0,
    base_gbp_cents: 6198,
    fx_rate: "1.000000",
    label_cost_cents: 221,
    label_service: "royal_mail_tracked_48",
    ...over,
  };
}

describe("marketplaceEconomics", () => {
  it("keeps the difference between what the buyer paid and the seller's payout", () => {
    const e = marketplaceEconomics(row(), { feePence: 110, refundedPence: 0 });
    expect(e.takePence).toBe(564);
    expect(e.vatPence).toBe(94);
    expect(e.netTakePence).toBe(470);
    expect(e.profitPence).toBe(470 - 110 - 221);
    expect(e.gaps).toEqual([]);
  });

  it("earns nothing on a refunded order but still pays for a bought label", () => {
    const e = marketplaceEconomics(row({ status: "refunded" }), { feePence: 110, refundedPence: 6198 });
    expect(e.refunded).toBe(true);
    expect(e.takePence).toBe(0);
    expect(e.profitPence).toBe(-110 - 221);
  });

  it("treats a full Stripe refund as refunded whatever the status", () => {
    const e = marketplaceEconomics(row(), { feePence: 0, refundedPence: 6198 });
    expect(e.refunded).toBe(true);
  });

  it("flags a partial refund", () => {
    const e = marketplaceEconomics(row(), { feePence: 0, refundedPence: 1000 });
    expect(e.refunded).toBe(false);
    expect(e.gaps).toContain("partial_refund");
  });

  it("takes EU VAT out as paid over, charges no UK VAT and estimates PDDP duty", () => {
    const e = marketplaceEconomics(
      row({
        currency: "EUR",
        amount_cents: 13069,
        base_gbp_cents: 8838,
        seller_net_gbp_cents: 6000,
        snapshot_vat_gbp_cents: 1679,
        country_code: "DE",
        tax_mode: "eu_ioss",
        duty_mode: "DDP",
        fx_rate: "1.197700",
        label_cost_cents: 667,
        label_service: "royal_mail_intl_tracked_pddp",
      }),
      { feePence: 200, refundedPence: 0 },
    );
    expect(e.passThroughVatPence).toBe(1679);
    expect(e.takePence).toBe(8838 - 6000 - 1679);
    expect(e.vatPence).toBe(0);
    expect(e.pddpPence).toBe(Math.round(300 / 1.1977) + 50);
    expect(e.profitPence).toBe(1159 - 200 - 667 - e.pddpPence);
  });

  it("flags missing postage only on hub orders where the buyer paid shipping", () => {
    expect(marketplaceEconomics(row({ label_cost_cents: null }), undefined).gaps).toEqual(["stripe", "postage_cost"]);
    expect(
      marketplaceEconomics(row({ label_cost_cents: null, shipping_cents: 0 }), undefined).gaps,
    ).toEqual(["stripe"]);
  });

  it("totals", () => {
    const t = marketplaceTotals([
      marketplaceEconomics(row(), { feePence: 110, refundedPence: 0 }),
      marketplaceEconomics(row({ order_id: "m2", status: "refunded" }), undefined),
    ]);
    expect(t.orders).toBe(2);
    expect(t.refunded).toBe(1);
    expect(t.takePence).toBe(564);
    expect(t.postagePence).toBe(442);
    expect(t.stripeMissing).toBe(1);
  });
});

describe("pddpEstimatePence", () => {
  const pddp = { country_code: "FR", label_service: "royal_mail_intl_tracked_pddp", currency: "EUR", fx_rate: 1.2 };
  it("charges €3 a item plus 50p handling on EU PDDP parcels", () => {
    expect(pddpEstimatePence(pddp)).toBe(250 + 50);
    expect(pddpEstimatePence({ ...pddp, quantity: 2 })).toBe(500 + 50);
  });
  it("nets off duty already collected from the buyer", () => {
    expect(pddpEstimatePence({ ...pddp, duty_gbp_cents: 100 })).toBe(150 + 50);
    expect(pddpEstimatePence({ ...pddp, duty_gbp_cents: 400 })).toBe(50);
  });
  it("uses a fallback euro rate for orders priced in pounds", () => {
    expect(pddpEstimatePence({ ...pddp, currency: "GBP", fx_rate: 1 })).toBe(Math.round(300 / 1.15) + 50);
  });
  it("ignores non-PDDP labels and non-EU destinations", () => {
    expect(pddpEstimatePence({ ...pddp, label_service: "royal_mail_intl_tracked" })).toBe(0);
    expect(pddpEstimatePence({ ...pddp, country_code: "US" })).toBe(0);
  });
});
