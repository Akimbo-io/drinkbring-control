-- DrinkBring Control: typo-tolerant fuzzy search over raw competitor offers.
--
-- The /catalog competitor price lookup matched with exact substring ILIKE, so a
-- misspelling ("Maccalan") found nothing real. pg_trgm trigram similarity makes
-- the search forgiving of typos.
--
-- We use STRICT word similarity (word-boundary anchored), not plain
-- word_similarity: the loose variant over-credits substring overlap, so
-- "maccalan" scored "Clan MacGregor" / "Machos" ~0.5 and buried the real
-- Macallan under cheap noise. strict_word_similarity('maccalan', name) is 0.5
-- for real Macallan but <=0.33 for those, so a 0.4 gate cleanly separates them.

create extension if not exists pg_trgm with schema extensions;

-- GIN trigram index accelerates the %>> / <<% strict-word-similarity operators.
create index if not exists competitor_products_raw_name_trgm
  on public.competitor_products_raw using gin (name extensions.gin_trgm_ops);

-- Fuzzy search RPC. p_q = normalized typed query (distinctive tokens), p_q2 =
-- its cyrillic->latin alias-expanded form ("" when identical). Returns offers
-- whose name is within the strict-word-similarity threshold of either, plus the
-- similarity for reference. security invoker: runs as the caller, honoring the
-- raw table's RLS read policy.
create or replace function public.competitor_offers_search(
  p_q         text,
  p_q2        text,
  p_since     timestamptz,
  p_limit     int,
  p_threshold real
)
returns table (
  id         bigint,
  name       text,
  brand      text,
  price      numeric,
  currency   text,
  volume_ml  integer,
  in_stock   boolean,
  url        text,
  image      text,
  shop_id    text,
  shop_name  text,
  scraped_at timestamptz,
  sim        real
)
language plpgsql
stable
security invoker
set search_path = public, extensions
as $$
begin
  -- The %>> operator gates on this threshold; lower = more forgiving of typos.
  perform set_config('pg_trgm.strict_word_similarity_threshold', p_threshold::text, true);
  return query
    select
      r.id, r.name, r.brand, r.price, r.currency, r.volume_ml, r.in_stock,
      r.url, r.image, r.shop_id, s.name as shop_name, r.scraped_at,
      greatest(
        strict_word_similarity(p_q, r.name),
        case when p_q2 <> '' then strict_word_similarity(p_q2, r.name) else 0::real end
      ) as sim
    from public.competitor_products_raw r
    left join public.competitor_shops s on s.id = r.shop_id
    where r.scraped_at >= p_since
      and (r.name %>> p_q or (p_q2 <> '' and r.name %>> p_q2))
    order by sim desc
    limit p_limit;
end;
$$;

revoke all on function public.competitor_offers_search(text, text, timestamptz, int, real) from public;
grant execute on function public.competitor_offers_search(text, text, timestamptz, int, real) to anon, authenticated;
