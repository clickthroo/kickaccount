// VAT working figures for Kickio Direct: margin scheme, Global Accounting
// Scheme (GAS) and standard-rated sales, per VAT quarter.
//
// Rules, as set by the accountant (December 2026):
// - Second-hand shirts bought for up to £500 each: GAS, whatever they sell for.
//   Bulk buys qualify when each shirt's own value is under £500 and recorded.
// - Shirts bought for more than £500: item-by-item margin scheme.
// - Bought from a VAT-registered seller who charged VAT (new or used), and
//   imported stock: standard VAT accounting (VAT on the receipt and import
//   VAT reclaimed; no margin scheme).
// - Bought without VAT being charged — private sellers, marketplace sellers
//   and businesses that aren't VAT-registered, dealers selling under the
//   margin scheme: GAS / margin scheme, new with tags included.
// - Sales to the EU and the rest of the world: zero-rated with proof of
//   export. EU consignments up to €150 go through IOSS (IOSS report).
//
// Assumptions still to confirm with the accountant are marked ASSUMPTION.
//
// Pure functions only. Money is pence; VAT at 20% is 1/6 of a VAT-inclusive
// amount.
import type { SaleEconomics } from "./sales";
import type { ValuedItem, VatTreatment } from "./stock-valuation";
import { supplierVatFor } from "./stock-valuation";

// Months in which the VAT quarters end. ASSUMPTION: calendar quarters
// (March, June, September, December) until the VAT registration stagger is
// confirmed.
export const VAT_QUARTER_END_MONTHS = [3, 6, 9, 12] as const;

export type PurchaseFlag =
  | "no_cost" // no purchase price: treatment can't be decided
  | "no_source" // where it was bought isn't recorded
  | "no_purchase_date" // can't be placed in a GAS period
  | "margin_check"; // bought for over £500: margin scheme to be confirmed per item

export function purchaseFlags(i: Pick<ValuedItem, "purchasePence" | "purchaseSource" | "purchaseDate" | "vatTreatment">): PurchaseFlag[] {
  const flags: PurchaseFlag[] = [];
  if (i.purchasePence === null) flags.push("no_cost");
  if (!i.purchaseSource) flags.push("no_source");
  if (!i.purchaseDate) flags.push("no_purchase_date");
  if (i.vatTreatment === "margin") flags.push("margin_check");
  return flags;
}

// ---------------------------------------------------------------- quarters

export type Quarter = { key: string; label: string; from: string; to: string };

function ym(y: number, m: number): string {
  const t = new Date(Date.UTC(y, m - 1, 1));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}`;
}

// The VAT quarter containing a YYYY-MM-DD date. key is the quarter's last
// month (YYYY-MM); from/to are YYYY-MM-DD, `to` exclusive.
export function quarterOf(date: string): Quarter {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const end = VAT_QUARTER_END_MONTHS.find((e) => e >= m) ?? VAT_QUARTER_END_MONTHS[0] + 12;
  const endYm = ym(y, end);
  return quarterEnding(endYm);
}

export function quarterEnding(endYm: string): Quarter {
  const [y, m] = endYm.split("-").map(Number);
  const from = `${ym(y, m - 2)}-01`;
  const to = `${ym(y, m + 1)}-01`;
  const label = `${new Date(Date.UTC(y, m - 3, 1)).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" })}–${new Date(
    Date.UTC(y, m - 1, 1),
  ).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" })}`;
  return { key: endYm, label, from, to };
}

export function nextQuarter(q: Quarter): Quarter {
  return quarterOf(q.to);
}

// Quarters from the one containing `first` up to and including `last`.
export function quartersBetween(first: string, last: Quarter): Quarter[] {
  const out: Quarter[] = [];
  let q = quarterOf(first);
  while (q.key <= last.key && out.length < 200) {
    out.push(q);
    q = nextQuarter(q);
  }
  return out;
}

// ---------------------------------------------------------------- sales

export type SaleVatTreatment = VatTreatment | "export" | "ioss";

export type SaleFlag =
  | PurchaseFlag
  | "no_item" // sold listing not found in Kickio
  | "export_evidence"; // zero-rated export not yet shipped: no proof of export

