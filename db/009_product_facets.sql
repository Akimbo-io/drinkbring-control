-- DrinkBring Control: aggregate views for the catalog page.
--
-- `src/lib/products.ts:getProductFacets()` needs category/brand/availability
-- counts AND a description-completeness ratio. Without views, that would mean
-- streaming the whole products table to the Node server every page load — slow
-- and pointless. These views push the aggregation down into Postgres.
--
-- All views are SECURITY INVOKER so RLS on `products` still applies.

create or replace view public.product_category_counts as
select
  category as name,
  count(*)::bigint as count
from public.products
where category is not null and category <> ''
group by category
order by count desc, name;

create or replace view public.product_brand_counts as
select
  brand_name as name,
  count(*)::bigint as count
from public.products
where brand_name is not null and brand_name <> ''
group by brand_name
order by count desc, name;

create or replace view public.product_availability_counts as
select
  coalesce(availability, 'Unknown') as name,
  count(*)::bigint as count
from public.products
group by 1
order by count desc, name;

-- Description completeness: how many products already have AI-written copy.
-- Used by the dashboard progress bar AND by the enrichment job to find work.
create or replace view public.product_description_status as
select
  count(*)::bigint                                                     as total,
  count(*) filter (where description is not null and description <> '')::bigint
                                                                       as with_description,
  count(*) filter (where description is null or description = '')::bigint
                                                                       as without_description
from public.products;

alter view public.product_category_counts      set (security_invoker = on);
alter view public.product_brand_counts         set (security_invoker = on);
alter view public.product_availability_counts  set (security_invoker = on);
alter view public.product_description_status   set (security_invoker = on);

grant select on public.product_category_counts      to anon, authenticated;
grant select on public.product_brand_counts         to anon, authenticated;
grant select on public.product_availability_counts  to anon, authenticated;
grant select on public.product_description_status   to anon, authenticated;
