-- DrinkBring Control: distinguish a WRONG MATCH from a plain price-skip.
--
-- db/030 gave us price_suggestion_dismissals: a (product, shop) pair the
-- operator told the SUGGESTION engine to skip (intentional higher price,
-- different volume, ...). That offer still counted in the displayed market
-- stats (lowest / avg / rank / trend / KPI ribbon) and the matcher happily
-- kept re-linking it every night.
--
-- "Грешно съвпадение" (wrong match) is a stronger statement: this competitor
-- listing is NOT the same product as ours. It must be scrubbed from the WHOLE
-- comparison (display AND suggestions), the bad link on competitor_products_raw
-- cleared, and the matcher must never re-link that (shop, product) pair again.
--
-- Modeled as a `kind` on the SAME table: the granularity is identical (one row
-- per product+shop), and it reuses the existing restore RPC ("Върни") and the
-- "Скрити предложения" UI. RLS posture is unchanged from db/030 (anon/auth may
-- SELECT; writes only via SECURITY DEFINER RPCs that stamp auth.uid()).

alter table public.price_suggestion_dismissals
  add column if not exists kind text not null default 'skip';

-- Allowed values, added idempotently (the column may already exist).
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'price_suggestion_dismissals_kind_chk'
  ) then
    alter table public.price_suggestion_dismissals
      add constraint price_suggestion_dismissals_kind_chk
      check (kind in ('skip', 'wrong_match'));
  end if;
end $$;

-- Skip-dismiss RPC (db/030), now stamping kind='skip' explicitly so a pair
-- previously rejected as a wrong match downgrades cleanly if re-skipped.
-- Last action wins.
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
  insert into public.price_suggestion_dismissals (product_id, shop_id, reason, kind, dismissed_by)
  values (p_product_id, p_shop_id, nullif(trim(p_reason), ''), 'skip', auth.uid())
  on conflict (product_id, shop_id) do update
    set dismissed_at = now(),
        reason       = excluded.reason,
        kind         = 'skip',
        dismissed_by = excluded.dismissed_by
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.price_suggestion_dismiss(bigint, text, text) from public;
grant execute on function public.price_suggestion_dismiss(bigint, text, text)
  to anon, authenticated;

-- Mark a (product, shop) pair as a WRONG MATCH:
--   1. record/refresh the rejection with kind='wrong_match'
--   2. clear the bad link on every raw row that pointed this shop's listing at
--      our product, so the "X of Y matched" diagnostics stay honest and the
--      daily matcher re-evaluates those rows from scratch.
-- The matcher reads kind='wrong_match' and refuses to re-link the pair, so the
-- cleared raw rows stay unmatched until the operator restores it ("Върни").
create or replace function public.competitor_match_reject(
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
  insert into public.price_suggestion_dismissals (product_id, shop_id, reason, kind, dismissed_by)
  values (p_product_id, p_shop_id, nullif(trim(p_reason), ''), 'wrong_match', auth.uid())
  on conflict (product_id, shop_id) do update
    set dismissed_at = now(),
        reason       = excluded.reason,
        kind         = 'wrong_match',
        dismissed_by = excluded.dismissed_by
  returning id into v_id;

  update public.competitor_products_raw
     set matched_product_id = null,
         match_confidence   = null,
         matched_at         = null
   where shop_id = p_shop_id
     and matched_product_id = p_product_id;

  return v_id;
end;
$$;

revoke all on function public.competitor_match_reject(bigint, text, text) from public;
grant execute on function public.competitor_match_reject(bigint, text, text)
  to anon, authenticated;

-- Note: price_suggestion_restore (db/030) already deletes the row regardless of
-- kind, which is the correct "Върни" for a wrong match too — once the rejection
-- is gone the matcher may re-link the pair on its next run.
