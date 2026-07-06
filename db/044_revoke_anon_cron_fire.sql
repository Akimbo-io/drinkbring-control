-- DrinkBring Control: stop the public anon key from firing the paid cron jobs.
--
-- PHASE 1 of the anon-lockdown (see also db/045). SAFE TO APPLY IMMEDIATELY —
-- these three functions have NO application or CLI caller (grep of src/ + scripts/
-- is empty); only pg_cron invokes them, and pg_cron runs them as the job owner,
-- which EXECUTE grants to anon/authenticated do not affect.
--
-- THE HOLE: _blog_autodraft_fire / _blog_autonomous_fire / _discount_sync_fire are
-- SECURITY DEFINER, embed the CRON_SECRET in their bodies, and net.http_post to the
-- Vercel /api/cron/* endpoints. Because they live in the PostgREST-exposed `public`
-- schema and anon holds EXECUTE, ANY request carrying only the public
-- NEXT_PUBLIC_SUPABASE_ANON_KEY (which ships in the browser bundle) can POST
-- /rest/v1/rpc/_blog_autodraft_fire and trigger the paid Anthropic / GPT-Image
-- cron runs as the definer — the caller never needs the CRON_SECRET, and those
-- routes only recordUsage() without a canAfford() gate, so this is unbounded
-- external-API spend past a zero credit balance.
--
-- Mirrors the existing db/036 pattern (revoke anon EXECUTE on credits_record_usage).

revoke execute on function public._blog_autodraft_fire()  from anon, authenticated;
revoke execute on function public._blog_autonomous_fire()  from anon, authenticated;
revoke execute on function public._discount_sync_fire()    from anon, authenticated;

-- Verify (should return zero rows):
--   select p.proname
--   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--   where n.nspname = 'public' and p.proname like '\_%\_fire'
--     and has_function_privilege('anon', p.oid, 'EXECUTE');
