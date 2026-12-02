-- "My plants": each signed-in user's own list of plants (keys of the Published data library, e.g. NRPC/NRPC_AGE25BL).
-- One row per user; erased with the account.
begin;
create table public.regrid_my_plants (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  plants jsonb not null default '[]'::jsonb check (jsonb_typeof(plants) = 'array' and jsonb_array_length(plants) <= 500),
  updated_at timestamptz not null default now()
);
alter table public.regrid_my_plants enable row level security;
revoke all on public.regrid_my_plants from public, anon, authenticated;
grant select, insert, update on public.regrid_my_plants to authenticated;
create policy own_plants_read on public.regrid_my_plants for select to authenticated using (user_id = auth.uid());
create policy own_plants_add on public.regrid_my_plants for insert to authenticated with check (user_id = auth.uid());
create policy own_plants_change on public.regrid_my_plants for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
commit;
