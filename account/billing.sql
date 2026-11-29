-- Pay-per-use provision: price list, credit wallet per user, usage log, top-up/grant log and a billing switch.
-- While billing is switched off (the default) every action is free; usage is still logged with its list price.
begin;
create table public.regrid_settings (key text primary key, value jsonb not null);
insert into public.regrid_settings values ('billing_on','false'::jsonb);

create table public.regrid_prices (
  action text primary key check (action ~ '^[a-z_]{2,40}$'),
  label text not null,
  credits numeric not null default 0 check (credits >= 0)
);
insert into public.regrid_prices(action,label) values
 ('dsm_calc','DSM calculation'),
 ('plant_analysis','Plant analysis & RCA'),
 ('plant_compare','Plant performance comparison'),
 ('qca_compare','QCA comparison'),
 ('library_load','Load plant from the Published data library'),
 ('rpc_extract','Extract a plant from an RPC file'),
 ('download','Download (Excel / CSV)'),
 ('bess_settle','Standalone BESS DSM calculation');

create table public.regrid_credits (
  user_id uuid primary key references auth.users on delete cascade,
  balance numeric not null default 0,
  updated_at timestamptz not null default now()
);
create table public.regrid_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  action text not null, detail text, credits numeric not null default 0,
  at timestamptz not null default now()
);
create index regrid_usage_user_at on public.regrid_usage(user_id, at desc);
create table public.regrid_credit_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  amount numeric not null, reason text, source text not null default 'admin', -- 'admin' grant or 'payment'
  ref text, at timestamptz not null default now()
);

alter table public.regrid_settings enable row level security;
alter table public.regrid_prices enable row level security;
alter table public.regrid_credits enable row level security;
alter table public.regrid_usage enable row level security;
alter table public.regrid_credit_log enable row level security;
revoke all on public.regrid_settings, public.regrid_prices, public.regrid_credits, public.regrid_usage, public.regrid_credit_log from public, anon, authenticated;
grant select on public.regrid_settings, public.regrid_prices, public.regrid_credits, public.regrid_usage, public.regrid_credit_log to authenticated;
create policy read_settings on public.regrid_settings for select to authenticated using (true);
create policy read_prices on public.regrid_prices for select to authenticated using (true);
create policy own_credits on public.regrid_credits for select to authenticated using (user_id = auth.uid() or public.regrid_admin());
create policy own_usage on public.regrid_usage for select to authenticated using (user_id = auth.uid() or public.regrid_admin());
create policy own_credit_log on public.regrid_credit_log for select to authenticated using (user_id = auth.uid() or public.regrid_admin());

-- one paid action by the signed-in user: checks the balance (only when billing is on), deducts and logs
create function public.regrid_use(act text, info text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); price numeric; billing boolean; bal numeric; charge numeric;
begin
  if uid is null then raise exception 'sign in required'; end if;
  select credits into price from public.regrid_prices where action = act;
  if price is null then raise exception 'unknown action'; end if;
  select (value)::text::boolean into billing from public.regrid_settings where key = 'billing_on';
  insert into public.regrid_credits(user_id) values (uid) on conflict do nothing;
  select balance into bal from public.regrid_credits where user_id = uid for update;
  charge := case when coalesce(billing,false) then price else 0 end;
  if charge > 0 and bal < charge then
    return jsonb_build_object('ok',false,'balance',bal,'price',price,'billing',true);
  end if;
  update public.regrid_credits set balance = balance - charge, updated_at = now() where user_id = uid;
  insert into public.regrid_usage(user_id,action,detail,credits) values (uid, act, left(info,200), charge);
  return jsonb_build_object('ok',true,'balance',bal - charge,'price',price,'charged',charge,'billing',coalesce(billing,false));
end $$;

-- administrator: add (or remove, with a negative amount) credits for a user by email
create function public.regrid_grant(email_addr text, amount numeric, why text default null) returns numeric
language plpgsql security definer set search_path = '' as $$
declare uid uuid; bal numeric;
begin
  if not public.regrid_admin() then raise exception 'administrator required'; end if;
  select id into uid from auth.users where lower(email) = lower(trim(email_addr));
  if uid is null then raise exception 'no user with this email'; end if;
  insert into public.regrid_credits(user_id) values (uid) on conflict do nothing;
  update public.regrid_credits set balance = balance + amount, updated_at = now() where user_id = uid returning balance into bal;
  insert into public.regrid_credit_log(user_id,amount,reason,source) values (uid, amount, left(why,200), 'admin');
  return bal;
end $$;

-- administrator: change a price or the billing switch
create function public.regrid_set_price(act text, amount numeric) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.regrid_admin() then raise exception 'administrator required'; end if;
  if amount < 0 then raise exception 'price cannot be negative'; end if;
  update public.regrid_prices set credits = amount where action = act;
end $$;
create function public.regrid_set_billing(onoff boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.regrid_admin() then raise exception 'administrator required'; end if;
  update public.regrid_settings set value = to_jsonb(onoff) where key = 'billing_on';
end $$;

-- administrator: usage per user and action over the last N days, with each user's balance
create function public.regrid_usage_summary(days int default 30)
returns table(email text, action text, uses bigint, credits numeric, last_use timestamptz, balance numeric)
language sql stable security definer set search_path = '' as $$
  select u.email::text, g.action, count(*), sum(g.credits), max(g.at), coalesce(c.balance,0)
  from public.regrid_usage g join auth.users u on u.id = g.user_id
  left join public.regrid_credits c on c.user_id = g.user_id
  where public.regrid_admin() and g.at > now() - make_interval(days => greatest(days,1))
  group by u.email, g.action, c.balance order by u.email, g.action
$$;

revoke all on function public.regrid_use(text,text), public.regrid_grant(text,numeric,text), public.regrid_set_price(text,numeric),
  public.regrid_set_billing(boolean), public.regrid_usage_summary(int) from public, anon;
grant execute on function public.regrid_use(text,text), public.regrid_grant(text,numeric,text), public.regrid_set_price(text,numeric),
  public.regrid_set_billing(boolean), public.regrid_usage_summary(int) to authenticated;
commit;
