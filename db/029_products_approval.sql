-- DrinkBring Control: persist operator approvals across the training→live boundary.
--
-- While CLOUDCART_PUSH_ENABLED=false, every "Одобри" in the review modal lands
-- as a dry_run row in products_push_log — but the product row itself keeps no
-- trace. Flipping live push on would therefore throw away all the review work
-- done in training mode: the same products would queue up for review again.
--
-- Stamp the approval on the product row instead:
--   approved_text -> the exact text the operator approved (incl. their manual
--                    edits), so what eventually goes live is what was reviewed —
--                    not whatever ai_description happens to hold by then
--   approved_at   -> when they approved; an approval older than ai_enriched_at
--                    is stale (the AI rewrote the text after the review) and
--                    the UI treats the row as unapproved again

alter table public.products
  add column if not exists approved_text text,
  add column if not exists approved_at   timestamptz;

comment on column public.products.approved_text is
  'Text the operator approved in the push-review modal (incl. manual edits). Stamped on every approve — live or training — so training-mode review work survives until CLOUDCART_PUSH_ENABLED is switched on.';
comment on column public.products.approved_at is
  'When the operator approved. NULL = not reviewed; older than ai_enriched_at = stale (AI re-enriched after the review).';

create index if not exists products_approved_at_idx
  on public.products (approved_at);

-- Expose the new columns through the pending-push view (appended at the end,
-- so create-or-replace is allowed). The pending predicate is unchanged —
-- approved rows STAY pending until a live push actually lands; the dashboard
-- just renders them as "Одобрено" and keeps them out of the review count.
create or replace view public.products_pending_push as
select
  p.id,
  p.url,
  p.name,
  p.cloudcart_id,
  p.ai_enriched_at,
  p.cloudcart_pushed_at,
  p.description       as shop_description,
  p.ai_description    as proposed_description,
  p.approved_text,
  p.approved_at
from public.products p
where p.ai_description is not null
  and p.ai_description <> ''
  and (
    p.cloudcart_pushed_at is null
    or p.cloudcart_pushed_at < p.ai_enriched_at
  );

alter view public.products_pending_push set (security_invoker = on);
grant select on public.products_pending_push to anon, authenticated;
