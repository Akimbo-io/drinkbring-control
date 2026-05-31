-- DrinkBring Control: track AI-rewritten product descriptions.
--
-- The 492 products imported from drinkbring.com all have a `description` column
-- populated, but it's short marketing copy ("Купи СЕГА на ТОП цена!"). The
-- engagement promise to Frina is *expert dégustation-quality copy*. We keep the
-- scrape's original `description` for reference and write the AI's version to a
-- separate column so the dashboard can show real progress and Frina can A/B
-- the two strings.

alter table public.products
  add column if not exists ai_description  text,
  add column if not exists ai_enriched_at  timestamptz;

create index if not exists products_ai_enriched_idx
  on public.products (ai_enriched_at);

-- Rebuild the status view: "готови" = AI has rewritten copy.
-- (Migration 009's view counted any description; that's not the question we
-- actually want to answer on the dashboard.)
create or replace view public.product_description_status as
select
  count(*)::bigint                                                              as total,
  count(*) filter (where ai_description is not null and ai_description <> '')::bigint
                                                                                as with_description,
  count(*) filter (where ai_description is null or ai_description = '')::bigint
                                                                                as without_description
from public.products;

alter view public.product_description_status set (security_invoker = on);
grant select on public.product_description_status to anon, authenticated;
