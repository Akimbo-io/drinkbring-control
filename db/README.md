# Database — schema + handoff

The dashboard reads from **Supabase Postgres**. Every table lives behind a
checked-in SQL migration in this folder, so the project can be **transferred**
to the client's own Supabase organization OR **recreated from scratch** from
these files.

## Files

| Migration                     | What it adds                                          |
|-------------------------------|--------------------------------------------------------|
| `001_products.sql`            | `products` (the drinkbring.com catalog snapshot)       |
| `002_competitor_shops.sql`    | `competitor_shops` (the ~12 sites we monitor)          |
| `003_competitor_prices.sql`   | `competitor_prices` + `competitor_prices_latest` view  |
| `004_social_posts.sql`        | `social_posts` (FB / IG / TikTok queue)                |
| `005_export_leads.sql`        | `export_markets` + `export_leads` (B2B pipeline)       |
| `006_mail_messages.sql`       | `mail_messages` (Plamen's AI-triaged inbox)            |
| `007_studio_jobs.sql`         | `studio_jobs` (Content Studio video generations)       |

All tables: RLS on, anon can `SELECT`, writes via service-role only. Each
migration is idempotent (`if not exists`, `drop policy if exists`).

## Two ways to give the client their own database

### Option A — transfer the existing project (recommended; preserves data)

1. The client creates a (free) Supabase organization at https://supabase.com.
2. The client invites your account as an **org member** of their org.
3. In the source project (`drinkbring-control`, ref `aiyosscshyvsozookfeb`),
   open Project Settings → General → **Transfer project** and pick the client's
   org as the target.
4. Same-region transfer is downtime-free. The dashboard URL stays the same
   until the project is renamed; the env vars don't need to change.

**Pre-transfer checklist** (Supabase blocks transfer otherwise):
- The project must have **no active GitHub integration**.
- No project-scoped roles, no log drains.
- The source org owner initiates; the target org must have at least 1 member
  that is also a member of the source org.

After transfer: the client receives all rows, all auth users, all storage
objects. Billing for the project moves to the target org from then on.

### Option B — recreate fresh (no data carryover, useful for staging)

1. Client creates a new Supabase project in any region (Frankfurt
   `eu-central-1` recommended for Bulgaria).
2. Apply migrations in order:
   ```bash
   for f in db/0*.sql; do
     psql "$CLIENT_DATABASE_URL" -f "$f"
   done
   ```
   Or paste each into the SQL Editor in the Supabase dashboard.
3. Seed the catalog from the committed snapshot:
   ```bash
   # writes from the project root .env (NEXT_PUBLIC_SUPABASE_URL + ANON_KEY)
   python scripts/seed-products.py
   ```
   Note: `seed-products.py` uses the anon key + a temporary insert policy.
   For a one-off seed in a new project, prefer running a `\copy` via psql with
   the service-role connection string instead.
4. Update the dashboard `.env`:
   ```
   NEXT_PUBLIC_SUPABASE_URL=https://<new-ref>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<new-anon-key>
   ```

## When you add a new table

1. Write `db/008_<thing>.sql` following the same pattern (idempotent DDL +
   `touch_updated_at` trigger + RLS + anon-read policy).
2. Apply it to the live project via `psql` or the Supabase SQL Editor.
3. If a new page reads the table, add a loader in `src/lib/<thing>.ts` mirroring
   the pattern in `src/lib/products.ts` (try Supabase, fall back to empty).
