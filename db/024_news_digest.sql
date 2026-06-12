-- DrinkBring Control: news digest (bonus agent "Новинарски дайджест").
--
-- One row per day. The cron route fetches industry RSS feeds, Claude picks
-- the items worth Пламен's attention and writes Bulgarian summaries; the
-- result lands here and renders on /digest. Re-running the same day
-- replaces that day's digest (upsert on digest_date).

create table if not exists public.news_digests (
  id            bigserial primary key,
  digest_date   date        not null unique,
  -- 2-3 sentence "Накратко" lead written by the model.
  lead_md       text        not null,
  -- [{title_bg, summary_bg, category, source, url, published_at, lang}]
  items         jsonb       not null,
  -- per-feed fetch stats: [{id, name, fetched, error}]
  sources       jsonb       not null,
  items_scanned integer     not null default 0,
  model         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists news_digests_date_idx
  on public.news_digests (digest_date desc);

alter table public.news_digests enable row level security;

-- Public news summaries — nothing sensitive. The cron route runs with anon
-- creds and needs to read recent digests to dedupe already-shown links.
drop policy if exists news_digests_read_all on public.news_digests;
create policy news_digests_read_all
  on public.news_digests
  for select to anon, authenticated
  using (true);

-- SECURITY DEFINER upsert: handler runs with anon creds (cron) or a user
-- session (manual "Генерирай сега" button); neither has table write grants.
create or replace function public.news_digest_upsert(
  p_digest_date   date,
  p_lead_md       text,
  p_items         jsonb,
  p_sources       jsonb,
  p_items_scanned integer,
  p_model         text
) returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare v_id bigint;
begin
  insert into public.news_digests
    (digest_date, lead_md, items, sources, items_scanned, model)
  values
    (p_digest_date, p_lead_md, p_items, p_sources, p_items_scanned, p_model)
  on conflict (digest_date) do update set
    lead_md       = excluded.lead_md,
    items         = excluded.items,
    sources       = excluded.sources,
    items_scanned = excluded.items_scanned,
    model         = excluded.model,
    updated_at    = now()
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.news_digest_upsert(date, text, jsonb, jsonb, integer, text)
  from public;
grant execute on function public.news_digest_upsert(date, text, jsonb, jsonb, integer, text)
  to anon, authenticated;

-- ── pg_cron schedule (applied live in Supabase, NOT part of this migration) ──
-- A second daily job fires /api/cron/news-digest at 05:00 UTC (08:00 Sofia),
-- mirroring _daily_cron_fire (03:00 UTC) for the sync. Recorded here for
-- reference:
--
--   select cron.schedule(
--     'drinkbring-news-digest',
--     '0 5 * * *',
--     $job$ select public._news_digest_fire(); $job$
--   );
