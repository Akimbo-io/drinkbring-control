-- DrinkBring Control: stop the public anon key from reading sensitive tables.
--
-- db/005, db/006 and db/015 shipped `for select to anon, authenticated using (true)`
-- on tables holding PII (export_leads: company/contact/email/phone/value_eur;
-- mail_messages: inbox bodies + AI summaries) and raw webhook payloads
-- (cloudcart_webhook_events). Because the dashboard ships
-- NEXT_PUBLIC_SUPABASE_ANON_KEY to the browser, anyone with that key + the
-- project URL could read these tables directly.
--
-- These tables are only ever read SERVER-SIDE. We drop the anon/authenticated
-- SELECT policy entirely; with RLS still enabled and no SELECT policy, the only
-- reader is the service-role client (src/lib/supabase/admin.ts), which bypasses
-- RLS. The SECURITY DEFINER write RPCs (cloudcart_webhook_log, etc.) run as the
-- definer and are unaffected.
--
-- ROLLOUT ORDER: deploy the app code that reads these via the service-role
-- client BEFORE applying this migration. If applied first, /export and /mail
-- read empty until the new code is live (they fail closed — no crash).
-- When real auth lands, add an `authenticated`-scoped policy here if you prefer
-- direct client reads over the service-role path.

drop policy if exists export_leads_read_all            on public.export_leads;
drop policy if exists mail_messages_read_all            on public.mail_messages;
drop policy if exists cloudcart_webhook_events_read_all on public.cloudcart_webhook_events;
