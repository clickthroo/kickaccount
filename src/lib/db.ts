import "server-only";
import postgres from "postgres";
import { env } from "./env";

// KickAccount's own database, through Supabase's transaction pooler (no
// prepared statements). Kickio is read through its Edge Function: see kickio.ts.
const options = { prepare: false, max: 3, idle_timeout: 20, connect_timeout: 10 } as const;

// A connection or an open transaction; data functions that write take one so
// callers can audit in the same transaction.
export type Db = postgres.Sql | postgres.TransactionSql;

const globalForDb = globalThis as unknown as {
  accountsSql?: postgres.Sql;
};

export function accounts(): postgres.Sql {
  return (globalForDb.accountsSql ??= postgres(env.accountsDatabaseUrl, options));
}
