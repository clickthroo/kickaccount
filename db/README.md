# Database migrations

KickAccount touches two Postgres databases. Migrations are applied by hand
(Supabase SQL editor or the Supabase MCP `apply_migration`), in file order.

| Folder | Database | What it does |
|---|---|---|
| `kickio/` | Kickio (`rlveellvebfzgyobceru`) | Read-only interface: the `kickaccount` schema of views, and the `kickaccount-export` Edge Function (`kickio/functions/`) that serves them to KickAccount. **Additive only. Never alters Kickio tables.** |
| `accounting/` | KickAccount (`qxnrdnstvkvvnuidpiax`) | The `accounting` schema: users/roles, landed-cost ledger, valuation snapshots, audit log, and the `kickaccount_app` role. |

## How KickAccount reads Kickio

Through the `kickaccount-export` Edge Function on Kickio, not a database
login. It runs only the fixed queries in its source, read-only, against the
`kickaccount` views, and accepts only requests carrying a Vercel OIDC token
for the `kickaccount` project (production or preview). Deploy it with
`verify_jwt = false` (it checks the Vercel token itself).

The old `kickaccount_reader` login is no longer used. A Postgres login could
run any SQL, and Supabase's PUBLIC grants on pg_net gave it write access to
`net.http_request_queue`, which can't be revoked from our side.

To expose new Kickio data: add a view in a new `kickio/000N_*.sql`, then a
named query for it in the Edge Function, and redeploy the function.

## Role passwords

The login role is created without a password. Set one from a
SCRAM-SHA-256 verifier so the plaintext never appears in SQL history:

```sh
python3 - <<'PY'
import base64, hashlib, hmac, os, secrets
pw = secrets.token_urlsafe(32); salt = os.urandom(16); i = 4096
k = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, i)
ck = hmac.new(k, b"Client Key", hashlib.sha256).digest()
sk = hmac.new(k, b"Server Key", hashlib.sha256).digest()
b = lambda x: base64.b64encode(x).decode()
print("password:", pw)
print(f"verifier: SCRAM-SHA-256${i}:{b(salt)}${b(hashlib.sha256(ck).digest())}:{b(sk)}")
PY
```

```sql
alter role kickaccount_app password '<verifier>';
```

Put the plaintext password only in Vercel (`ACCOUNTS_DB_PASSWORD`, type
*sensitive*).
