import "server-only";
import postgres from "postgres";
import { env } from "./env";

// KickAccount's own database, through Supabase's transaction pooler (no
// prepared statements). Kickio is read through its Edge Function: see kickio.ts.
const options = { prepare: false, max: 3, idle_timeout: 10, connect_timeout: 10 } as const;

// Vercel pauses a function between requests. A connection left open across
// a pause can be dead when it wakes, and a query on it then waits until the
// request times out (it never errors). So after a quiet spell a fresh pool
// is started. The old one isn't closed: a slow request may still hold it,
// and its connections close themselves after idle_timeout.
const STALE_AFTER_MS = 5_000;

// A connection or an open transaction; data functions that write take one so
// callers can audit in the same transaction.
export type Db = postgres.Sql | postgres.TransactionSql;

const globalForDb = globalThis as unknown as {
  accountsSql?: postgres.Sql;
  accountsUsedAt?: number;
};

export function accounts(): postgres.Sql {
  const now = Date.now();
  const g = globalForDb;
  if (g.accountsUsedAt !== undefined && now - g.accountsUsedAt > STALE_AFTER_MS) g.accountsSql = undefined;
  g.accountsUsedAt = now;
  return (g.accountsSql ??= postgres(env.accountsDatabaseUrl, options));
}
