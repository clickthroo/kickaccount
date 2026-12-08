// Money Kickio holds for marketplace sellers.
//
// When a buyer pays for another seller's shirt, the seller's net sits in
// Kickio's Stripe balance until Kickio releases it to the seller's Stripe
// account (a transfer). Until then it's owed to the seller: a liability, not
// Kickio's money.
//
// Pure functions only. Inputs are Kickio's marketplace orders and sellers,
// and the Stripe transfers KickAccount syncs. Money is pence (GBP).

import { TRADING_START } from "./sales";
import { londonMidnight } from "./sales-report";

export type SellerOrder = {
  order_id: string;
  seller_id: string | null;
  status: string;
  ordered_at: Date | string;
  released_at: Date | string | null;
  seller_net_gbp_cents: number | null;
};

export type Seller = {
  seller_id: string;
  username: string | null;
  seller_type: string | null;
  stripe_account_id: string | null;
  payouts_frozen: boolean;
};

export type TransferTxn = {
  id: string;
  type: string;
  amount_pence: number | string;
  currency: string;
  created_at: Date;
  source_id: string | null;
  connected_account: string | null;
  transfer_id: string | null;
};

const REFUNDED = new Set(["refunded", "partially_refunded"]);

function n(v: number | string | null | undefined): number {
  if (v === null || v === undefined || v === "") return 0;
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

function t(v: Date | string): number {
  return (v instanceof Date ? v : new Date(v)).getTime();
}

export function isRefunded(o: Pick<SellerOrder, "status">): boolean {
  return REFUNDED.has(o.status);
}

// Owed to the seller at `at`: ordered before it, not yet released by then,
// and not refunded. (Kickio doesn't record when an order was refunded, so a
// refund counts from the start: an owed balance at a past date can fall
// slightly if an order was refunded later.)
export function owedAt(o: SellerOrder, at: Date): boolean {
  if (isRefunded(o)) return false;
  if (t(o.ordered_at) >= at.getTime()) return false;
  return o.released_at === null || t(o.released_at) >= at.getTime();
}

export function owedTotal(orders: SellerOrder[], at: Date): number {
  return orders.reduce((a, o) => a + (owedAt(o, at) ? n(o.seller_net_gbp_cents) : 0), 0);
}

// Transfer amounts per connected account, positive = paid to the seller.
// A reversal is attributed to its transfer's account.
export function transfersByAccount(txns: TransferTxn[], from?: Date, to?: Date): Map<string, number> {
  const accountOfTransfer = new Map<string, string>();
  for (const x of txns) if (x.type === "transfer" && x.source_id && x.connected_account) accountOfTransfer.set(x.source_id, x.connected_account);
  const out = new Map<string, number>();
  for (const x of txns) {
    if (x.currency.toUpperCase() !== "GBP") continue;
    if (from && x.created_at < from) continue;
    if (to && x.created_at >= to) continue;
    const acct =
      x.type === "transfer" ? x.connected_account : x.transfer_id ? (accountOfTransfer.get(x.transfer_id) ?? null) : null;
    const key = acct ?? "unknown";
    out.set(key, (out.get(key) ?? 0) - n(x.amount_pence));
  }
  return out;
}

export type SellerLine = {
  sellerId: string;
  username: string;
  sellerType: string | null;
  stripeAccountId: string | null;
  payoutsFrozen: boolean;
  owedPence: number;
  owedOrders: number;
  oldestOwedAt: string | null;
  releasedInPeriodPence: number;
  releasedInPeriodOrders: number;
  transferredInPeriodPence: number;
  /** Released to the seller (not refunded) since records start, per Kickio. */
  releasedAllTimePence: number;
  /** Paid to the seller's Stripe account since records start, net of reversals. */
  transferredAllTimePence: number;
};

export type SellerMoneyIssue =
  | { kind: "no_stripe_account"; sellerId: string; username: string; owedPence: number }
  | { kind: "payouts_frozen"; sellerId: string; username: string; owedPence: number }
  | { kind: "pre_launch_unrefunded"; orderId: string; username: string; orderedAt: string; pence: number }
  | { kind: "refunded_after_release"; orderId: string; username: string; pence: number }
  | { kind: "transfers_differ"; sellerId: string; username: string; releasedPence: number; transferredPence: number }
  | { kind: "unmatched_transfers"; account: string; pence: number };

export type SellerMoney = {
  asAt: string;
  owedPence: number;
  owedOrders: number;
  sellers: SellerLine[];
  releasedInPeriodPence: number;
  transferredInPeriodPence: number;
  issues: SellerMoneyIssue[];
};

// Below this, a difference between what Kickio released and what Stripe
// transferred is treated as fees taken on early payouts, not a problem.
const DIFFERENCE_TOLERANCE_PENCE = 100;

export function sellerMoney(input: {
  orders: SellerOrder[];
  sellers: Seller[];
  transfers: TransferTxn[];
  from: Date;
  to: Date;
  /** The balance date: the period end, or now if that's in the future. */
  asAt: Date;
}): SellerMoney {
  const { orders, from, to, asAt } = input;
  const byId = new Map(input.sellers.map((s) => [s.seller_id, s]));
  const allTransfers = transfersByAccount(input.transfers);
  const periodTransfers = transfersByAccount(input.transfers, from, to);
  const opened = londonMidnight(TRADING_START).getTime();

  const lines = new Map<string, SellerLine>();
  const line = (sellerId: string): SellerLine => {
    let l = lines.get(sellerId);
    if (!l) {
      const s = byId.get(sellerId);
      l = {
        sellerId,
        username: s?.username ?? sellerId.slice(0, 8),
        sellerType: s?.seller_type ?? null,
        stripeAccountId: s?.stripe_account_id ?? null,
        payoutsFrozen: s?.payouts_frozen ?? false,
        owedPence: 0,
        owedOrders: 0,
        oldestOwedAt: null,
        releasedInPeriodPence: 0,
        releasedInPeriodOrders: 0,
        transferredInPeriodPence: s?.stripe_account_id ? (periodTransfers.get(s.stripe_account_id) ?? 0) : 0,
        releasedAllTimePence: 0,
        transferredAllTimePence: s?.stripe_account_id ? (allTransfers.get(s.stripe_account_id) ?? 0) : 0,
      };
      lines.set(sellerId, l);
    }
    return l;
  };

  const issues: SellerMoneyIssue[] = [];
  for (const o of orders) {
    if (!o.seller_id) continue;
    const l = line(o.seller_id);
    const net = n(o.seller_net_gbp_cents);
    const iso = new Date(t(o.ordered_at)).toISOString();
    if (owedAt(o, asAt)) {
      l.owedPence += net;
      l.owedOrders += 1;
      if (!l.oldestOwedAt || iso < l.oldestOwedAt) l.oldestOwedAt = iso;
    }
    if (o.released_at !== null) {
      const r = t(o.released_at);
      if (!isRefunded(o)) {
        l.releasedAllTimePence += net;
        if (r >= from.getTime() && r < to.getTime()) {
          l.releasedInPeriodPence += net;
          l.releasedInPeriodOrders += 1;
        }
      } else {
        issues.push({ kind: "refunded_after_release", orderId: o.order_id, username: l.username, pence: net });
      }
    }
    if (t(o.ordered_at) < opened && !isRefunded(o) && o.released_at === null) {
      issues.push({ kind: "pre_launch_unrefunded", orderId: o.order_id, username: l.username, orderedAt: iso, pence: net });
    }
  }

  const sellers = [...lines.values()].sort((a, b) => b.owedPence - a.owedPence || a.username.localeCompare(b.username));
  for (const l of sellers) {
    if (l.owedPence > 0 && !l.stripeAccountId) {
      issues.push({ kind: "no_stripe_account", sellerId: l.sellerId, username: l.username, owedPence: l.owedPence });
    }
    if (l.owedPence > 0 && l.payoutsFrozen) {
      issues.push({ kind: "payouts_frozen", sellerId: l.sellerId, username: l.username, owedPence: l.owedPence });
    }
    if (l.stripeAccountId && Math.abs(l.releasedAllTimePence - l.transferredAllTimePence) > DIFFERENCE_TOLERANCE_PENCE) {
      issues.push({
        kind: "transfers_differ",
        sellerId: l.sellerId,
        username: l.username,
        releasedPence: l.releasedAllTimePence,
        transferredPence: l.transferredAllTimePence,
      });
    }
  }
  const known = new Set(input.sellers.map((s) => s.stripe_account_id).filter(Boolean));
  for (const [account, pence] of allTransfers) {
    if (!known.has(account) && pence !== 0) issues.push({ kind: "unmatched_transfers", account, pence });
  }

  return {
    asAt: asAt.toISOString(),
    owedPence: sellers.reduce((a, l) => a + l.owedPence, 0),
    owedOrders: sellers.reduce((a, l) => a + l.owedOrders, 0),
    sellers,
    releasedInPeriodPence: sellers.reduce((a, l) => a + l.releasedInPeriodPence, 0),
    transferredInPeriodPence: [...periodTransfers.values()].reduce((a, b) => a + b, 0),
    issues,
  };
}
