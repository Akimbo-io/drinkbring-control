-- DrinkBring Control: mark a product Discontinued from a CloudCart webhook.
--
-- product.deleted webhooks can't be handled via the upsert RPC because the
-- product is gone on their side — we can't re-fetch its attributes. So we
-- mark our row Discontinued (preserving ai_description and the rest) and
-- record the sync time.

create or replace function public.products_cloudcart_discontinue(
  p_cc_id bigint
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.products
  set availability       = 'Discontinued',
      cloudcart_synced_at = now()
  where cloudcart_id = p_cc_id;
end;
$$;

revoke all on function public.products_cloudcart_discontinue(bigint) from public;
grant execute on function public.products_cloudcart_discontinue(bigint)
  to anon, authenticated;
