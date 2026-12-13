-- Daily IEX DAM + GDAM + RTM price import (already applied to the Supabase project "RE Grid Insight").
-- The Edge Function supabase/functions/iex-daily-import downloads the IEX Market Snapshot pages and saves
-- the prices into bucket "history" (market/iex_dam.csv.gz, market/iex_rtm.csv.gz, market/index.json),
-- the same files the Admin's manual upload writes.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

-- secret token kept in Vault (generated inside the database)
do $$ begin
  if not exists (select 1 from vault.secrets where name='iex_import_token') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(24),'hex'),'iex_import_token','Token the daily IEX price import job sends to the iex-daily-import function');
  end if;
end $$;

create or replace function public.regrid_iex_token_ok(t text) returns boolean
language sql security definer set search_path = '' as $$
  select exists(select 1 from vault.decrypted_secrets where name='iex_import_token' and decrypted_secret=t);
$$;
revoke all on function public.regrid_iex_token_ok(text) from public, anon, authenticated;
grant execute on function public.regrid_iex_token_ok(text) to service_role;

-- start an import: select public.regrid_run_iex_import('{}');  or  ('{"dates":["2026-12-12"],"markets":["dam","rtm"]}')
-- (dates back to 2022-04-01, at most 62 per call;  {"audit":true} lists stored days without exactly 96 blocks)
-- create or replace function public.regrid_run_iex_import(body jsonb default '{}') ... (see the Supabase project)

-- every day at 06:00 IST (00:30 UTC): yesterday, plus any of the 3 days before it still missing
select cron.schedule('iex-daily-import', '30 0 * * *', $$select public.regrid_run_iex_import('{}'::jsonb)$$);
-- to stop it:  select cron.unschedule('iex-daily-import');
