import { BOOKS_START } from "./sales";
import { londonToday } from "./sales-report";
import type { PurchaseFlag, Quarter, SaleFlag, SaleVatTreatment } from "./vat";
import { quarterEnding, quarterOf, VAT_QUARTER_END_MONTHS } from "./vat";

export const SALE_TREATMENT_LABELS: Record<SaleVatTreatment, string> = {
  gas: "Global Accounting Scheme",
  margin: "Margin scheme",
  standard: "Standard-rated",
  unknown: "No purchase record (full VAT assumed)",
  export: "Zero-rated export",
  ioss: "Zero-rated EU (IOSS)",
};

export const FLAG_LABELS: Record<SaleFlag, string> = {
  no_cost: "No purchase price",
  no_source: "No purchase source",
  no_purchase_date: "No purchase date",
  nwt_private: "New with tags, private seller",
  margin_check: "Over £500: confirm margin scheme",
  no_item: "Listing not found",
  export_evidence: "No proof of export yet",
};

export const RECORD_FLAGS: PurchaseFlag[] = ["no_cost", "no_source", "no_purchase_date", "nwt_private", "margin_check"];

// ?q=YYYY-MM (the quarter's last month); defaults to the current quarter.
export function parseQuarter(params: Record<string, string | string[] | undefined>, now = new Date()): Quarter {
  const q = typeof params.q === "string" ? params.q : undefined;
  if (q && /^\d{4}-\d{2}$/.test(q) && (VAT_QUARTER_END_MONTHS as readonly number[]).includes(Number(q.slice(5)))) {
    return quarterEnding(q);
  }
  return quarterOf(londonToday(now));
}

// Quarters since the books started, newest first.
export function recentQuarters(now = new Date()): Quarter[] {
  const out = [quarterOf(londonToday(now))];
  while (out[out.length - 1].from > BOOKS_START) {
    const [y, m, d] = out[out.length - 1].from.split("-").map(Number);
    out.push(quarterOf(new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10)));
  }
  return out;
}