export type SaleVat = {
  orderId: string;
  listingId: string;
  orderedAt: string;
  country: string | null;
  status: string;
  treatment: SaleVatTreatment;
  /** The share of the sale not refunded (1 = kept in full). */
  keptShare: number;
  /** VAT-inclusive goods value kept (item price less discounts). */
  goodsPence: number;
  /** Delivery and buyer fee kept. ASSUMPTION: standard-rated. */
  otherPence: number;
  purchasePence: number | null;
  /** VAT due on this sale alone. GAS goods are pooled per quarter instead. */
  goodsVatPence: number;
  otherVatPence: number;
  /** Margin-scheme margin (sale less purchase), when it applies. */
  marginPence: number | null;
  /** Kickio's checkout figure (1/6 of the whole order), for comparison. */
  checkoutVatPence: number;
  flags: SaleFlag[];
};

export type ItemVatInfo = Pick<
  ValuedItem,
  "purchasePence" | "purchaseSource" | "purchaseDate" | "condition" | "vatTreatment"
>;

const vatIn = (inclusive: number) => Math.round(inclusive / 6);

export function saleVat(e: SaleEconomics, item: ItemVatInfo | undefined): SaleVat {
  const keptShare = e.grossPence > 0 ? Math.max(0, 1 - Math.min(1, e.refundedPence / e.grossPence)) : 0;
  const goodsFull = Math.max(0, e.itemPence - e.discountPence);
  const goodsPence = Math.round(goodsFull * keptShare);
  const otherPence = Math.round(Math.max(0, e.grossPence - goodsFull) * keptShare);
  const flags: SaleFlag[] = item ? purchaseFlags(item) : ["no_item"];
  const purchasePence = item?.purchasePence ?? null;
  const base = {
    orderId: e.orderId,
    listingId: e.listingId,
    orderedAt: e.orderedAt,
    country: e.country,
    status: e.status,
    keptShare,
    goodsPence,
    otherPence,
    purchasePence,
    checkoutVatPence: Math.round(e.checkoutVatPence * keptShare),
  };

  // Outside the UK: zero-rated with proof of export.
  if (e.country && e.country.toUpperCase() !== "GB") {
    if (keptShare > 0 && !e.shippedAt) flags.push("export_evidence");
    return {
      ...base,
      treatment: e.taxMode === "eu_ioss" ? "ioss" : "export",
      goodsVatPence: 0,
      otherVatPence: 0,
      marginPence: null,
      flags: [...new Set(flags)],
    };
  }

  const treatment: VatTreatment = item?.vatTreatment ?? "unknown";
  let goodsVatPence = 0;
  let marginPence: number | null = null;
  if (treatment === "margin" && purchasePence !== null) {
    // A refunded sale has no margin; a loss-making one owes no VAT.
    marginPence = keptShare > 0 ? goodsPence - Math.round(purchasePence * keptShare) : 0;
    goodsVatPence = vatIn(Math.max(0, marginPence));
  } else if (treatment === "gas") {
    goodsVatPence = 0; // pooled: see gasQuarters
  } else {
    // Standard-rated, or unknown: without a purchase record the sale can't be
    // shown to qualify for a margin scheme, so the worst case is full VAT.
    goodsVatPence = vatIn(goodsPence);
  }
  return {
    ...base,
    treatment,
    goodsVatPence,
    otherVatPence: vatIn(otherPence),
    marginPence,
    flags: [...new Set(flags)],
  };
}

// VAT due on one sale on its own, for profit figures. GAS is worked out on
// the quarter as a whole, so a GAS shirt gets the margin-scheme figure for
// its own margin: what the quarter's GAS VAT comes to once every shirt bought
// has been sold. Delivery and fees are included.
export function saleVatDue(v: SaleVat): number {
  if (v.treatment === "gas") {
    const margin = v.goodsPence - Math.round((v.purchasePence ?? 0) * v.keptShare);
    return vatIn(Math.max(0, margin)) + v.otherVatPence;
  }
  return v.goodsVatPence + v.otherVatPence;
}

// ---------------------------------------------------------------- GAS

export type GasQuarter = {
  quarter: Quarter;
  salesPence: number;
  purchasesPence: number;
  broughtForwardPence: number; // a negative margin from earlier quarters (≤ 0)
  marginPence: number;
  vatPence: number;
  carriedForwardPence: number; // ≤ 0
};

export type GasPurchase = { purchaseDate: string | null; purchasePence: number | null; vatTreatment: VatTreatment };

