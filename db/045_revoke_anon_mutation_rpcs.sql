-- DrinkBring Control: revoke the public anon key's write access to the pricing
-- mirror and every other SECURITY DEFINER mutation RPC, and lock the system-only
-- RPCs down to service_role.
--
-- PHASE 2 of the anon-lockdown (Phase 1 = db/044). Closes the finding that ANY
-- visitor holding the public NEXT_PUBLIC_SUPABASE_ANON_KEY (it ships in the
-- browser bundle) can POST /rest/v1/rpc/<fn> and, because these functions are
-- SECURITY DEFINER (RLS-bypassing), rewrite every product's name/price/
-- availability/description, poison competitor_prices that pricing decisions read,
-- mark products discontinued, or forge cron/activity audit rows — all
-- unauthenticated.
--
-- ┌─────────────────────────────────────────────────────────────────────────┐
-- │ DEPLOY ORDER — APPLY THIS MIGRATION *AFTER* THE CODE IS LIVE.            │
-- │                                                                          │
-- │ The prod nightly cron and the CloudCart webhook write through these RPCs │
-- │ with NO user session, so today they authenticate as `anon`. Revoking     │
-- │ anon BEFORE the code that moves those system paths onto the service-role │
-- │ client (src/lib/supabase/system.ts) would break the nightly sync.        │
-- │                                                                          │
-- │ 1. Deploy the branch (system writes now use the service-role client;     │
-- │    a no-op while anon still has EXECUTE).                                 │
-- │ 2. Confirm SUPABASE_SERVICE_ROLE_KEY is set in Vercel prod — proof: the  │
-- │    Настройки → Екип members list populates (it reads via that key).       │
-- │ 3. Let one 03:00 sync-all run and confirm cron_runs got a fresh row.     │
-- │ 4. THEN apply this migration.                                            │
-- │                                                                          │
-- │ CLI SCRIPTS that write (sync-cloudcart, match-competitors, scrape-       │
-- │ competitors) now prefer SUPABASE_SERVICE_ROLE_KEY — run them with it.    │
-- └─────────────────────────────────────────────────────────────────────────┘
--
-- Privilege model. Postgres grants are ADDITIVE, and some of these functions also
-- carry a PUBLIC EXECUTE grant (proacl `=X/postgres` — the background_jobs_* trio
-- here, like the _fire trio in db/044), so a bare `revoke ... from anon` would
-- leave anon EXECUTE via the PUBLIC floor. So every statement below revokes from
-- PUBLIC and anon, then GRANTs EXECUTE back to exactly the roles that should have
-- it. This is correct whether or not a PUBLIC grant was present.
--
--   * USER-CALLABLE RPCs  → keep `authenticated` (logged-in dashboard users
--                           legitimately call them: price commit, description
--                           approval, dismiss, job tracking, the Обнови refresh)
--                           and `service_role`.
--   * SYSTEM-ONLY RPCs    → NO dashboard user path exists (only cron/webhook via
--                           the service-role client, or CLI with the service
--                           key), so ALSO revoke `authenticated` — otherwise a
--                           logged-in worker could POST /rest/v1/rpc/... directly
--                           and forge competitor prices or rewrite the mirror.

-- ── SYSTEM-ONLY: service_role only ─────────────────────────────────────────
-- Pricing mirror + catalog writes (nightly sync / CloudCart webhook)
revoke execute on function public.products_cloudcart_upsert(jsonb)          from public, anon, authenticated;
grant  execute on function public.products_cloudcart_upsert(jsonb)          to service_role;
revoke execute on function public.products_cloudcart_discontinue(bigint)    from public, anon, authenticated;
grant  execute on function public.products_cloudcart_discontinue(bigint)    to service_role;
revoke execute on function public.products_discounts_record(jsonb)          from public, anon, authenticated;
grant  execute on function public.products_discounts_record(jsonb)          to service_role;
-- Competitor pipeline (scrape / match crons + CLI)
revoke execute on function public.competitor_prices_record(jsonb)                               from public, anon, authenticated;
grant  execute on function public.competitor_prices_record(jsonb)                               to service_role;
revoke execute on function public.competitor_products_raw_upsert(jsonb)                         from public, anon, authenticated;
grant  execute on function public.competitor_products_raw_upsert(jsonb)                         to service_role;
revoke execute on function public.competitor_products_raw_mark_matched(bigint, bigint, numeric) from public, anon, authenticated;
grant  execute on function public.competitor_products_raw_mark_matched(bigint, bigint, numeric) to service_role;
-- Digest + webhook bookkeeping
revoke execute on function public.news_digest_upsert(date, text, jsonb, jsonb, integer, text) from public, anon, authenticated;
grant  execute on function public.news_digest_upsert(date, text, jsonb, jsonb, integer, text) to service_role;
revoke execute on function public.cloudcart_webhook_log(text, text, jsonb, boolean)           from public, anon, authenticated;
grant  execute on function public.cloudcart_webhook_log(text, text, jsonb, boolean)           to service_role;
revoke execute on function public.cloudcart_webhook_mark_processed(bigint, text)              from public, anon, authenticated;
grant  execute on function public.cloudcart_webhook_mark_processed(bigint, text)              to service_role;

