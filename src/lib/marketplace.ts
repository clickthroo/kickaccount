// Kickio's earnings on marketplace orders: orders for shirts other sellers
// list on Kickio, where the buyer pays Kickio, Kickio pays the seller their
// net, and Kickio keeps the rest (commission, buyer fees, shipping margin).
//
// Pure functions only. Inputs are rows from Kickio's
// `kickaccount.marketplace_sales` view and the Stripe balance transactions
// KickAccount syncs. Money is pence (GBP).

export type MarketplaceSaleRow = {
  order_id: string;
  status: string;
  ordered_at: Date | string;
  shipped_at: Date | string | null;
  fulfillment_mode: string | null;
  currency: string;
  payment_intent_id: string | null;
  amount_cents: number;
  seller_net_gbp_cents: number | null;
  shipping_cents: number | null;
  bpf_gbp_cents: number | null;
  provider_shipping_cents: number | null;
  shipment_cost_cents: number | null;
  return_received_at: Date | string | null;
  country_code: string | null;
  tax_mode: string | null;
  duty_mode: string | null;
  snapshot_vat_gbp_cents: number | null;
  duty_gbp_cents: number | null;
  base_gbp_cents: number | null;
  fx_rate: string | number | null;
  label_cost_cents: number | null;
  label_service: string | null;
  seller_id?: string | null;
  released_at?: Date | string | null;
};

export type MarketplaceEconomics = {
  orderId: string;
  orderedAt: string;
  status: string;
  country: string | null;
  /** What the buyer paid, GBP. */
  grossPence: number;
  /** Paid on to the seller. */
  sellerNetPence: number;
  /** Destination VAT collected at checkout and paid over to the carrier (EU PDDP). */
  passThroughVatPence: number;
  /** Kickio's share of the order, VAT-inclusive. 0 once refunded in full. */
  takePence: number;
  /** UK VAT on Kickio's share (an estimate: 1/6 on UK orders). */
  vatPence: number;
  netTakePence: number;
  refunded: boolean;
  stripeFeePence: number | null;
  postageCostPence: number;
  /** Estimated duty and handling Royal Mail will bill on a PDDP parcel. */
  pddpPence: number;
  profitPence: number;
  gaps: ("stripe" | "postage_cost" | "seller_net" | "partial_refund")[];
};

// EU customs duty on low-value parcels (≤€150) from 1 July 2026: €3 per item.
export const EU_LOW_VALUE_DUTY_EUR_CENTS = 300;
// Royal Mail's handling charge per PDDP parcel.
export const PDDP_HANDLING_PENCE = 50;
// Used when an EU order was priced in pounds, so its own rate isn't euros.
export const FALLBACK_EUR_PER_GBP = 1.15;

const EU = new Set([
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU",
  "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
]);

