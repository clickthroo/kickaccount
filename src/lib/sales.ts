// Per-sale economics for Kickio Direct, the base of the sales, VAT, duty and
// IOSS reports.
//
// Pure functions only. Inputs are rows from Kickio's `kickaccount.house_sales`
// view, the Stripe balance transactions KickAccount syncs, and the landed cost
// of the sold listing from stock-valuation.ts. Money is pence (GBP).
//
// Sterling figures come from Kickio's checkout snapshot (base_gbp_cents and
// friends): `amount_cents` is in the buyer's currency, so it's only used when
// the order was in GBP and has no snapshot.

import { pddpEstimatePence } from "./marketplace";

// KickAccount's books start on this date (UK time): reports, the financial
// year and VAT quarters run from here.
export const BOOKS_START = "2026-01-01";

// Kickio opened for business on this date (UK time). Earlier orders were
// tests: they're left out of every report.
export const TRADING_START = "2026-11-10";

// Listings used only for test orders; their orders are left out whatever the
// date. 8ad773ed: the £1 "1960-61 2 de Mayo Away Shirt".
export const TEST_LISTING_IDS = new Set(["8ad773ed-ff15-4bf9-8ac0-8004d21914d5"]);

export function isTestOrder(s: Pick<HouseSaleRow, "listing_id">): boolean {
  return TEST_LISTING_IDS.has(s.listing_id);
}

export type HouseSaleRow = {
  order_id: string;
  listing_id: string;
  checkout_group_id: string | null;
  status: string;
  ordered_at: Date | string;
  shipped_at: Date | string | null;
  completed_at: Date | string | null;
  quantity: number | null;
  currency: string;
  payment_intent_id: string | null;
  amount_cents: number;
  item_price_cents: number | null;
  shipping_cents: number | null;
  discount_gbp_cents: number | null;
  code_discount_gbp_cents: number | null;
  credit_gbp_cents: number | null;
  fee_cents: number | null;
  application_fee_cents: number | null;
  commission_gbp_cents: number | null;
  authentication_fee_gbp_cents: number | null;
  provider_shipping_cents: number | null;
  shipment_cost_cents: number | null;
  return_received_at: Date | string | null;
  country_code: string | null;
  tax_mode: string | null;
  duty_mode: string | null;
  ioss_eligible: boolean | null;
  vat_included: boolean | null;
  vat_rate_pct: string | number | null;
  snapshot_vat_gbp_cents: number | null;
  duty_gbp_cents: number | null;
  customs_goods_gbp_cents: number | null;
  absorbed_gbp_cents: number | null;
  base_gbp_cents: number | null;
  display_currency: string | null;
  display_total_cents: number | null;
  /** Buyer-currency units per £1 at checkout. */
  fx_rate?: string | number | null;
  /** The cost of the latest label bought for the order, and its service. */
  label_cost_cents?: number | null;
  label_service?: string | null;
};

export type StripeTxn = {
  type: string;
  amount_pence: number | string;
  fee_pence: number | string;
  currency: string;
  payment_intent_id: string | null;
};

// Whether the sold listing is back in stock (refunded and returned), so its
// cost isn't a cost of sale.
export type SoldItemCost = { landedCostPence: number | null; backInStock: boolean };

export type SaleEconomics = {
  orderId: string;
  listingId: string;
  orderedAt: string;
  shippedAt: string | null;
  status: string;
  country: string | null;
  taxMode: string | null;
  dutyMode: string | null;
  iossEligible: boolean;
  /** What the buyer paid for the goods, shipping and buyer fee, in GBP, VAT-inclusive where VAT was charged. */
  grossPence: number;
  itemPence: number;
  shippingPence: number;
  buyerFeePence: number;
  discountPence: number;
  /** VAT as Kickio calculated it at checkout: 1/6 of every UK order. */
  checkoutVatPence: number;
  /** VAT taken off the gross for net revenue: the scheme VAT when known (UK), else checkout VAT. */
  vatPence: number;
  vatBasis: "scheme" | "checkout";
  /** Duty collected from the buyer (DDP), and duty Kickio absorbed. */
  dutyCollectedPence: number;
  /** The goods value declared to customs, GBP. */
  customsGoodsPence: number;
  dutyAbsorbedPence: number;
  netRevenuePence: number;
  refundedPence: number;
  refundSource: "stripe" | "status" | null;
  stripeFeePence: number | null;
  platformFeesPence: number;
  postageCostPence: number | null;
  /** Estimated duty and handling Royal Mail bills on a PDDP parcel to the EU. Not in grossProfitPence yet. */
  pddpPence: number;
  landedCostPence: number | null;
  costOfSalePence: number | null;
  grossProfitPence: number | null;
  /** What's missing for a complete figure. */
  gaps: ("stripe" | "landed_cost" | "postage_cost" | "snapshot")[];
};

