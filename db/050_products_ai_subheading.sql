-- DrinkBring Control: AI subheading (CloudCart short_description) alongside
-- the AI description.
--
-- Every live product's storefront page shows a subheading right under the
-- title (CloudCart `short_description`); the whole catalog follows one
-- convention — category word + Cyrillic name + volume + ABV. The AI copy call
-- now produces it together with the description; these columns mirror the pair:
--   ai_subheading       — latest AI-generated subheading (plain text, one line)
--   approved_subheading — what the operator approved at push time (parity with
--                         approved_text, db/029)
--
-- The save RPC gains a third argument. Postgres treats the new signature as a
-- different function, so the old 2-arg one is dropped explicitly (its grants
-- die with it). Callers passing only (p_url, p_text) still resolve here via
-- the DEFAULT, so the currently-deployed code keeps working after this runs.

alter table public.products
  add column if not exists ai_subheading text,
  add column if not exists approved_subheading text;

drop function if exists public.products_save_ai_description(text, text);

create or replace function public.products_save_ai_description(
  p_url        text,
  p_text       text,
  p_subheading text default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.products
  set ai_description = p_text,
      ai_subheading  = p_subheading,
      ai_enriched_at = now()
  where url = p_url;
end;
$$;

-- Grants per db/045: dashboard routes run authenticated; no anon mutation.
revoke all on function public.products_save_ai_description(text, text, text) from public, anon;
grant execute on function public.products_save_ai_description(text, text, text)
  to authenticated, service_role;
