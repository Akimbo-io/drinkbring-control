-- DrinkBring Control: write-back RPC for the AI catalog enrichment job.
--
-- /api/catalog/enrich runs server-side with the anon key. Instead of granting
-- anon a generic UPDATE on products (which would let anyone edit prices,
-- availability, etc.), this SECURITY DEFINER function only touches the two AI
-- columns by url. The shape is locked.
--
-- NOTE: for production, this should be gated on an authenticated role. Today
-- the dashboard runs on `dl_demo=1`; the next step (Supabase Auth) tightens it.

create or replace function public.products_save_ai_description(
  p_url  text,
  p_text text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.products
  set ai_description = p_text,
      ai_enriched_at = now()
  where url = p_url;
end;
$$;

revoke all on function public.products_save_ai_description(text, text) from public;
grant execute on function public.products_save_ai_description(text, text)
  to anon, authenticated;
