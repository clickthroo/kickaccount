import "server-only";

// Minimal, read-only Stripe client for the balance, balance transactions
// and payouts. Uses a restricted key (STRIPE_SECRET_KEY, rk_live_...) with read access to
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
  source:
    | string
    | {
        id: string;
        object: string;
        payment_intent?: string | { id: string } | null;
        /** On a transfer: the seller's connected account. */
        destination?: string | { id: string } | null;
        /** On a transfer reversal: the transfer it reverses. */
        transfer?: string | { id: string } | null;
      }
    | null;
};

function idOf(v: string | { id: string } | null | undefined): string | null {
  return v === null || v === undefined ? null : typeof v === "string" ? v : v.id;
}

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
  /** Transfers: the connected account paid. */
  connected_account: string | null;
  /** Transfer reversals: the transfer reversed. */
  transfer_id: string | null;
  fee_details: { amount: number; currency: string; type: string }[];
  created_at: Date;
  available_on: Date;
};

export function toRow(t: StripeBalanceTransaction): BalanceTransactionRow {
  const source = t.source;
  const sourceId = source === null ? null : typeof source === "string" ? source : source.id;
  const obj = source !== null && typeof source === "object" ? source : null;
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
    payment_intent_id: idOf(obj?.payment_intent),
    connected_account: obj?.object === "transfer" ? idOf(obj.destination) : null,
    transfer_id: obj?.object === "transfer_reversal" ? idOf(obj.transfer) : null,
    // Descriptions can carry customer details, so only amounts and types are kept.
    fee_details: t.fee_details.map(({ amount, currency, type }) => ({ amount, currency, type })),
    created_at: new Date(t.created * 1000),
    available_on: new Date(t.available_on * 1000),
  };
}

const STRIPE_VERSION = "2024-06-20";

async function stripeGet<T>(key: string, path: string, params: URLSearchParams): Promise<T> {
  const res = await fetch(`https://api.stripe.com/v1/${path}?${params}`, {
    headers: { Authorization: `Bearer ${key}`, "Stripe-Version": STRIPE_VERSION },
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(`Stripe ${path} ${res.status}: ${body?.error?.message ?? res.statusText}`);
  }
  return (await res.json()) as T;
}

// Pages through a Stripe list endpoint (newest first), one page at a time.
async function* list<T extends { id: string }>(key: string, path: string, params: URLSearchParams): AsyncGenerator<T[]> {
  let startingAfter: string | null = null;
  for (;;) {
    const p = new URLSearchParams(params);
    p.set("limit", "100");
    if (startingAfter) p.set("starting_after", startingAfter);
    const page = await stripeGet<{ data: T[]; has_more: boolean }>(key, path, p);
    if (page.data.length > 0) yield page.data;
    if (!page.has_more || page.data.length === 0) return;
    startingAfter = page.data[page.data.length - 1].id;
  }
}

// Every balance transaction created at or after `since`.
export function balanceTransactionsSince(key: string, since: Date): AsyncGenerator<StripeBalanceTransaction[]> {
  const params = new URLSearchParams({ "created[gte]": String(Math.floor(since.getTime() / 1000)) });
  params.append("expand[]", "data.source");
  return list<StripeBalanceTransaction>(key, "balance_transactions", params);
}

// The ids of the balance transactions an automatic payout carried, including
// the payout's own.
export async function payoutTransactionIds(key: string, payoutId: string): Promise<string[]> {
  const ids: string[] = [];
  for await (const page of list<{ id: string }>(key, "balance_transactions", new URLSearchParams({ payout: payoutId }))) {
    ids.push(...page.map((t) => t.id));
  }
  return ids;
}

export type StripePayout = {
  id: string;
  amount: number;
  currency: string;
  status: string;
  automatic: boolean;
  method: string;
  failure_code: string | null;
  balance_transaction: string | { id: string } | null;
  created: number;
  arrival_date: number;
};

export type PayoutRow = {
  id: string;
  amount_pence: number;
  currency: string;
  status: string;
  automatic: boolean;
  method: string;
  failure_code: string | null;
  balance_transaction_id: string | null;
  created_at: Date;
  arrival_date: string;
};

export function toPayoutRow(p: StripePayout): PayoutRow {
  const bt = p.balance_transaction;
  return {
    id: p.id,
    amount_pence: p.amount,
    currency: p.currency.toUpperCase(),
    status: p.status,
    automatic: p.automatic,
    method: p.method,
    failure_code: p.failure_code,
    balance_transaction_id: bt === null ? null : typeof bt === "string" ? bt : bt.id,
    created_at: new Date(p.created * 1000),
    // Stripe gives the expected arrival as midnight UTC of the arrival day.
    arrival_date: new Date(p.arrival_date * 1000).toISOString().slice(0, 10),
  };
}

export function payoutsSince(key: string, since: Date): AsyncGenerator<StripePayout[]> {
  return list<StripePayout>(key, "payouts", new URLSearchParams({ "created[gte]": String(Math.floor(since.getTime() / 1000)) }));
}

type Money = { amount: number; currency: string }[];
export type StripeBalance = { available: Money; pending: Money; connect_reserved?: Money };

// Pence by currency, e.g. {"GBP": 12345}.
export function byCurrency(m: Money | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { amount, currency } of m ?? []) out[currency.toUpperCase()] = (out[currency.toUpperCase()] ?? 0) + amount;
  return out;
}

export function fetchBalance(key: string): Promise<StripeBalance> {
  return stripeGet<StripeBalance>(key, "balance", new URLSearchParams());
}
