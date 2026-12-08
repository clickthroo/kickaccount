import "server-only";
import { accounts, type Db } from "../db";
import { kickioMarketplaceSales } from "../kickio";
import { marketplaceEconomics, type MarketplaceEconomics } from "../marketplace";
import { type OverheadCategory, profitAndLoss } from "../pnl";
import { allocateStripe, type StripeTxn, TRADING_START } from "../sales";
import { lastDay, londonMidnight, type Period, periodRange } from "../sales-report";
import { toPence } from "../stock-valuation";
import { loadSaleEconomics } from "./sales";

// Stripe's charges to the account itself rather than to a payment.
const STRIPE_ACCOUNT_FEE_TYPES = ["stripe_fee", "tax_fee"];

export type OverheadRow = {
  id: string;
  incurred_on: string;
  category: OverheadCategory;
  supplier: string | null;
  description: string;
  amount_gbp: string;
  vat_gbp: string;
  reference: string | null;
  created_at: Date;
  voided_at: Date | null;
  void_reason: string | null;
};

export async function loadOverheads(from: string, toInclusive: string, includeVoided = false): Promise<OverheadRow[]> {
  const sql = accounts();
  return sql<OverheadRow[]>`
    select id, incurred_on::text, category, supplier, description, amount_gbp::text, vat_gbp::text, reference,
           created_at, voided_at, void_reason
    from accounting.overheads
    where incurred_on between ${from} and ${toInclusive}
      ${includeVoided ? sql`` : sql`and voided_at is null`}
    order by incurred_on, created_at
  `;
}

export async function addOverhead(
  o: {
    incurredOn: string;
    category: OverheadCategory;
    supplier: string | null;
    description: string;
    amountGbp: string;
    vatGbp: string;
    reference: string | null;
    userId: string;
  },
  sql: Db,
): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into accounting.overheads
      (incurred_on, category, supplier, description, amount_gbp, vat_gbp, reference, created_by)
    values (${o.incurredOn}, ${o.category}, ${o.supplier}, ${o.description}, ${o.amountGbp}, ${o.vatGbp},
            ${o.reference}, ${o.userId})
    returning id
  `;
  return row.id;
}

export async function voidOverhead(id: string, userId: string, reason: string, sql: Db): Promise<boolean> {
  const rows = await sql`
    update accounting.overheads
    set voided_at = now(), voided_by = ${userId}, void_reason = ${reason}
    where id = ${id} and voided_at is null
    returning id
  `;
  return rows.length > 0;
}

async function loadMarketplaceEconomics(from: Date, to: Date): Promise<MarketplaceEconomics[]> {
  const opened = londonMidnight(TRADING_START);
  if (from < opened) from = opened;
  if (from >= to) return [];
  const orders = await kickioMarketplaceSales(from, to);
  const pis = [...new Set(orders.map((o) => o.payment_intent_id).filter((p): p is string => p !== null))];
  const sql = accounts();
  const txns = pis.length
    ? await sql<StripeTxn[]>`
        select type, amount_pence, fee_pence, currency, payment_intent_id
        from accounting.stripe_balance_transactions where payment_intent_id in ${sql(pis)}
      `
    : [];
  const stripe = allocateStripe(orders, txns);
  return orders.map((o) => marketplaceEconomics(o, stripe.get(o.order_id)));
}

export async function loadProfitAndLoss(period: Period) {
  const { from, to } = periodRange(period);
  const sql = accounts();
  const [direct, marketplace, overheads, [stripeFees]] = await Promise.all([
    loadSaleEconomics(from, to),
    loadMarketplaceEconomics(from, to),
    loadOverheads(period.from, lastDay(period)),
    sql<{ pence: string | null }[]>`
      select -sum(amount_pence)::text as pence from accounting.stripe_balance_transactions
      where type in ${sql(STRIPE_ACCOUNT_FEE_TYPES)} and created_at >= ${from} and created_at < ${to}
    `,
  ]);
  const pnl = profitAndLoss({
    direct,
    marketplace,
    overheads: overheads.map((o) => ({ category: o.category, amountPence: toPence(o.amount_gbp) ?? 0 })),
    stripeAccountFeesPence: Number(stripeFees?.pence ?? 0),
  });
  return { pnl, direct, marketplace, overheads };
}