function n(v: number | string | null | undefined): number {
  if (v === null || v === undefined || v === "") return 0;
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

function isoDate(v: Date | string): string {
  return (v instanceof Date ? v : new Date(v)).toISOString();
}

export function isPddp(labelService: string | null | undefined): boolean {
  return (labelService ?? "").toLowerCase().includes("pddp");
}

// What Royal Mail is expected to bill on top of the label for a PDDP parcel to
// the EU: €3 duty per item and the 50p handling charge, less any duty the
// buyer paid at checkout. VAT is billed too but was collected from the buyer,
// so it passes straight through. An estimate until the invoices are matched.
export function pddpEstimatePence(o: {
  country_code: string | null;
  label_service?: string | null;
  currency: string;
  fx_rate?: string | number | null;
  duty_gbp_cents?: number | null;
  quantity?: number | null;
}): number {
  if (!isPddp(o.label_service) || !EU.has((o.country_code ?? "").toUpperCase())) return 0;
  const rate = o.currency.toUpperCase() === "EUR" && n(o.fx_rate) > 0 ? n(o.fx_rate) : FALLBACK_EUR_PER_GBP;
  const items = Math.max(1, n(o.quantity) || 1);
  const dutyPence = Math.round((EU_LOW_VALUE_DUTY_EUR_CENTS * items) / rate);
  return Math.max(0, dutyPence - n(o.duty_gbp_cents)) + PDDP_HANDLING_PENCE;
}

const REFUNDED = new Set(["refunded"]);
const PARTIAL = new Set(["partially_refunded"]);

export function marketplaceEconomics(
  s: MarketplaceSaleRow,
  stripe: { feePence: number; refundedPence: number } | undefined,
): MarketplaceEconomics {
  const gaps: MarketplaceEconomics["gaps"] = [];
  const grossPence = s.base_gbp_cents ?? (s.currency.toUpperCase() === "GBP" ? s.amount_cents : 0);
  if (s.seller_net_gbp_cents === null) gaps.push("seller_net");
  const sellerNetPence = n(s.seller_net_gbp_cents);
  const uk = (s.country_code ?? "GB").toUpperCase() === "GB";
  // Outside the UK, VAT charged at checkout is the destination's (IOSS/PDDP)
  // and is paid over; it isn't Kickio's income.
  const passThroughVatPence = uk ? 0 : n(s.snapshot_vat_gbp_cents);

  const refundedPence = stripe?.refundedPence ?? 0;
  const refunded = REFUNDED.has(s.status) || (grossPence > 0 && refundedPence >= grossPence);
  if (!refunded && (PARTIAL.has(s.status) || refundedPence > 0)) gaps.push("partial_refund");
  if (!stripe) gaps.push("stripe");

  const takePence = refunded ? 0 : Math.max(0, grossPence - sellerNetPence - passThroughVatPence);
  // Assumption for the accountant: Kickio's commission and fees on UK orders
  // are standard-rated; on orders abroad they're outside UK VAT.
  const vatPence = uk ? Math.round(takePence / 6) : 0;

  // Postage is Kickio's cost when it bought the label, refunded or not; the
  // seller posts the rest. A label bought outside Kickio shows as a gap only
  // when the buyer paid for shipping and nothing records what it cost.
  const labelPence = s.label_cost_cents ?? s.shipment_cost_cents;
  const shipped = s.shipped_at !== null || labelPence !== null;
  if (labelPence === null && !refunded && n(s.shipping_cents) > 0 && s.fulfillment_mode?.startsWith("hub")) {
    gaps.push("postage_cost");
  }
  const postageCostPence = labelPence ?? 0;
  const pddpPence = shipped && !refunded ? pddpEstimatePence(s) : 0;

  const stripeFeePence = stripe ? stripe.feePence : null;
  const netTakePence = takePence - vatPence;
  const profitPence = netTakePence - (stripeFeePence ?? 0) - postageCostPence - pddpPence;

  return {
    orderId: s.order_id,
    orderedAt: isoDate(s.ordered_at),
    status: s.status,
    country: s.country_code,
    grossPence,
    sellerNetPence,
    passThroughVatPence,
    takePence,
    vatPence,
    netTakePence,
    refunded,
    stripeFeePence,
    postageCostPence,
    pddpPence,
    profitPence,
    gaps,
  };
}

export type MarketplaceTotals = {
  orders: number;
  refunded: number;
  grossPence: number;
  sellerNetPence: number;
  takePence: number;
  vatPence: number;
  netTakePence: number;
  stripeFeesPence: number;
  postagePence: number;
  pddpPence: number;
  profitPence: number;
  stripeMissing: number;
  postageMissing: number;
};

export function marketplaceTotals(rows: MarketplaceEconomics[]): MarketplaceTotals {
  const t: MarketplaceTotals = {
    orders: rows.length,
    refunded: 0,
    grossPence: 0,
    sellerNetPence: 0,
    takePence: 0,
    vatPence: 0,
    netTakePence: 0,
    stripeFeesPence: 0,
    postagePence: 0,
    pddpPence: 0,
    profitPence: 0,
    stripeMissing: 0,
    postageMissing: 0,
  };
  for (const r of rows) {
    if (r.refunded) t.refunded += 1;
    t.grossPence += r.grossPence;
    t.sellerNetPence += r.sellerNetPence;
    t.takePence += r.takePence;
    t.vatPence += r.vatPence;
    t.netTakePence += r.netTakePence;
    t.stripeFeesPence += r.stripeFeePence ?? 0;
    t.postagePence += r.postageCostPence;
    t.pddpPence += r.pddpPence;
    t.profitPence += r.profitPence;
    if (r.stripeFeePence === null) t.stripeMissing += 1;
    if (r.gaps.includes("postage_cost")) t.postageMissing += 1;
  }
  return t;
}
