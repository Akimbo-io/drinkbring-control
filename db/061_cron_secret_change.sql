-- Change the shared password of the scheduled jobs (X-Cron-Secret).
--
-- Why: 032, 037, 038, 041 and 047 carry the first password in the file, so anyone
-- with a copy of this repo could start the jobs (some spend AI credit). After this
-- change the value written in those files is dead. Never write a real value here.
--
-- Do not run this by hand: `node scripts/rotate-cron-secret.mjs --yes` fills in the
-- value, runs this file, and sets the same value in Vercel (CRON_SECRET). The two
-- must match or every scheduled job is refused with 401.
--
-- It rewrites the functions the database already has, changing only the password:
-- timeouts, security definer, search_path, owner and grants stay as they are.
-- All or nothing. Safe to run again with a new value (a new setup, a handover).

do $rotate$
declare
  v_new  text := '<CRON_SECRET>';
  v_fn   record;
  v_hits int;
  v_done int := 0;
begin
  if v_new !~ '^[0-9a-f]{64}$' then
    raise exception 'run scripts/rotate-cron-secret.mjs: the password was not filled in';
  end if;

  for v_fn in
    select p.oid::regprocedure::text as name, pg_get_functiondef(p.oid) as def
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.prokind = 'f'
       and p.prosrc like '%X-Cron-Secret%'
  loop
    v_hits := regexp_count(v_fn.def, '''([0-9a-f]{64}|<CRON_' || 'SECRET>)''');
    if v_hits <> 1 then
      raise exception '% holds % passwords, expected 1. Nothing was changed.', v_fn.name, v_hits;
    end if;
    execute regexp_replace(v_fn.def, '''([0-9a-f]{64}|<CRON_' || 'SECRET>)''', quote_literal(v_new));
    v_done := v_done + 1;
  end loop;

  if v_done < 7 then
    raise exception 'found % job functions, expected at least 7. Nothing was changed.', v_done;
  end if;
end;
$rotate$;
