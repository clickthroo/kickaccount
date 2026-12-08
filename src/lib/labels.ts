import type { SupplierVat, VatTreatment } from "./stock-valuation";

export const VAT_LABELS: Record<VatTreatment, string> = {
  gas: "Global Accounting Scheme",
  margin: "Margin scheme (item > £500)",
  standard: "Standard VAT (seller charged VAT, or imported)",
  unknown: "Unknown (no cost)",
};

export const VAT_SHORT: Record<VatTreatment, string> = {
  gas: "GAS",
  margin: "Margin",
  standard: "Standard",
  unknown: "—",
};

export const COMPONENT_LABELS = {
  purchase: "Purchase price",
  inbound_shipping: "Inbound shipping",
  import_duty: "Import duty",
  import_vat: "Import VAT (not in cost)",
  other: "Other cost",
} as const;

export const SUPPLIER_VAT_LABELS: Record<SupplierVat, string> = {
  vat_charged: "Yes: VAT-registered seller (keep the VAT receipt)",
  no_vat: "No: private, marketplace or non-VAT-registered seller",
  unknown: "Not recorded (treated as no VAT)",
};
