-- DrinkBring Control: revoke the public anon key's write access to the pricing
-- mirror and every other SECURITY DEFINER mutation RPC.
--
-- PHASE 2 of the anon-lockdown (Phase 1 = db/044). Closes the finding that ANY
-- visitor holding the public NEXT_PUBLIC_SUPABASE_ANON_KEY (it ships in the
-- browser bundle) can POST /rest/v1/rpc/<fn> and, because these functions are
-- SECURITY DEFINER (RLS-bypassing), rewrite every product's name/price/
-- availability/description, poison competitor_prices that pricing decisions read,
-- mark products discontinued, or forge cron/activity audit rows — all
-- unauthenticated. db/036 already did exactly this for the two credits RPCs; this
-- extends the same REVOKE to the rest.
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
-- │    Настройки → Екип members list populates (it reads via that key). If    │
-- │    it is ABSENT, set it before continuing, or the system client falls     │
-- │    back to anon and this migration breaks cron.                          │
-- │ 3. Let one 03:00 sync-all run and confirm cron_runs got a fresh row.     │
-- │ 4. THEN apply this migration.                                            │
-- │                                                                          │
-- │ CLI SCRIPTS: scripts/*.mjs that write via NEXT_PUBLIC_SUPABASE_ANON_KEY  │
-- │ (sync-cloudcart, match-competitors, ...) must run with                   │
-- │ SUPABASE_SERVICE_ROLE_KEY after this. They now prefer it automatically   │
-- │ (see the SB_KEY selection in those scripts); just make sure it is in the │
-- │ .env you run them with.                                                  │
-- └─────────────────────────────────────────────────────────────────────────┘
--
-- We keep `authenticated` (logged-in dashboard users legitimately call the
-- UI-driven RPCs: price commit, description approval, dismiss) and `service_role`
-- (the system paths + CLI). Only `anon` loses access. The SECURITY DEFINER body
-- still runs as the owner; this only controls who may INVOKE it.

-- Pricing mirror + catalog writes
revoke execute on function public.products_cloudcart_upsert(jsonb)                                  from anon;
revoke execute on function public.products_cloudcart_discontinue(bigint)                            from anon;
revoke execute on function public.products_save_ai_description(text, text)                          from anon;
revoke execute on function public.products_discounts_record(jsonb)                                  from anon;
revoke execute on function public.products_mark_pushed(bigint)                                      from anon;
revoke execute on function public.products_mark_reverted(bigint)                                    from anon;

-- Competitor pipeline (the data pricing suggestions are computed from)
revoke execute on function public.competitor_prices_record(jsonb)                                   from anon;
revoke execute on function public.competitor_products_raw_upsert(jsonb)                             from anon;
revoke execute on function public.competitor_products_raw_mark_matched(bigint, bigint, numeric)     from anon;
revoke execute on function public.competitor_match_reject(bigint, text, text)                       from anon;
revoke execute on function public.price_suggestion_dismiss(bigint, text, text)                      from anon;
revoke execute on function public.price_suggestion_restore(bigint, text)                            from anon;

-- Push audit logs
revoke execute on function public.price_push_log_insert(bigint, bigint, push_status, boolean, numeric, numeric, numeric, integer, text) from anon;
revoke execute on function public.products_push_log_insert(bigint, push_status, boolean, text, text, integer, text) from anon;

-- CloudCart webhook (self-authenticating endpoint, no user session)
revoke execute on function public.cloudcart_webhook_log(text, text, jsonb, boolean)                 from anon;
revoke execute on function public.cloudcart_webhook_mark_processed(bigint, text)                    from anon;

-- Cron + activity bookkeeping (system writes)
revoke execute on function public.cron_run_log(timestamptz, timestamptz, integer, boolean, jsonb)   from anon;
revoke execute on function public.cron_run_update(bigint, timestamptz, integer, boolean, jsonb)      from anon;
revoke execute on function public.activity_log(text, text, text, text, text, text, text, text, text, text, jsonb) from anon;
revoke execute on function public.news_digest_upsert(date, text, jsonb, jsonb, integer, text)        from anon;

-- Background + studio job tracking
revoke execute on function public.background_jobs_start(text, text, text, jsonb, text, text)         from anon;
revoke execute on function public.background_jobs_finish(text, background_job_status, jsonb, text, text) from anon;
revoke execute on function public.background_jobs_sweep_stale()                                       from anon;
revoke execute on function public.studio_jobs_start(text, text, text, integer)                        from anon;
revoke execute on function public.studio_jobs_finish(text, studio_job_status, text, text, numeric, text, jsonb) from anon;
revoke execute on function public.studio_jobs_sweep_stale()                                           from anon;

-- Verify (should return zero rows after this + db/044):
--   select p.proname
--   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--   where n.nspname = 'public' and p.prosecdef
--     and has_function_privilege('anon', p.oid, 'EXECUTE')
--     and p.proname not in ('handle_new_user');  -- trigger fn, not REST-exposed
