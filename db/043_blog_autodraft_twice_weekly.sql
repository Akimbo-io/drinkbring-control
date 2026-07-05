-- DrinkBring Control: blog auto-draft cadence — daily → twice a week.
--
-- The 04:00 UTC pg_cron job (db/032 `drinkbring-blog-autodraft`) generated a
-- draft EVERY day; the owner asked for two per week. Tuesday & Friday at
-- 04:00 UTC (07:00 Sofia) keeps the "fresh draft in the morning" rhythm with
-- an even spread. The route/function stay unchanged — cadence lives here.
--
-- Idempotent: alter_job by looked-up jobid; re-running just re-applies the
-- same schedule.

select cron.alter_job(
  (select jobid from cron.job where jobname = 'drinkbring-blog-autodraft'),
  schedule := '0 4 * * 2,5'
);
