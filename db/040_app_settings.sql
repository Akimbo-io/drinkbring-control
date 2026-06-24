-- DrinkBring Control: app_settings — a tiny key/value store for dashboard
-- settings that must be toggled from the UI (so they persist AND are readable by
-- the crons) instead of living in Vercel env, which needs a redeploy to change.
--
-- First use: blog_autonomous — whether the blog runs fully autonomously (the
-- cadence-driven generate→publish loop in lib/blog-autonomous). Default OFF:
-- turning it on is an explicit, OWNER-ONLY action from the /blog toggle. Real
-- publishing ALSO requires BLOG_PUBLISH_ENABLED=true (the existing env master
-- switch) — while that is off the autonomous loop runs in SIMULATION and writes
-- nothing to the live shop.
--
-- Idempotent: safe to re-run.

create table if not exists public.app_settings (
  key        text        primary key,
  value      jsonb       not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid        references auth.users (id) on delete set null
);

drop trigger if exists app_settings_touch_updated_at on public.app_settings;
create trigger app_settings_touch_updated_at
before update on public.app_settings
for each row execute function public.touch_updated_at();

alter table public.app_settings enable row level security;

-- Every logged-in user may READ settings: the /blog page shows the autonomous
-- state to the whole team. Only owners can CHANGE it (enforced in the route).
drop policy if exists app_settings_read_all on public.app_settings;
create policy app_settings_read_all
  on public.app_settings
  for select
  to authenticated
  using (true);

-- No insert/update/delete policy → direct client writes are denied. The toggle
-- route writes with the service-role client AFTER checking the caller is an
-- active owner, so a worker can never flip autonomous mode (same pattern as
-- member management in db/033).

-- Seed the autonomous flag OFF. Real publishing stays additionally gated by
-- BLOG_PUBLISH_ENABLED, so this row alone never makes anything go live.
insert into public.app_settings (key, value)
values ('blog_autonomous', '{"enabled": false}'::jsonb)
on conflict (key) do nothing;
