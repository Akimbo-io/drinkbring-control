-- DrinkBring Control: audit log for every AI-description push to CloudCart.
--
-- One row per PATCH attempt OR dry-run preview. Stores both the previous
-- shop-side text and what we sent, so:
--   1. Frina can see exactly what changed when ("когда си натиснал").
--   2. Revert is trivial — re-PATCH `previous_text` back to CloudCart.
--   3. Compliance: every storefront change is attributable.
--
-- The companion view `products_pending_push` powers the "X чакат качване" stat
-- on /catalog and (later) /. A product is pending if AI text exists and
-- either was never pushed, or was AI-enriched again after the last push.

do $$ begin
  create type public.push_status as enum (
    'dry_run', 'pushed', 'reverted', 'failed', 'rejected'
  );
exception when duplicate_object then null; end $$;

create table if not exists public.products_push_log (
  id             bigserial primary key,
  product_id     bigint references public.products (id) on delete set null,
  cloudcart_id   bigint not null,
  status         public.push_status not null,
  dry_run        boolean not null default false,
  previous_text  text,                            -- shop description before our PATCH
  pushed_text    text,                            -- AI text we sent (or would have)
  http_status    integer,                         -- CloudCart response code
  error_message  text,
  user_id        uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now()
);

create index if not exists products_push_log_product_idx
  on public.products_push_log (product_id, created_at desc);
create index if not exists products_push_log_cc_id_idx
  on public.products_push_log (cloudcart_id, created_at desc);
create index if not exists products_push_log_status_idx
  on public.products_push_log (status, created_at desc);

alter table public.products_push_log enable row level security;

drop policy if exists products_push_log_read_all on public.products_push_log;
create policy products_push_log_read_all
  on public.products_push_log
  for select to anon, authenticated using (true);

-- View: which products are "pending push"?
-- AI text exists AND (never pushed OR re-enriched since last successful push).
create or replace view public.products_pending_push as
select
  p.id,
  p.url,
  p.name,
  p.cloudcart_id,
  p.ai_enriched_at,
  p.cloudcart_pushed_at,
  p.description       as shop_description,
  p.ai_description    as proposed_description
from public.products p
where p.ai_description is not null
  and p.ai_description <> ''
  and (
    p.cloudcart_pushed_at is null
    or p.cloudcart_pushed_at < p.ai_enriched_at
  );

alter view public.products_pending_push set (security_invoker = on);
grant select on public.products_pending_push to anon, authenticated;

-- SECURITY DEFINER writers (anon can call, but only with the shape we control).
create or replace function public.products_push_log_insert(
  p_cloudcart_id  bigint,
  p_status        public.push_status,
  p_dry_run       boolean,
  p_previous_text text,
  p_pushed_text   text,
  p_http_status   integer,
  p_error_message text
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
  insert into public.products_push_log
    (product_id, cloudcart_id, status, dry_run, previous_text, pushed_text, http_status, error_message)
  values
    (v_product_id, p_cloudcart_id, p_status, p_dry_run, p_previous_text, p_pushed_text, p_http_status, p_error_message)
  returning id into v_id;
  return v_id;
end;
$$;

-- After a successful PATCH, stamp products.cloudcart_pushed_at so the view
-- drops the row out of "pending".
create or replace function public.products_mark_pushed(
  p_cloudcart_id bigint
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.products
  set cloudcart_pushed_at = now()
  where cloudcart_id = p_cloudcart_id;
end;
$$;

-- After a revert, we want the row to reappear as "pending" (so re-pushing
-- the AI text becomes a deliberate act again). Clear the pushed timestamp.
create or replace function public.products_mark_reverted(
  p_cloudcart_id bigint
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.products
  set cloudcart_pushed_at = null
  where cloudcart_id = p_cloudcart_id;
end;
$$;

revoke all on function public.products_push_log_insert(bigint, public.push_status, boolean, text, text, integer, text) from public;
revoke all on function public.products_mark_pushed(bigint)   from public;
revoke all on function public.products_mark_reverted(bigint) from public;

grant execute on function public.products_push_log_insert(bigint, public.push_status, boolean, text, text, integer, text)
  to anon, authenticated;
grant execute on function public.products_mark_pushed(bigint)   to anon, authenticated;
grant execute on function public.products_mark_reverted(bigint) to anon, authenticated;
