-- DrinkBring Control: log every CloudCart webhook we receive.
--
-- Two reasons:
--   1. Debug — CloudCart's public docs don't fully describe webhook payload
--      shapes; we want to inspect what arrives before trusting it.
--   2. Audit — if a product on the shop reflects a change we didn't apply,
--      we need to see whether we ever got the notification.
--
-- The handler at /api/cloudcart/webhook inserts here BEFORE dispatching, so
-- even if the dispatch crashes we still have the raw payload.

create table if not exists public.cloudcart_webhook_events (
  id           bigserial primary key,
  event        text        not null,        -- e.g. "product.updated"
  cc_id        text,                        -- subject's CloudCart id when extractable
  payload      jsonb       not null,        -- raw body
  signature_ok boolean     not null,        -- did the secret header match?
  processed    boolean     not null default false,
  process_error text,
  received_at  timestamptz not null default now(),
  processed_at timestamptz
);

create index if not exists cloudcart_webhook_events_event_idx
  on public.cloudcart_webhook_events (event, received_at desc);
create index if not exists cloudcart_webhook_events_processed_idx
  on public.cloudcart_webhook_events (processed, received_at desc);
create index if not exists cloudcart_webhook_events_cc_id_idx
  on public.cloudcart_webhook_events (cc_id);

alter table public.cloudcart_webhook_events enable row level security;

drop policy if exists cloudcart_webhook_events_read_all
  on public.cloudcart_webhook_events;
create policy cloudcart_webhook_events_read_all
  on public.cloudcart_webhook_events
  for select to anon, authenticated
  using (true);

-- SECURITY DEFINER insert: handler runs with anon creds.
create or replace function public.cloudcart_webhook_log(
  p_event        text,
  p_cc_id        text,
  p_payload      jsonb,
  p_signature_ok boolean
) returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare v_id bigint;
begin
  insert into public.cloudcart_webhook_events
    (event, cc_id, payload, signature_ok)
  values (p_event, p_cc_id, p_payload, p_signature_ok)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.cloudcart_webhook_mark_processed(
  p_id    bigint,
  p_error text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.cloudcart_webhook_events
  set processed     = (p_error is null),
      process_error = p_error,
      processed_at  = now()
  where id = p_id;
end;
$$;

revoke all on function public.cloudcart_webhook_log(text, text, jsonb, boolean) from public;
revoke all on function public.cloudcart_webhook_mark_processed(bigint, text) from public;
grant execute on function public.cloudcart_webhook_log(text, text, jsonb, boolean) to anon, authenticated;
grant execute on function public.cloudcart_webhook_mark_processed(bigint, text) to anon, authenticated;