-- ── USER-CALLABLE: keep authenticated + service_role ───────────────────────
-- Price / description push (authenticated dashboard actions)
revoke execute on function public.products_save_ai_description(text, text) from public, anon;
grant  execute on function public.products_save_ai_description(text, text) to authenticated, service_role;
revoke execute on function public.products_mark_pushed(bigint)             from public, anon;
grant  execute on function public.products_mark_pushed(bigint)             to authenticated, service_role;
revoke execute on function public.products_mark_reverted(bigint)           from public, anon;
grant  execute on function public.products_mark_reverted(bigint)           to authenticated, service_role;
revoke execute on function public.price_push_log_insert(bigint, bigint, push_status, boolean, numeric, numeric, numeric, integer, text) from public, anon;
grant  execute on function public.price_push_log_insert(bigint, bigint, push_status, boolean, numeric, numeric, numeric, integer, text) to authenticated, service_role;
revoke execute on function public.products_push_log_insert(bigint, push_status, boolean, text, text, integer, text) from public, anon;
grant  execute on function public.products_push_log_insert(bigint, push_status, boolean, text, text, integer, text) to authenticated, service_role;
-- Competitor review actions (authenticated UI)
revoke execute on function public.competitor_match_reject(bigint, text, text) from public, anon;
grant  execute on function public.competitor_match_reject(bigint, text, text) to authenticated, service_role;
revoke execute on function public.price_suggestion_dismiss(bigint, text, text) from public, anon;
grant  execute on function public.price_suggestion_dismiss(bigint, text, text) to authenticated, service_role;
revoke execute on function public.price_suggestion_restore(bigint, text)       from public, anon;
grant  execute on function public.price_suggestion_restore(bigint, text)       to authenticated, service_role;
-- Activity log (a user's own action, attributed to auth.uid()) + cron bookkeeping
-- (cron_run_* is also called by the authenticated Обнови refresh)
revoke execute on function public.activity_log(text, text, text, text, text, text, text, text, text, text, jsonb) from public, anon;
grant  execute on function public.activity_log(text, text, text, text, text, text, text, text, text, text, jsonb) to authenticated, service_role;
revoke execute on function public.cron_run_log(timestamptz, timestamptz, integer, boolean, jsonb)  from public, anon;
grant  execute on function public.cron_run_log(timestamptz, timestamptz, integer, boolean, jsonb)  to authenticated, service_role;
revoke execute on function public.cron_run_update(bigint, timestamptz, integer, boolean, jsonb)     from public, anon;
grant  execute on function public.cron_run_update(bigint, timestamptz, integer, boolean, jsonb)     to authenticated, service_role;
-- Background + studio job tracking (started/finished/swept from authenticated
-- routes AND the cron; these three carry a PUBLIC grant, hence revoke from public)
revoke execute on function public.background_jobs_start(text, text, text, jsonb, text, text)          from public, anon;
grant  execute on function public.background_jobs_start(text, text, text, jsonb, text, text)          to authenticated, service_role;
revoke execute on function public.background_jobs_finish(text, background_job_status, jsonb, text, text) from public, anon;
grant  execute on function public.background_jobs_finish(text, background_job_status, jsonb, text, text) to authenticated, service_role;
revoke execute on function public.background_jobs_sweep_stale()                                        from public, anon;
grant  execute on function public.background_jobs_sweep_stale()                                        to authenticated, service_role;
revoke execute on function public.studio_jobs_start(text, text, text, integer)                         from public, anon;
grant  execute on function public.studio_jobs_start(text, text, text, integer)                         to authenticated, service_role;
revoke execute on function public.studio_jobs_finish(text, studio_job_status, text, text, numeric, text, jsonb) from public, anon;
grant  execute on function public.studio_jobs_finish(text, studio_job_status, text, text, numeric, text, jsonb) to authenticated, service_role;
revoke execute on function public.studio_jobs_sweep_stale()                                            from public, anon;
grant  execute on function public.studio_jobs_sweep_stale()                                            to authenticated, service_role;

-- Verify anon has NO execute left on any of these (must return zero rows):
--   select p.proname
--   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--   where n.nspname='public' and p.prosecdef
--     and has_function_privilege('anon', p.oid, 'EXECUTE')
--     and p.proname not in ('handle_new_user');  -- trigger fn, not REST-exposed
--
-- And that authenticated LOST the system-only ones (must return zero rows):
--   select unnest(array['products_cloudcart_upsert','competitor_prices_record',
--     'products_cloudcart_discontinue','products_discounts_record',
--     'competitor_products_raw_upsert','competitor_products_raw_mark_matched',
--     'news_digest_upsert','cloudcart_webhook_log','cloudcart_webhook_mark_processed']) as fn
--   where has_function_privilege('authenticated', ('public.'||fn)::regprocedure, 'EXECUTE');
