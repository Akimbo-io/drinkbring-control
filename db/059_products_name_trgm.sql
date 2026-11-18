-- Trigram GIN index on products.name.
--
-- Accelerates fuzzy name matching of competitor offers against our own catalog.
-- The competitor gap analysis (and the matcher generally) run
-- strict_word_similarity(name, ...) lookups against public.products; without a
-- trigram index those are sequential scans and time out at scale. Mirrors the
-- competitor_products_raw_name_trgm index from db/051 for the other side.
--
-- Applied live to prod 2026-07-15 (still present on 2026-11-18, checked in pg_indexes),
-- so this file is a record: running it again is a no-op. Written as 052 in July;
-- renumbered to 059 because 052 went to catalog_review_batches in the meantime.

create extension if not exists pg_trgm with schema extensions;

create index if not exists products_name_trgm
  on public.products using gin (name extensions.gin_trgm_ops);
