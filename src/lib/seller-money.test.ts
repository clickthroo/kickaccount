import { describe, expect, it } from "vitest";
import { owedAt, owedTotal, type Seller, type SellerOrder, sellerMoney, type TransferTxn, transfersByAccount } from "./seller-money";

function order(over: Partial<SellerOrder> = {}): SellerOrder {
  return {
    order_id: "o-" + Math.random().toString(36).slice(2, 10),
    seller_id: "s1",
    status: "paid",
    ordered_at: "2026-11-20T10:00:00Z",
    released_at: null,
    seller_net_gbp_cents: 3000,
    ...over,
  };
}

const sellers: Seller[] = [
  { seller_id: "s1", username: "dealer_one", seller_type: "pro_seller", stripe_account_id: "acct_1", payouts_frozen: false },
  { seller_id: "s2", username: "managed", seller_type: "pro_managed", stripe_account_id: null, payouts_frozen: false },
];

function transfer(over: Partial<TransferTxn>): TransferTxn {
  return {
    id: "txn_" + Math.random().toString(36).slice(2, 10),
    type: "transfer",
    amount_pence: -3000,
    currency: "GBP",
    created_at: new Date("2026-11-25T10:00:00Z"),
    source_id: "tr_1",
    connected_account: "acct_1",
    transfer_id: null,
    ...over,
  };
}

describe("owedAt", () => {
  const at = new Date("2026-12-01T00:00:00Z");
  it("owes paid, unreleased, unrefunded orders placed before the date", () => {
    expect(owedAt(order(), at)).toBe(true);
    expect(owedAt(order({ status: "refunded" }), at)).toBe(false);
    expect(owedAt(order({ ordered_at: "2026-12-02T00:00:00Z" }), at)).toBe(false);
  });
  it("owes an order released after the date, not one released before", () => {
    expect(owedAt(order({ released_at: "2026-12-05T00:00:00Z" }), at)).toBe(true);
    expect(owedAt(order({ released_at: "2026-11-28T00:00:00Z" }), at)).toBe(false);
  });
  it("totals", () => {
    expect(owedTotal([order(), order({ seller_net_gbp_cents: 500 }), order({ status: "refunded" })], at)).toBe(3500);
  });
});

describe("transfersByAccount", () => {
  it("nets reversals against their transfer's account", () => {
    const m = transfersByAccount([
      transfer({ source_id: "tr_1", amount_pence: -3000 }),
      transfer({ type: "transfer_refund", source_id: "trr_1", connected_account: null, transfer_id: "tr_1", amount_pence: 1000 }),
      transfer({ source_id: "tr_2", connected_account: null, amount_pence: -200 }),
    ]);
    expect(m.get("acct_1")).toBe(2000);
    expect(m.get("unknown")).toBe(200);
  });
  it("limits to a period", () => {
    const m = transfersByAccount([transfer({})], new Date("2026-12-01T00:00:00Z"), new Date("2027-01-01T00:00:00Z"));
    expect(m.size).toBe(0);
  });
});

describe("sellerMoney", () => {
  const from = new Date("2026-11-01T00:00:00Z");
  const to = new Date("2026-12-01T00:00:00Z");
  const asAt = new Date("2026-12-08T00:00:00Z");

  it("splits owed and released by seller, with Stripe transfers alongside", () => {
    const sm = sellerMoney({
      orders: [
        order(),
        order({ ordered_at: "2026-11-12T00:00:00Z" }),
        order({ released_at: "2026-11-25T00:00:00Z" }),
        order({ seller_id: "s2", seller_net_gbp_cents: 9000 }),
      ],
      sellers,
      transfers: [transfer({})],
      from,
      to,
      asAt,
    });
    expect(sm.owedPence).toBe(3000 + 3000 + 9000);
    expect(sm.owedOrders).toBe(3);
    expect(sm.sellers.map((l) => [l.username, l.owedPence])).toEqual([
      ["managed", 9000],
      ["dealer_one", 6000],
    ]);
    const d = sm.sellers.find((l) => l.username === "dealer_one")!;
    expect(d.oldestOwedAt).toBe("2026-11-12T00:00:00.000Z");
    expect(d.releasedInPeriodPence).toBe(3000);
    expect(d.transferredInPeriodPence).toBe(3000);
    expect(sm.issues).toEqual([{ kind: "no_stripe_account", sellerId: "s2", username: "managed", owedPence: 9000 }]);
  });

  it("flags pre-launch orders, refunds after release, transfer differences and unknown accounts", () => {
    const sm = sellerMoney({
      orders: [
        order({ ordered_at: "2026-10-01T00:00:00Z", order_id: "pre-launch" }),
        order({ status: "refunded", released_at: "2026-11-21T00:00:00Z", order_id: "refunded-late" }),
        order({ released_at: "2026-11-22T00:00:00Z" }),
      ],
      sellers,
      transfers: [transfer({ amount_pence: -6000 }), transfer({ source_id: "tr_9", connected_account: "acct_x", amount_pence: -100 })],
      from,
      to,
      asAt,
    });
    const kinds = sm.issues.map((i) => i.kind).sort();
    expect(kinds).toEqual(["pre_launch_unrefunded", "refunded_after_release", "transfers_differ", "unmatched_transfers"]);
  });

  it("allows small differences from early-payout fees", () => {
    const sm = sellerMoney({
      orders: [order({ released_at: "2026-11-22T00:00:00Z" })],
      sellers,
      transfers: [transfer({ amount_pence: -2950 })],
      from,
      to,
      asAt,
    });
    expect(sm.issues).toEqual([]);
  });
});
