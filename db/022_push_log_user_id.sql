-- DrinkBring Control: record WHO pushed in the AI-description audit log.
--
-- products_push_log has a user_id column (db/017) that products_push_log_insert
-- never populated. Now that the dashboard uses real Supabase auth, the push
-- routes call this RPC with the operator's session, so auth.uid() inside the
-- function resolves to the logged-in user. auth.uid() reads the request JWT
-- claims and works regardless of SECURITY DEFINER.
--
-- Identical signature to db/017 → plain create-or-replace, no drop, and the
-- existing grants/revokes carry over unchanged.

create or replace function public.products_push_log_insert(
  p_cloudcart_id  bigint,
  p_status        public.push_status,
  p_dry_run       boolean,
  p_previous_text text,
  p_pushed_text   text,
  p_http_status   integer,
  p_error_message text
) returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product_id bigint;
  v_id bigint;
begin
  select id into v_product_id from public.products where cloudcart_id = p_cloudcart_id;
  insert into public.products_push_log
    (product_id, cloudcart_id, status, dry_run, previous_text, pushed_text, http_status, error_message, user_id)
  values
    (v_product_id, p_cloudcart_id, p_status, p_dry_run, p_previous_text, p_pushed_text, p_http_status, p_error_message, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
