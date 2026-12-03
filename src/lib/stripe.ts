import "server-only";

// Minimal, read-only Stripe client for balance transactions. Uses a
// restricted key (STRIPE_SECRET_KEY, rk_live_...) with read access to
// Balance, Charges, Refunds, Disputes, PaymentIntents and Payouts.

export type StripeBalanceTransaction = {
  id: string;
  type: string;
  reporting_category: string;
  status: string;
  amount: number;
  fee: number;
  net: number;
  currency: string;
  created: number;
  available_on: number;
  fee_details: { amount: number; currency: string; type: string; description?: string | null }[];
  source: string | { id: string; object: string; payment_intent?: string | { id: string } | null } | null;
};

export type BalanceTransactionRow = {
  id: string;
  type: string;
  reporting_category: string;
  status: string;
  amount_pence: number;
  fee_pence: number;
  net_pence: number;
  currency: string;
  source_id: string | null;
  payment_intent_id: string | null;
  fee_details: { amount: number; currency: string; type: string }[];
  created_at: Date;
  available_on: Date;
};

export function toRow(t: StripeBalanceTransaction): BalanceTransactionRow {
  const source = t.source;
  const sourceId = source === null ? null : typeof source === "string" ? source : source.id;
  const pi = source !== null && typeof source === "object" ? source.payment_intent : null;
  return {
    id: t.id,
    type: t.type,
    reporting_category: t.reporting_category,
    status: t.status,
    amount_pence: t.amount,
    fee_pence: t.fee,
    net_pence: t.net,
    currency: t.currency.toUpperCase(),
    source_id: sourceId,
    payment_intent_id: pi ? (typeof pi === "string" ? pi : pi.id) : null,
    // Descriptions can carry customer details, so only amounts and types are kept.
    fee_details: t.fee_details.map(({ amount, currency, type }) => ({ amount, currency, type })),
    created_at: new Date(t.created * 1000),
    available_on: new Date(t.available_on * 1000),
  };
}

// Every balance transaction created at or after `since`, oldest pages first
// as Stripe returns them (newest first within the listing).
export async function* balanceTransactionsSince(
  key: string,
  since: Date,
): AsyncGenerator<StripeBalanceTransaction[]> {
  let startingAfter: string | null = null;
  for (;;) {
    const params = new URLSearchParams({ limit: "100", "created[gte]": String(Math.floor(since.getTime() / 1000)) });
    params.append("expand[]", "data.source");
    if (startingAfter) params.set("starting_after", startingAfter);
    const res = await fetch(`https://api.stripe.com/v1/balance_transactions?${params}`, {
      headers: { Authorization: `Bearer ${key}`, "Stripe-Version": "2024-06-20" },
      cache: "no-store",
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      throw new Error(`Stripe ${res.status}: ${body?.error?.message ?? res.statusText}`);
    }
    const page = (await res.json()) as { data: StripeBalanceTransaction[]; has_more: boolean };
    if (page.data.length > 0) yield page.data;
    if (!page.has_more || page.data.length === 0) return;
    startingAfter = page.data[page.data.length - 1].id;
  }
}
