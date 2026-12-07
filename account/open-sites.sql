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

-- Sign-in can be switched off by the Admin: visitors who are not signed in may then open the open sites.
insert into public.regrid_settings(key,value) values ('auth_required','false'::jsonb) on conflict (key) do nothing;
create or replace function public.regrid_public_access() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'auth_required', coalesce((select value from public.regrid_settings where key='auth_required'),'true'::jsonb),
    'open_sites', coalesce((select value from public.regrid_settings where key='open_sites'),'[]'::jsonb))
$$;
revoke all on function public.regrid_public_access() from public;
grant execute on function public.regrid_public_access() to anon, authenticated;
create or replace function public.regrid_set_auth_required(on_ boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.regrid_admin() then raise exception 'administrator required'; end if;
  insert into public.regrid_settings(key,value) values ('auth_required',to_jsonb(on_)) on conflict (key) do update set value = excluded.value;
end $$;
revoke all on function public.regrid_set_auth_required(boolean) from public, anon;
grant execute on function public.regrid_set_auth_required(boolean) to authenticated;
