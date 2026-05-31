-- Fixes from Supabase security advisor on 2026-05-30.
--
-- 1. competitor_prices_latest defaulted to SECURITY DEFINER, which would let it
--    bypass RLS by running as the view owner. We want it to run as the
--    QUERYING user so the underlying tables' RLS policies apply.
--
-- 2. touch_updated_at's search_path was mutable, which (in theory) lets a
--    caller put a malicious schema higher in the path at call time. Pinning
--    search_path = '' forces every name inside the function to be schema-
--    qualified (we only use built-ins like `now()` so this is safe).

alter view public.competitor_prices_latest set (security_invoker = on);

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
