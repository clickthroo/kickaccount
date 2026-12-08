// Profit & loss for a period, built from Kickio Direct's sales (sales.ts),
// Kickio's marketplace earnings (marketplace.ts), the overheads ledger and
// Stripe's own account fees. Pure functions only; money is pence (GBP),
// excluding VAT that's paid over or reclaimed.

import type { MarketplaceEconomics } from "./marketplace";
import type { SaleEconomics } from "./sales";
import { refundedNet } from "./sales-report";

export const OVERHEAD_CATEGORIES = {
  software: "Software & subscriptions",
  hosting: "Hosting & web services",
  marketing: "Marketing & advertising",
  packaging: "Packaging & supplies",
  professional_fees: "Accountancy, legal & professional",
  bank_charges: "Bank charges",
  insurance: "Insurance",
  management_charge: "Management charge (intercompany)",
  staff: "Staff costs",
  premises: "Premises",
  travel: "Travel",
  other: "Other",
} as const;

export type OverheadCategory = keyof typeof OVERHEAD_CATEGORIES;

export type OverheadEntry = { category: OverheadCategory; amountPence: number };

export type ProfitAndLoss = {
  income: { directPence: number; marketplacePence: number; totalPence: number };
  costOfSales: {
    shirtsPence: number;
    postagePence: number;
    cardFeesPence: number;
    platformFeesPence: number;
    dutyAbsorbedPence: number;
    pddpPence: number;
    totalPence: number;
  };
  grossProfitPence: number;
  grossMarginPct: number | null;
  overheads: { lines: { category: OverheadCategory | "stripe_account"; label: string; pence: number }[]; totalPence: number };
  netProfitPence: number;
  netMarginPct: number | null;
  counts: { directSales: number; marketplaceOrders: number };
  warnings: {
    /** Direct sales whose shirt has no cost: their revenue is in, their cost isn't. */
    missingCost: number;
    missingCostRevenuePence: number;
    stripeMissing: number;
    postageMissing: number;
  };
};

function pct(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}

export function profitAndLoss(input: {
  direct: SaleEconomics[];
  marketplace: MarketplaceEconomics[];
  overheads: OverheadEntry[];
  /** Stripe's own charges to the account (billing, Radar, tax...), not per-sale fees. */
  stripeAccountFeesPence: number;
}): ProfitAndLoss {
  const { direct, marketplace } = input;

  let directPence = 0;
  let shirtsPence = 0;
  let postagePence = 0;
  let cardFeesPence = 0;
  let platformFeesPence = 0;
  let dutyAbsorbedPence = 0;
  let pddpPence = 0;
  let missingCost = 0;
  let missingCostRevenuePence = 0;
  let stripeMissing = 0;
  let postageMissing = 0;

  for (const e of direct) {
    const revenue = e.netRevenuePence - refundedNet(e);
    directPence += revenue;
    if (e.costOfSalePence === null) {
      missingCost += 1;
      missingCostRevenuePence += revenue;
    } else {
      shirtsPence += e.costOfSalePence;
    }
    postagePence += e.postageCostPence ?? 0;
    if (e.postageCostPence === null) postageMissing += 1;
    cardFeesPence += e.stripeFeePence ?? 0;
    if (e.stripeFeePence === null) stripeMissing += 1;
    platformFeesPence += e.platformFeesPence;
    dutyAbsorbedPence += e.dutyAbsorbedPence;
    pddpPence += e.pddpPence;
  }

  let marketplacePence = 0;
  for (const m of marketplace) {
    marketplacePence += m.netTakePence;
    postagePence += m.postageCostPence;
    if (m.gaps.includes("postage_cost")) postageMissing += 1;
    cardFeesPence += m.stripeFeePence ?? 0;
    if (m.stripeFeePence === null) stripeMissing += 1;
    pddpPence += m.pddpPence;
  }

  const incomeTotal = directPence + marketplacePence;
  const cosTotal = shirtsPence + postagePence + cardFeesPence + platformFeesPence + dutyAbsorbedPence + pddpPence;
  const grossProfitPence = incomeTotal - cosTotal;

  const byCategory = new Map<OverheadCategory, number>();
  for (const o of input.overheads) byCategory.set(o.category, (byCategory.get(o.category) ?? 0) + o.amountPence);
  const lines: ProfitAndLoss["overheads"]["lines"] = (Object.keys(OVERHEAD_CATEGORIES) as OverheadCategory[])
    .filter((c) => byCategory.has(c))
    .map((c) => ({ category: c, label: OVERHEAD_CATEGORIES[c], pence: byCategory.get(c)! }));
  if (input.stripeAccountFeesPence !== 0) {
    lines.push({ category: "stripe_account", label: "Stripe account fees", pence: input.stripeAccountFeesPence });
  }
  const overheadsTotal = lines.reduce((a, l) => a + l.pence, 0);
  const netProfitPence = grossProfitPence - overheadsTotal;

  return {
    income: { directPence, marketplacePence, totalPence: incomeTotal },
    costOfSales: {
      shirtsPence,
      postagePence,
      cardFeesPence,
      platformFeesPence,
      dutyAbsorbedPence,
      pddpPence,
      totalPence: cosTotal,
    },
    grossProfitPence,
    grossMarginPct: pct(grossProfitPence, incomeTotal),
    overheads: { lines, totalPence: overheadsTotal },
    netProfitPence,
    netMarginPct: pct(netProfitPence, incomeTotal),
    counts: { directSales: direct.length, marketplaceOrders: marketplace.length },
    warnings: { missingCost, missingCostRevenuePence, stripeMissing, postageMissing },
  };
}

// Parses "12.34" / "£12.34" into pence; null if it isn't a money amount.
export function parsePounds(v: string): number | null {
  const s = v.trim().replace(/^£/, "").replace(/,/g, "");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null;
  const [p, d = ""] = s.split(".");
  return Number(p) * 100 + Number(d.padEnd(2, "0"));
}
