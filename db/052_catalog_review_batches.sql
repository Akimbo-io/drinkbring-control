-- DrinkBring Control: saved sheet-review batches ("Запази за Фрина").
--
-- The /catalog/review screen holds the whole working state (parsed rows + the
-- AI descriptions and generated slides the operator prepared) in the browser's
-- sessionStorage — tab-scoped, never on the server. That's the right lifetime
-- for a one-sitting review, but it means the operator can't prepare a batch and
-- hand it to Frina to approve later: close the tab and it's gone.
--
-- This table is the hand-off. The operator presses „Запази за Фрина" and the
-- entire ReviewState blob lands here as one row; Frina opens it from
-- /catalog/queue and works through the SAME review screen — regenerate text or
-- photos, or just approve/push. Every edit re-saves the blob, so her progress
-- (which rows are already created in the shop) survives too.
--
-- The generated images are already re-hosted to the public `media` bucket
-- (db/031), so the blob only carries their durable URLs — nothing binary lives
-- here, and Frina's browser loads the photos straight from Storage.

create table if not exists public.catalog_review_batches (
  id         uuid        primary key default gen_random_uuid(),
  -- Operator-set card title Frina sees in the list (defaults to the file name).
  title      text        not null,
  -- Source sheet file name, kept for reference.
  file_name  text,
  -- Optional note the operator leaves for Frina ("вината са проверени, качи ги").
  note       text,
  -- The entire ReviewState (rows + column mapping + fileName). Re-saved on every
  -- edit, exactly like the sessionStorage copy it replaces.
  state      jsonb       not null,
  -- Derived from `state` by the trigger below so the list + the sidebar badge
  -- never have to read the (large) blob. total = rows in the batch, done = rows
  -- already created in the shop, remaining = total - done.
  total_count     int    not null default 0,
  done_count      int    not null default 0,
  remaining_count int    not null default 0,
  created_by uuid        references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists catalog_review_batches_created_idx
  on public.catalog_review_batches (created_at desc);

-- Keep the counters in lock-step with the blob so writers only ever set `state`.
-- One source of truth beats maintaining the same arithmetic in two API routes.
create or replace function public.catalog_review_batch_counts()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_total int;
  v_done  int;
begin
  v_total := coalesce(jsonb_array_length(new.state -> 'rows'), 0);
  select count(*) into v_done
  from jsonb_array_elements(coalesce(new.state -> 'rows', '[]'::jsonb)) e
  where e ->> 'status' = 'created';
  new.total_count     := v_total;
  new.done_count      := v_done;
  new.remaining_count := greatest(v_total - v_done, 0);
  return new;
end;
$$;

drop trigger if exists catalog_review_batch_counts_biu on public.catalog_review_batches;
create trigger catalog_review_batch_counts_biu
before insert or update on public.catalog_review_batches
for each row execute function public.catalog_review_batch_counts();

-- touch_updated_at() already exists (db/033) — keep updated_at fresh on edits.
drop trigger if exists catalog_review_batches_touch_updated_at on public.catalog_review_batches;
create trigger catalog_review_batches_touch_updated_at
before update on public.catalog_review_batches
for each row execute function public.touch_updated_at();

alter table public.catalog_review_batches enable row level security;

-- Every logged-in staff member may read the queue (the dashboard is auth-gated
-- and everyone on it is trusted staff — same posture as products_pending_push).
-- No insert/update/delete policy: all writes go through the service-role client
-- in the API routes, so a browser can never forge or tamper with a batch.
drop policy if exists catalog_review_batches_read_all on public.catalog_review_batches;
create policy catalog_review_batches_read_all
  on public.catalog_review_batches
  for select
  to authenticated
  using (true);

grant select on public.catalog_review_batches to authenticated;
