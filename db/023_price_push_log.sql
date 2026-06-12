-- DrinkBring Control: audit log for competitor-driven price corrections.
--
-- Mirrors products_push_log (db/017 + db/022) but for variant price PATCHes
-- (CloudCart prices live on the VARIANT, not the product). One row per PATCH
-- attempt OR dry-run, storing the previous live price so revert is trivial
-- and every storefront price change is attributable to an operator.
--
-- Rules engine: src/lib/price-rules.ts (spec: XYconst/drinkbring-product-catalog
-- PRICE-OPTIMIZATION.md). Suggestion -> human approval -> PATCH /variants/{id}.

create table if not exists public.price_push_log (
  id                     bigserial primary key,
  product_id             bigint references public.products (id) on delete set null,
  cloudcart_id           bigint not null,
  variant_id             bigint not null,
  status                 public.push_status not null,   -- enum from db/017
  dry_run                boolean not null default false,
  previous_price_bgn     numeric(12, 2),                -- live shop price before PATCH
  pushed_price_bgn       numeric(12, 2),                -- what we sent (or would have)
  lowest_competitor_bgn  numeric(12, 2),                -- market context at decision time
  http_status            integer,
  error_message          text,
  user_id                uuid references auth.users (id) on delete set null,
  created_at             timestamptz not null default now()
);

create index if not exists price_push_log_product_idx
  on public.price_push_log (product_id, created_at desc);
create index if not exists price_push_log_cc_id_idx
  on public.price_push_log (cloudcart_id, created_at desc);
create index if not exists price_push_log_status_idx
  on public.price_push_log (status, created_at desc);

alter table public.price_push_log enable row level security;

drop policy if exists price_push_log_read_all on public.price_push_log;
create policy price_push_log_read_all
  on public.price_push_log
  for select to anon, authenticated using (true);

-- SECURITY DEFINER writer — anon/authenticated can call, but only with the
-- shape we control. Stamps auth.uid() so every push is attributable (db/022).
create or replace function public.price_push_log_insert(
  p_cloudcart_id           bigint,
  p_variant_id             bigint,
  p_status                 public.push_status,
  p_dry_run                boolean,
  p_previous_price_bgn     numeric,
  p_pushed_price_bgn       numeric,
  p_lowest_competitor_bgn  numeric,
  p_http_status            integer,
  p_error_message          text
) returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product_id bigint;
  v_id bigint;
begin
  select id into v_product_id from public.products where cloudcart_id = p_cloudcart_id;
  insert into public.price_push_log
    (product_id, cloudcart_id, variant_id, status, dry_run,
     previous_price_bgn, pushed_price_bgn, lowest_competitor_bgn,
     http_status, error_message, user_id)
  values
    (v_product_id, p_cloudcart_id, p_variant_id, p_status, p_dry_run,
     p_previous_price_bgn, p_pushed_price_bgn, p_lowest_competitor_bgn,
     p_http_status, p_error_message, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.price_push_log_insert(bigint, bigint, public.push_status, boolean, numeric, numeric, numeric, integer, text) from public;
grant execute on function public.price_push_log_insert(bigint, bigint, public.push_status, boolean, numeric, numeric, numeric, integer, text)
  to anon, authenticated;