const REFUNDED = new Set(["refunded"]);
const PARTIAL = new Set(["partially_refunded"]);

function n(v: number | string | null | undefined): number {
  if (v === null || v === undefined || v === "") return 0;
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

function isoDate(v: Date | string): string {
  return (v instanceof Date ? v : new Date(v)).toISOString();
}

// Stripe transactions for each payment intent, split between the orders that
// share it (a multi-item checkout) in proportion to each order's gross.
type StripeOrder = Pick<HouseSaleRow, "order_id" | "payment_intent_id" | "base_gbp_cents" | "currency" | "amount_cents">;

export function allocateStripe(
  sales: StripeOrder[],
  txns: StripeTxn[],
): Map<string, { feePence: number; refundedPence: number }> {
  const byPi = new Map<string, StripeTxn[]>();
  for (const t of txns) {
    if (!t.payment_intent_id || t.currency.toUpperCase() !== "GBP") continue;
    const list = byPi.get(t.payment_intent_id) ?? [];
    list.push(t);
    byPi.set(t.payment_intent_id, list);
  }
  const ordersByPi = new Map<string, StripeOrder[]>();
  for (const s of sales) {
    if (!s.payment_intent_id) continue;
    const list = ordersByPi.get(s.payment_intent_id) ?? [];
    list.push(s);
    ordersByPi.set(s.payment_intent_id, list);
  }

  const out = new Map<string, { feePence: number; refundedPence: number }>();
  for (const [pi, orders] of ordersByPi) {
    const list = byPi.get(pi);
    if (!list) continue;
    let fee = 0;
    let refunded = 0;
    for (const t of list) {
      fee += n(t.fee_pence);
      if (t.type === "refund" || t.type === "payment_refund") refunded += -n(t.amount_pence);
    }
    const weights = orders.map((o) => Math.max(0, grossOf(o)));
    const total = weights.reduce((a, b) => a + b, 0);
    // Largest-remainder split so the parts add up to the whole.
    const split = (amount: number) => {
      if (orders.length === 1 || total === 0) return orders.map((_, i) => (i === 0 ? amount : 0));
      const raw = weights.map((w) => (amount * w) / total);
      const floors = raw.map(Math.floor);
      let left = amount - floors.reduce((a, b) => a + b, 0);
      const order = raw.map((r, i) => [r - floors[i], i] as const).sort((a, b) => b[0] - a[0]);
      for (const [, i] of order) {
        if (left <= 0) break;
        floors[i] += 1;
        left -= 1;
      }
      return floors;
    };
    const fees = split(fee);
    const refunds = split(refunded);
    orders.forEach((o, i) => out.set(o.order_id, { feePence: fees[i], refundedPence: refunds[i] }));
  }
  return out;
}

function grossOf(s: StripeOrder): number {
  if (s.base_gbp_cents !== null) return s.base_gbp_cents;
  return s.currency.toUpperCase() === "GBP" ? s.amount_cents : 0;
}

export function saleEconomics(
  s: HouseSaleRow,
  stripe: { feePence: number; refundedPence: number } | undefined,
  item: SoldItemCost | undefined,
  /** VAT actually due on the whole sale under its VAT scheme (vat.ts), for UK sales. */
  schemeVatPence?: number,
): SaleEconomics {
  const gaps: SaleEconomics["gaps"] = [];
  if (s.base_gbp_cents === null) gaps.push("snapshot");

  const grossPence = grossOf(s);
  const itemPence = n(s.item_price_cents);
  const shippingPence = n(s.shipping_cents);
  const discountPence = n(s.discount_gbp_cents) + n(s.code_discount_gbp_cents) + n(s.credit_gbp_cents);
  // Kickio doesn't record the buyer protection fee on house orders, so it's
  // what's left of the gross once the item and shipping are taken out.
  const buyerFeePence = grossPence + discountPence - itemPence - shippingPence;

  // When VAT wasn't included in the price (exports), it isn't in the gross.
  const checkoutVatPence = n(s.snapshot_vat_gbp_cents);
  const vatInGross =
    schemeVatPence !== undefined ? schemeVatPence : s.vat_included === false ? 0 : checkoutVatPence;
  const dutyCollectedPence = s.duty_mode === "DDP" ? n(s.duty_gbp_cents) : 0;
  const dutyAbsorbedPence = n(s.absorbed_gbp_cents);
  const netRevenuePence = grossPence - vatInGross;

  let refundedPence = 0;
  let refundSource: SaleEconomics["refundSource"] = null;
  if (stripe && stripe.refundedPence > 0) {
    refundedPence = Math.min(stripe.refundedPence, grossPence + dutyCollectedPence);
    refundSource = "stripe";
  } else if (REFUNDED.has(s.status)) {
    refundedPence = grossPence;
    refundSource = "status";
  } else if (PARTIAL.has(s.status)) {
    gaps.push("stripe"); // the amount is only known from Stripe
  }
  if (!stripe) gaps.push("stripe");

  // Revenue lost to the refund, net of the VAT that's refunded with it.
  const refundShare = grossPence > 0 ? Math.min(1, refundedPence / grossPence) : 0;
  const refundedNetPence = Math.round(netRevenuePence * refundShare);

  const platformFeesPence =
    n(s.fee_cents) + n(s.application_fee_cents) + n(s.commission_gbp_cents) + n(s.authentication_fee_gbp_cents);

  // A refund before the order shipped: nothing was posted and the shirt
  // never left, so there's no postage or cost of sale.
  const shipped = s.shipped_at !== null || s.shipment_cost_cents !== null || (s.label_cost_cents ?? null) !== null;
  const cancelledBeforeShipping = !shipped && grossPence > 0 && refundedPence >= grossPence;

  // The label's actual cost when bought, else the carrier quote at checkout
  // (still expected while the order waits to be posted).
  const postageCostPence = cancelledBeforeShipping
    ? 0
    : (s.label_cost_cents ?? s.shipment_cost_cents ?? s.provider_shipping_cents ?? null);
  if (postageCostPence === null) gaps.push("postage_cost");

  const landedCostPence = item?.landedCostPence ?? null;
  // Back with us: never shipped, returned, or back in stock.
  const returned = cancelledBeforeShipping || s.return_received_at !== null || item?.backInStock === true;
  const costOfSalePence = returned ? 0 : landedCostPence;
  if (!returned && landedCostPence === null) gaps.push("landed_cost");

  const grossProfitPence =
    costOfSalePence === null
      ? null
      : netRevenuePence -
        refundedNetPence -
        (stripe?.feePence ?? 0) -
        platformFeesPence -
        (postageCostPence ?? 0) -
        dutyAbsorbedPence -
        costOfSalePence;

  return {
    orderId: s.order_id,
    listingId: s.listing_id,
    orderedAt: isoDate(s.ordered_at),
    shippedAt: s.shipped_at ? isoDate(s.shipped_at) : null,
    status: s.status,
    country: s.country_code,
    taxMode: s.tax_mode,
    dutyMode: s.duty_mode,
    iossEligible: s.ioss_eligible === true,
    grossPence,
    itemPence,
    shippingPence,
    buyerFeePence,
    discountPence,
    checkoutVatPence,
    vatPence: vatInGross,
    vatBasis: schemeVatPence !== undefined ? "scheme" : "checkout",
    dutyCollectedPence,
    customsGoodsPence: n(s.customs_goods_gbp_cents),
    dutyAbsorbedPence,
    netRevenuePence,
    refundedPence,
    refundSource,
    stripeFeePence: stripe ? stripe.feePence : null,
    platformFeesPence,
    postageCostPence,
    pddpPence: cancelledBeforeShipping || !shipped ? 0 : pddpEstimatePence(s),
    landedCostPence,
    costOfSalePence,
    grossProfitPence,
    gaps: [...new Set(gaps)],
  };
}
