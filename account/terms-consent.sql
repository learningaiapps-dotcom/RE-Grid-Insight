-- Record of each user accepting the Terms of Use & Disclaimer and the Privacy Notice (version + time).
begin;
create table public.regrid_consents (
  user_id uuid not null references auth.users on delete cascade,
  version text not null check (length(version) between 1 and 20),
  accepted_at timestamptz not null default now(),
  primary key (user_id, version)
);
alter table public.regrid_consents enable row level security;
revoke all on public.regrid_consents from public, anon, authenticated;
grant select on public.regrid_consents to authenticated;
create policy own_consent on public.regrid_consents for select to authenticated using (user_id = auth.uid() or public.regrid_admin());
create function public.regrid_consent(ver text) returns void
language sql security definer set search_path = '' as $$
  insert into public.regrid_consents(user_id,version) select auth.uid(), ver where auth.uid() is not null
  on conflict (user_id,version) do nothing
$$;
create function public.regrid_admin_consents()
returns table(uid uuid, version text, accepted_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select distinct on (c.user_id) c.user_id, c.version, c.accepted_at from public.regrid_consents c
  where public.regrid_admin() order by c.user_id, c.accepted_at desc
$$;
revoke all on function public.regrid_consent(text), public.regrid_admin_consents() from public, anon;
grant execute on function public.regrid_consent(text), public.regrid_admin_consents() to authenticated;
commit;
