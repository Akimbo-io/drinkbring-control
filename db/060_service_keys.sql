-- Own keys for outside services (Настройки → Връзки), typed in by an owner.
--
-- A row holds a key ENCRYPTED by the server (src/lib/own-keys.ts). The secret that
-- opens it is a server setting, never in the database, so a copy or backup of the
-- database does not give anyone a working key. No row, or cipher = null, means
-- "use the key from the server settings".
--
-- Not in app_settings: every login may read that table (db/040).
--
-- Safe to run more than once. The code works without this table (it then always
-- uses the server keys), so the order with the deploy does not matter.

create table if not exists public.service_keys (
  service    text        primary key check (service ~ '^[a-z]+$'),
  cipher     text,                                -- null = no own key
  last4      text        check (length(last4) <= 4),
  extra      jsonb       not null default '{}'::jsonb,  -- not secret, e.g. the email sender
  updated_at timestamptz not null default now(),
  updated_by uuid        references auth.users (id) on delete set null
);

drop trigger if exists service_keys_touch_updated_at on public.service_keys;
create trigger service_keys_touch_updated_at
before update on public.service_keys
for each row execute function public.touch_updated_at();

-- Only the server. No policy on purpose: with row level security on and no policy,
-- a logged-in user sees nothing, and the grants are taken away as well.
alter table public.service_keys enable row level security;
revoke all on public.service_keys from public, anon, authenticated;
grant select, insert, update on public.service_keys to service_role;
