-- Sites open to every signed-in user (no approval needed). Others (e.g. BESS) still need the Admin's approval.
-- A user whose access to an open site is "revoked" is still kept out.
begin;
insert into public.regrid_settings(key,value) values ('open_sites','["dsm","maps","forecast"]'::jsonb)
  on conflict (key) do nothing;
create or replace function public.regrid_set_open_sites(list jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.regrid_admin() then raise exception 'administrator required'; end if;
  if jsonb_typeof(list) <> 'array' or exists (select 1 from jsonb_array_elements_text(list) s where s not in ('dsm','maps','forecast','bess'))
    then raise exception 'invalid site list'; end if;
  insert into public.regrid_settings(key,value) values ('open_sites',list) on conflict (key) do update set value = excluded.value;
end $$;
revoke all on function public.regrid_set_open_sites(jsonb) from public, anon;
grant execute on function public.regrid_set_open_sites(jsonb) to authenticated;
commit;
