// Kickio → KickAccount read interface (Supabase Edge Function on Kickio).
//
// KickAccount used to log in to Kickio's database as `kickaccount_reader`.
// That login could run any SQL, and PostgreSQL's default PUBLIC grants (pg_net
// in particular) gave it more than the `kickaccount` views. This function
// replaces it: it runs a fixed set of read-only queries on those views and
// nothing else.
//
// Callers authenticate with a Vercel OIDC token: a short-lived JWT Vercel
// signs for each deployment, checked here against Vercel's published keys.
// Only the `kickaccount` project in the Bearworks team (production and
// preview) is accepted, so there's no shared secret to store or leak.
//
// Deployed with verify_jwt = false because it does its own authentication.
import * as jose from "npm:jose@5.9.6";
import postgres from "npm:postgres@3.4.7";

const TEAM_SLUG = "bearworks";
const TEAM_ID = "team_AYM4xwedaHNnfoDSdOxXgCTr";
const PROJECT_NAME = "kickaccount";
const PROJECT_ID = "prj_FPQj0cRcpvh3qpGmhn3hYnMyJWVp";
const ENVIRONMENTS = new Set(["production", "preview"]);
const AUDIENCE = `https://vercel.com/${TEAM_SLUG}`;

// Vercel signs with the team issuer or the global one, depending on the
// project's issuer mode; accept either.
const ISSUERS: Record<string, ReturnType<typeof jose.createRemoteJWKSet>> = {
  [`https://oidc.vercel.com/${TEAM_SLUG}`]: jose.createRemoteJWKSet(
    new URL(`https://oidc.vercel.com/${TEAM_SLUG}/.well-known/jwks`),
  ),
  "https://oidc.vercel.com": jose.createRemoteJWKSet(new URL("https://oidc.vercel.com/.well-known/jwks")),
};

async function authorised(req: Request): Promise<boolean> {
  const token = req.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return false;
  try {
    const iss = jose.decodeJwt(token).iss;
    const jwks = iss ? ISSUERS[iss] : undefined;
    if (!jwks) return false;
    const { payload } = await jose.jwtVerify(token, jwks, { issuer: iss, audience: AUDIENCE });
    // The subject is Vercel's documented identity for a deployment:
    // owner:<team>:project:<project>:environment:<env>.
    const sub = /^owner:([^:]+):project:([^:]+):environment:([^:]+)$/.exec(payload.sub ?? "");
    if (!sub || sub[1] !== TEAM_SLUG || sub[2] !== PROJECT_NAME || !ENVIRONMENTS.has(sub[3])) return false;
    // The ID claims survive renames; when present they must match too.
    if (payload.owner_id !== undefined && payload.owner_id !== TEAM_ID) return false;
    if (payload.project_id !== undefined && payload.project_id !== PROJECT_ID) return false;
    return true;
  } catch {
    return false;
  }
}

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 1, prepare: false, idle_timeout: 20 });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS = /^[a-z_]{1,32}$/;

function uuids(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > 5000 || !v.every((x) => typeof x === "string" && UUID.test(x))) return null;
  return v as string[];
}

