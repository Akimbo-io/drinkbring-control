-- DrinkBring Control: credits + usage metering (db/036)
--
-- A single shared account balance. This is a one-tenant dashboard: every team
-- member (owner + workers) draws from the same pool, and each spend is still
-- attributed to whoever triggered it (auth.uid()), the same way activity_events
-- attributes actions.
--
-- Every billable AI action records ONE debit row in credit_ledger and decrements
-- credit_account.balance_credits. The owner tops the balance up manually. Reads
-- are open to all authenticated users; all writes go through SECURITY DEFINER
-- RPCs, mirroring activity_log() (db/033):
--
--   - credits_record_usage()  — debit. Stamps the actor (auth.uid(), or an
--                               explicit fallback for server-side deferred jobs).
--                               Callable by authenticated users and the service
--                               role (cron / background work = null actor).
--   - credits_topup()         — credit. OWNER-ONLY, verified inside the RPC, so
--                               a worker calling it gets a clean exception.
--
-- 1 credit = 0.01 EUR by app convention (see src/lib/credits/pricing.ts). The DB
-- stores only whole credits plus the raw USD/EUR cost snapshot for auditing; all
-- pricing math (FX, margin, rounding) lives in the app so it can be tuned without
-- a migration.
--
-- The balance is allowed to dip below zero: metering must always record what
-- actually happened (especially for system/cron spend, which cannot pop a
-- confirm dialog). Overspend is prevented ahead of time by the app's can_afford
-- check on interactive actions, not by the database.
--
-- Idempotent: safe to re-run.

-- ============================================================================
-- 1. credit_account — the single shared balance (one row, id = 1)
-- ============================================================================
create table if not exists public.credit_account (
  id              smallint    primary key default 1 check (id = 1),
  balance_credits bigint      not null default 0,
  updated_at      timestamptz not null default now()
);

alter table public.credit_account enable row level security;

drop policy if exists credit_account_read_all on public.credit_account;
create policy credit_account_read_all
  on public.credit_account
  for select
  to authenticated
  using (true);
-- No write policy: the balance only ever changes through the RPCs below.

-- ============================================================================
-- 2. credit_ledger — append-only history of every debit and top-up
-- ============================================================================
create table if not exists public.credit_ledger (
  id            bigserial   primary key,
  actor_user_id uuid        references auth.users (id) on delete set null, -- null = system/cron
  kind          text        not null check (kind in ('debit', 'topup', 'adjust')),
  action        text        not null,            -- 'blog.generate', 'blog.image', 'topup', …
  credits       bigint      not null,            -- absolute amount; direction implied by kind
  balance_after bigint      not null,            -- balance snapshot right after this entry
  raw_usd       numeric(10,4),                   -- provider cost snapshot (debits only)
  raw_eur       numeric(10,4),
  entity_type   text,                            -- 'blog_post', 'product', 'studio_job', …
  entity_id     text,
  entity_label  text,
  note          text,                            -- free text (top-up reason, adjustments)
  metadata      jsonb       not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);

create index if not exists credit_ledger_created_idx on public.credit_ledger (created_at desc);
create index if not exists credit_ledger_actor_idx   on public.credit_ledger (actor_user_id, created_at desc);
create index if not exists credit_ledger_action_idx  on public.credit_ledger (action, created_at desc);

alter table public.credit_ledger enable row level security;

drop policy if exists credit_ledger_read_all on public.credit_ledger;
create policy credit_ledger_read_all
  on public.credit_ledger
  for select
  to authenticated
  using (true);
-- Inserts go only through the RPCs. No direct insert policy.

-- ============================================================================
-- 3. Writer RPCs
-- ============================================================================

