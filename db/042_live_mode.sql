-- DrinkBring Control: live_mode — the single master test/live switch.
--
-- When value = {"enabled": true} the dashboard's APPROVED actions write to the
-- real shop: blog publish, social publish, and CloudCart price/product push.
-- When false (the default) every one of those simulates and writes nothing live.
-- This one row replaces the per-surface env flags BLOG_PUBLISH_ENABLED /
-- SOCIAL_PUBLISH_ENABLED / CLOUDCART_PUSH_ENABLED, so going live no longer needs
-- a Vercel redeploy.
--
-- Flipped OWNER-ONLY from Настройки (enforced in /api/settings/live-mode); the
-- toggle writes with the service-role client after the role check, same pattern
-- as blog_autonomous (db/040) and member management (db/033). Reads use the
-- admin client so the crons (no user session) can read it too.
--
-- Depends on public.app_settings (db/040). Idempotent: safe to re-run. Seeds OFF
-- so applying this migration enables nothing — the shop stays in test mode until
-- an owner explicitly flips the switch.

insert into public.app_settings (key, value)
values ('live_mode', '{"enabled": false}'::jsonb)
on conflict (key) do nothing;
