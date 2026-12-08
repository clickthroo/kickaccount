// Duties & import VAT: duty on Kickio Direct orders sent abroad, and duty and
// import VAT paid on stock brought into the UK.
//
// Outbound: Kickio quotes the destination's duty at checkout. DDP ("delivered
// duty paid") orders collect it from the buyer, and Kickio pays the carrier;
// Kickio may also absorb some of it. DAP orders leave duty to the buyer on
// delivery. Destination VAT/sales tax collected at checkout is shown too (EU
// VAT through IOSS has its own report).
//
// Inbound: import duty is part of a shirt's landed cost; import VAT isn't
// (it's reclaimed on the VAT return, with the C79 or postponed VAT statement
// as evidence). Both are recorded per shirt in KickAccount.
//
// Pure functions only. Money is pence (GBP).
import type { SaleEconomics } from "./sales";

export type OutboundOrder = {
  orderId: string;
  listingId: string;
  orderedAt: string;
  status: string;
  country: string;
  taxMode: string | null;
  dutyMode: string | null;
  keptShare: number;
  customsGoodsPence: number;
  dutyCollectedPence: number;
  dutyAbsorbedPence: number;
  destinationTaxPence: number;
  shipped: boolean;
};

export function isOverseas(e: Pick<SaleEconomics, "country">): boolean {
  return !!e.country && e.country.toUpperCase() !== "GB";
}

// One overseas order, net of any refund.
export function outboundOrder(e: SaleEconomics): OutboundOrder {
  const keptShare = e.grossPence > 0 ? Math.max(0, 1 - Math.min(1, e.refundedPence / e.grossPence)) : 0;
  const k = (p: number) => Math.round(p * keptShare);
  return {
    orderId: e.orderId,
    listingId: e.listingId,
    orderedAt: e.orderedAt,
    status: e.status,
    country: (e.country ?? "").toUpperCase(),
    taxMode: e.taxMode,
    dutyMode: e.dutyMode,
    keptShare,
    customsGoodsPence: k(e.customsGoodsPence),
    dutyCollectedPence: k(e.dutyCollectedPence),
    // Absorbed duty is Kickio's cost once the parcel ships, refund or not.
    dutyAbsorbedPence: e.shippedAt ? e.dutyAbsorbedPence : k(e.dutyAbsorbedPence),
    destinationTaxPence: k(e.checkoutVatPence),
    shipped: e.shippedAt !== null,
  };
}

export type CountryDuty = {
  country: string;
  orders: number;
  ddp: number;
  dap: number;
  customsGoodsPence: number;
  dutyCollectedPence: number;
  dutyAbsorbedPence: number;
  destinationTaxPence: number;
};

export type OutboundTotals = Omit<CountryDuty, "country"> & { byCountry: CountryDuty[]; unshippedDdp: number };

export function outboundTotals(orders: OutboundOrder[]): OutboundTotals {
  const by = new Map<string, CountryDuty>();
  const t: OutboundTotals = {
    orders: 0,
    ddp: 0,
    dap: 0,
    customsGoodsPence: 0,
    dutyCollectedPence: 0,
    dutyAbsorbedPence: 0,
    destinationTaxPence: 0,
    byCountry: [],
    unshippedDdp: 0,
  };
  for (const o of orders) {
    const c =
      by.get(o.country) ??
      by
        .set(o.country, {
          country: o.country,
          orders: 0,
          ddp: 0,
          dap: 0,
          customsGoodsPence: 0,
          dutyCollectedPence: 0,
          dutyAbsorbedPence: 0,
          destinationTaxPence: 0,
        })
        .get(o.country)!;
    for (const x of [c, t]) {
      x.orders += 1;
      if (o.dutyMode === "DDP") x.ddp += 1;
      else x.dap += 1;
      x.customsGoodsPence += o.customsGoodsPence;
      x.dutyCollectedPence += o.dutyCollectedPence;
      x.dutyAbsorbedPence += o.dutyAbsorbedPence;
      x.destinationTaxPence += o.destinationTaxPence;
    }
    if (o.dutyMode === "DDP" && !o.shipped && o.keptShare > 0) t.unshippedDdp += 1;
  }
  t.byCountry = [...by.values()].sort((a, b) => b.customsGoodsPence - a.customsGoodsPence || a.country.localeCompare(b.country));
  return t;
}

// ---------------------------------------------------------------- inbound

export type ImportedItem = {
  listingId: string;
  stockCode: string | null;
  title: string;
  purchaseDate: string | null;
  purchasePence: number | null;
  dutyPence: number;
  importVatPence: number;
};

export type InboundTotals = {
  items: number;
  dutyPence: number;
  importVatPence: number;
  undated: number;
  byMonth: { month: string; items: number; dutyPence: number; importVatPence: number }[];
};

// Shirts with import duty or import VAT recorded and bought in [from, to)
// (YYYY-MM-DD). Shirts with no purchase date are listed separately: they
// can't be placed in a period.
export function importsInPeriod(items: ImportedItem[], from: string, to: string) {
  const imported = items.filter((i) => i.dutyPence > 0 || i.importVatPence > 0);
  const inPeriod = imported.filter((i) => i.purchaseDate !== null && i.purchaseDate >= from && i.purchaseDate < to);
  const undated = imported.filter((i) => i.purchaseDate === null);
  const months = new Map<string, InboundTotals["byMonth"][number]>();
  const totals: InboundTotals = { items: 0, dutyPence: 0, importVatPence: 0, undated: undated.length, byMonth: [] };
  for (const i of inPeriod) {
    const month = i.purchaseDate!.slice(0, 7);
    const m = months.get(month) ?? months.set(month, { month, items: 0, dutyPence: 0, importVatPence: 0 }).get(month)!;
    for (const x of [m, totals]) {
      x.items += 1;
      x.dutyPence += i.dutyPence;
      x.importVatPence += i.importVatPence;
    }
  }
  totals.byMonth = [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
  return { items: inPeriod, undated, totals };
}