-- Debit: record one billable action and decrement the balance atomically.
-- SECURITY DEFINER so it can write past RLS, but it always stamps the actor as
-- coalesce(auth.uid(), p_actor_user_id): a logged-in caller's auth.uid() always
-- wins, so a client can never forge another user. p_actor_user_id is only
-- consulted when there is no session (a service-role / background call), which
-- lets a deferred job (e.g. the video pipeline finishing after the request
-- closed) attribute the spend to the worker who started it.
create or replace function public.credits_record_usage(
  p_action        text,
  p_credits       bigint,
  p_raw_usd       numeric default null,
  p_raw_eur       numeric default null,
  p_entity_type   text    default null,
  p_entity_id     text    default null,
  p_entity_label  text    default null,
  p_actor_user_id uuid    default null,
  p_metadata      jsonb   default '{}'::jsonb
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor   uuid;
  v_balance bigint;
begin
  if p_credits is null or p_credits < 0 then
    raise exception 'credits must be >= 0';
  end if;
  v_actor := coalesce(auth.uid(), p_actor_user_id);

  insert into public.credit_account (id, balance_credits)
  values (1, 0)
  on conflict (id) do nothing;

  update public.credit_account
     set balance_credits = balance_credits - p_credits,
         updated_at = now()
   where id = 1
   returning balance_credits into v_balance;

  insert into public.credit_ledger
    (actor_user_id, kind, action, credits, balance_after,
     raw_usd, raw_eur, entity_type, entity_id, entity_label, metadata)
  values
    (v_actor, 'debit', p_action, p_credits, v_balance,
     p_raw_usd, p_raw_eur, p_entity_type, p_entity_id, p_entity_label,
     coalesce(p_metadata, '{}'::jsonb));

  return v_balance;
end;
$$;

revoke all on function public.credits_record_usage(text, bigint, numeric, numeric, text, text, text, uuid, jsonb) from public;
grant execute on function public.credits_record_usage(text, bigint, numeric, numeric, text, text, text, uuid, jsonb)
  to authenticated, service_role;
-- Supabase default privileges auto-grant EXECUTE to anon at create time, which
-- the revoke-from-public above does NOT remove. This function mutates the shared
-- balance, so explicitly revoke anon (no legitimate anon caller: interactive
-- paths are authenticated, cron/system spend uses the service role).
revoke execute on function public.credits_record_usage(text, bigint, numeric, numeric, text, text, text, uuid, jsonb) from anon;

-- Top-up: OWNER-ONLY. Adds credits and records a 'topup' ledger row. The owner
-- check lives INSIDE the function, so it is safe to grant to all authenticated
-- users — a worker calling it gets a clean exception instead of a silent write.
create or replace function public.credits_topup(
  p_credits bigint,
  p_note    text default null
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance  bigint;
  v_is_owner boolean;
begin
  if p_credits is null or p_credits <= 0 then
    raise exception 'top-up amount must be > 0';
  end if;

  select (role = 'owner' and active) into v_is_owner
    from public.profiles
   where user_id = auth.uid();
  if not coalesce(v_is_owner, false) then
    raise exception 'only an active owner can top up credits';
  end if;

  insert into public.credit_account (id, balance_credits)
  values (1, 0)
  on conflict (id) do nothing;

  update public.credit_account
     set balance_credits = balance_credits + p_credits,
         updated_at = now()
   where id = 1
   returning balance_credits into v_balance;

  insert into public.credit_ledger
    (actor_user_id, kind, action, credits, balance_after, note)
  values
    (auth.uid(), 'topup', 'topup', p_credits, v_balance, p_note);

  return v_balance;
end;
$$;

revoke all on function public.credits_topup(bigint, text) from public;
grant execute on function public.credits_topup(bigint, text) to authenticated;
-- Same anon revoke as above. topup is owner-checked internally, but anon has no
-- business calling it either.
revoke execute on function public.credits_topup(bigint, text) from anon;

-- ============================================================================
-- 4. Seed an opening balance so the dashboard works the moment this lands
-- ============================================================================
-- 10,000 credits = €100. Enough to try every action (and one full catalog
-- enrich ≈ €73) before the owner tops up. Only fires on first install.
do $$
begin
  if not exists (select 1 from public.credit_account where id = 1) then
    insert into public.credit_account (id, balance_credits) values (1, 10000);
    insert into public.credit_ledger
      (actor_user_id, kind, action, credits, balance_after, note)
    values
      (null, 'topup', 'topup', 10000, 10000, 'Начален баланс');
  end if;
end $$;
