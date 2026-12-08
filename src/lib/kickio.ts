import "server-only";
import { getVercelOidcToken } from "@vercel/oidc";
import type { MarketplaceSaleRow } from "./marketplace";
import type { HouseSaleRow } from "./sales";
import type { Seller } from "./seller-money";
import type { KickioStockRow } from "./stock-valuation";

// Reads from Kickio go through its `kickaccount-export` Edge Function
// (db/kickio/functions/kickaccount-export), which runs a fixed set of
// read-only queries on the `kickaccount` views. KickAccount proves who it is
// with the Vercel OIDC token Vercel issues to each deployment, so there's no
// database login or shared secret.
const DEFAULT_URL = "https://rlveellvebfzgyobceru.supabase.co/functions/v1/kickaccount-export";

export type KickioStockItem = KickioStockRow & { removed_reason: string | null };

type Queries = {
  stock_items: {
    params: { listing_ids?: string[]; statuses?: string[]; in_stock?: boolean };
    row: KickioStockItem;
  };
  sales: { params: { from: string; to: string }; row: HouseSaleRow };
  marketplace_sales: { params: { from: string; to: string }; row: MarketplaceSaleRow };
  marketplace_sellers: { params: Record<string, never>; row: Seller };
};

async function query<Q extends keyof Queries>(name: Q, params: Queries[Q]["params"]): Promise<Queries[Q]["row"][]> {
  const token = await getVercelOidcToken();
  const res = await fetch(process.env.KICKIO_EXPORT_URL ?? DEFAULT_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: name, ...params }),
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(`Kickio ${name} failed (${res.status}): ${body?.error ?? res.statusText}`);
  }
  return ((await res.json()) as { rows: Queries[Q]["row"][] }).rows;
}

export function kickioStockItems(params: Queries["stock_items"]["params"] = {}) {
  return query("stock_items", params);
}

export function kickioSales(from: Date, to: Date) {
  return query("sales", { from: from.toISOString(), to: to.toISOString() });
}

export function kickioMarketplaceSales(from: Date, to: Date) {
  return query("marketplace_sales", { from: from.toISOString(), to: to.toISOString() });
}

export function kickioMarketplaceSellers() {
  return query("marketplace_sellers", {});
}
