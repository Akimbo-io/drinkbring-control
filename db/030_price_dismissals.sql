-- DrinkBring Control: persisted dismissals for competitor price suggestions.
--
-- Audit fix: a bad (product, shop) match in the suggestion queue stayed there
-- forever — the worker re-reviewed the same wrong pair every day. "Отхвърли"
-- records the pair here; the suggestion engine then skips that shop for that
-- product and recomputes from the next credible competitor. Dismissed pairs
-- stay visible in a "Скрити предложения" section (nothing disappears
-- silently) and restoring simply deletes the row.
--
-- RLS posture mirrors price_push_log (db/023, post db/021): no PII here, so
-- anon/authenticated may SELECT; writes only via SECURITY DEFINER RPCs that
-- control the row shape and stamp auth.uid() for attribution.

create table if not exists public.price_suggestion_dismissals (
  id            bigserial   primary key,
  product_id    bigint      not null references public.products (id) on delete cascade,
  shop_id       text        not null references public.competitor_shops (id) on delete cascade,
  dismissed_at  timestamptz not null default now(),
  reason        text,
  dismissed_by  uuid        references auth.users (id) on delete set null,
  unique (product_id, shop_id)
);

create index if not exists price_suggestion_dismissals_date_idx
  on public.price_suggestion_dismissals (dismissed_at desc);

alter table public.price_suggestion_dismissals enable row level security;

drop policy if exists price_suggestion_dismissals_read_all on public.price_suggestion_dismissals;
create policy price_suggestion_dismissals_read_all
  on public.price_suggestion_dismissals
  for select to anon, authenticated using (true);

-- SECURITY DEFINER writer — anon/authenticated can call, but only with the
-- shape we control. Upsert: re-dismissing the same pair refreshes the
-- timestamp/reason instead of erroring. Stamps auth.uid() (same posture as
-- price_push_log_insert in db/023).
create or replace function public.price_suggestion_dismiss(
  p_product_id  bigint,
  p_shop_id     text,
  p_reason      text
) returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  insert into public.price_suggestion_dismissals (product_id, shop_id, reason, dismissed_by)
  values (p_product_id, p_shop_id, nullif(trim(p_reason), ''), auth.uid())
  on conflict (product_id, shop_id) do update
    set dismissed_at = now(),
        reason       = excluded.reason,
        dismissed_by = excluded.dismissed_by
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.price_suggestion_dismiss(bigint, text, text) from public;
grant execute on function public.price_suggestion_dismiss(bigint, text, text)
  to anon, authenticated;

-- Undo ("Върни"): deleting the row puts the pair back into the suggestion
-- engine on the next page load. Returns true when a row was removed.
create or replace function public.price_suggestion_restore(
  p_product_id  bigint,
  p_shop_id     text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.price_suggestion_dismissals
   where product_id = p_product_id
     and shop_id = p_shop_id;
  return found;
end;
$$;

revoke all on function public.price_suggestion_restore(bigint, text) from public;
grant execute on function public.price_suggestion_restore(bigint, text)
  to anon, authenticated;