// GAS works on the whole quarter: (GAS sales − GAS purchases) × 1/6, with a
// negative margin carried into the next quarter. Purchases count when bought,
// sold or not.
export function gasQuarters(sales: SaleVat[], purchases: GasPurchase[], quarters: Quarter[]): GasQuarter[] {
  let carry = 0;
  return quarters.map((quarter) => {
    const inQ = (date: string) => date >= quarter.from && date < quarter.to;
    const salesPence = sales
      .filter((s) => s.treatment === "gas" && inQ(londonDate(s.orderedAt)))
      .reduce((a, s) => a + s.goodsPence, 0);
    const purchasesPence = purchases
      .filter((p) => p.vatTreatment === "gas" && p.purchaseDate && p.purchasePence !== null && inQ(p.purchaseDate))
      .reduce((a, p) => a + (p.purchasePence ?? 0), 0);
    const broughtForwardPence = carry;
    const marginPence = salesPence - purchasesPence + broughtForwardPence;
    const vatPence = marginPence > 0 ? vatIn(marginPence) : 0;
    carry = marginPence < 0 ? marginPence : 0;
    return { quarter, salesPence, purchasesPence, broughtForwardPence, marginPence, vatPence, carriedForwardPence: carry };
  });
}

export function londonDate(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(iso));
}

// ---------------------------------------------------------------- totals

export type VatSummary = {
  sales: number;
  standardGoodsVatPence: number;
  unknownGoodsVatPence: number;
  marginVatPence: number;
  gas: GasQuarter;
  otherVatPence: number;
  outputVatPence: number;
  checkoutVatPence: number;
  zeroRated: { export: { sales: number; goodsPence: number }; ioss: { sales: number; goodsPence: number } };
  byTreatment: Record<string, { sales: number; goodsPence: number; vatPence: number }>;
  /** Input VAT to reclaim, estimated from purchases recorded in the quarter. */
  inputVat: { vatReceiptsPence: number; importPence: number };
  flags: Record<SaleFlag, number>;
};

export type PurchaseForInputVat = GasPurchase & { purchaseSource: string | null; importVatPence: number };

export function vatSummary(
  quarter: Quarter,
  sales: SaleVat[],
  gas: GasQuarter,
  purchases: PurchaseForInputVat[],
): VatSummary {
  const flags = {} as Record<SaleFlag, number>;
  const byTreatment: VatSummary["byTreatment"] = {};
  const s: VatSummary = {
    sales: sales.length,
    standardGoodsVatPence: 0,
    unknownGoodsVatPence: 0,
    marginVatPence: 0,
    gas,
    otherVatPence: 0,
    outputVatPence: 0,
    checkoutVatPence: 0,
    zeroRated: { export: { sales: 0, goodsPence: 0 }, ioss: { sales: 0, goodsPence: 0 } },
    byTreatment,
    inputVat: { vatReceiptsPence: 0, importPence: 0 },
    flags,
  };
  for (const v of sales) {
    s.checkoutVatPence += v.checkoutVatPence;
    s.otherVatPence += v.otherVatPence;
    if (v.treatment === "standard") s.standardGoodsVatPence += v.goodsVatPence;
    if (v.treatment === "unknown") s.unknownGoodsVatPence += v.goodsVatPence;
    if (v.treatment === "margin") s.marginVatPence += v.goodsVatPence;
    if (v.treatment === "export" || v.treatment === "ioss") {
      s.zeroRated[v.treatment].sales += 1;
      s.zeroRated[v.treatment].goodsPence += v.goodsPence + v.otherPence;
    }
    byTreatment[v.treatment] ??= { sales: 0, goodsPence: 0, vatPence: 0 };
    byTreatment[v.treatment].sales += 1;
    byTreatment[v.treatment].goodsPence += v.goodsPence;
    byTreatment[v.treatment].vatPence += v.goodsVatPence;
    for (const f of v.flags) flags[f] = (flags[f] ?? 0) + 1;
  }
  s.outputVatPence =
    s.standardGoodsVatPence + s.unknownGoodsVatPence + s.marginVatPence + gas.vatPence + s.otherVatPence;

  for (const p of purchases) {
    if (!p.purchaseDate || p.purchaseDate < quarter.from || p.purchaseDate >= quarter.to) continue;
    // ASSUMPTION: VAT on a VAT-registered seller's receipt is 1/6 of the
    // price paid, until the receipt's own VAT figure is recorded.
    if (p.vatTreatment === "standard" && p.purchasePence !== null && supplierVatFor(p.purchaseSource) === "vat_charged") {
      s.inputVat.vatReceiptsPence += vatIn(p.purchasePence);
    }
    s.inputVat.importPence += p.importVatPence;
  }
  return s;
}