function date(v: unknown): Date | null {
  if (typeof v !== "string") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

class BadRequest extends Error {}

type Query = { query?: unknown; listing_ids?: unknown; statuses?: unknown; in_stock?: unknown; from?: unknown; to?: unknown };

async function run(q: Query) {
  return await sql.begin("read only", async (tx) => {
    switch (q.query) {
      // Kickio Direct listings with their recorded cost and check-in.
      case "stock_items": {
        const ids = q.listing_ids === undefined ? null : uuids(q.listing_ids);
        if (q.listing_ids !== undefined && ids === null) throw new BadRequest("listing_ids must be UUIDs");
        const statuses = q.statuses === undefined ? null : q.statuses;
        if (statuses !== null && (!Array.isArray(statuses) || !statuses.every((s) => typeof s === "string" && STATUS.test(s)))) {
          throw new BadRequest("statuses must be status names");
        }
        const inStock = q.in_stock === true;
        return await tx`
          select listing_id, title, team, season, player_name, size, condition, status,
                 stock_quantity, price_cents, currency, created_at, deleted_at, removed_reason,
                 cost_price_gbp, purchase_date, purchase_source, stock_code, checked_in_at, location
          from kickaccount.house_stock_items
          where true
            ${ids ? tx`and listing_id in ${tx(ids.length ? ids : ["00000000-0000-0000-0000-000000000000"])}` : tx``}
            ${statuses ? tx`and status in ${tx((statuses as string[]).length ? (statuses as string[]) : [""])}` : tx``}
            ${inStock ? tx`and deleted_at is null and coalesce(stock_quantity, 0) > 0` : tx``}
          order by created_at
        `;
      }
      // Kickio Direct sales ordered in [from, to).
      case "sales": {
        const from = date(q.from);
        const to = date(q.to);
        if (!from || !to) throw new BadRequest("from and to must be ISO dates");
        return await tx`
          select order_id, listing_id, checkout_group_id, status, ordered_at, shipped_at, completed_at,
                 quantity, currency, payment_intent_id, amount_cents, item_price_cents, shipping_cents,
                 discount_gbp_cents, code_discount_gbp_cents, credit_gbp_cents, fee_cents,
                 application_fee_cents, commission_gbp_cents, authentication_fee_gbp_cents,
                 provider_shipping_cents, shipment_cost_cents, return_received_at, country_code,
                 tax_mode, duty_mode, ioss_eligible, vat_included, vat_rate_pct, snapshot_vat_gbp_cents,
                 duty_gbp_cents, customs_goods_gbp_cents, absorbed_gbp_cents, base_gbp_cents,
                 display_currency, display_total_cents, fx_rate, label_cost_cents, label_service
          from kickaccount.house_sales
          where deleted_at is null and ordered_at >= ${from} and ordered_at < ${to}
          order by ordered_at
        `;
      }
      // Marketplace orders (other sellers) ordered in [from, to): amounts, the
      // seller's id and when the seller's net was released to them.
      case "marketplace_sales": {
        const from = date(q.from);
        const to = date(q.to);
        if (!from || !to) throw new BadRequest("from and to must be ISO dates");
        return await tx`
          select order_id, status, ordered_at, shipped_at, fulfillment_mode, currency, payment_intent_id,
                 amount_cents, seller_net_gbp_cents, shipping_cents, bpf_gbp_cents, discount_gbp_cents,
                 code_discount_gbp_cents, credit_gbp_cents, fee_cents, application_fee_cents,
                 commission_gbp_cents, authentication_fee_gbp_cents, provider_shipping_cents,
                 shipment_cost_cents, return_received_at, country_code, tax_mode, duty_mode, vat_included,
                 snapshot_vat_gbp_cents, duty_gbp_cents, customs_goods_gbp_cents, absorbed_gbp_cents,
                 base_gbp_cents, fx_rate, label_cost_cents, label_service, seller_id, released_at
          from kickaccount.marketplace_sales
          where deleted_at is null and ordered_at >= ${from} and ordered_at < ${to}
          order by ordered_at
        `;
      }
      // The sellers behind marketplace orders: shop name and Stripe account only.
      case "marketplace_sellers":
        return await tx`
          select seller_id, username, seller_type, stripe_account_id, payouts_frozen
          from kickaccount.marketplace_sellers
          order by username
        `;
      default:
        throw new BadRequest("unknown query");
    }
  });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!(await authorised(req))) return new Response("Unauthorised", { status: 401 });
  let body: Query;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  try {
    const rows = await run(body);
    return Response.json({ rows });
  } catch (e) {
    if (e instanceof BadRequest) return Response.json({ error: e.message }, { status: 400 });
    console.error(e);
    return Response.json({ error: "query failed" }, { status: 500 });
  }
});
