-- Admin dashboard: who is online, user queries, payment amounts, and one list of all users with rights, credits and payments.
begin;
-- last time each user was active (pages send a small "still here" signal every 2 minutes)
create table public.regrid_presence (
  user_id uuid primary key references auth.users on delete cascade,
  last_seen timestamptz not null default now(),
  site text
);
alter table public.regrid_presence enable row level security;
revoke all on public.regrid_presence from public, anon, authenticated;

create function public.regrid_seen(where_at text default null) returns void
language sql security definer set search_path = '' as $$
  insert into public.regrid_presence(user_id,last_seen,site) select auth.uid(), now(), left(where_at,40) where auth.uid() is not null
  on conflict (user_id) do update set last_seen = now(), site = excluded.site
$$;

-- questions from users to the administrator
create table public.regrid_queries (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  subject text not null check (length(subject) between 1 and 160),
  message text not null check (length(message) between 1 and 4000),
  status text not null default 'open' check (status in ('open','answered','closed')),
  reply text check (length(reply) <= 4000),
  created_at timestamptz not null default now(),
  replied_at timestamptz
);
alter table public.regrid_queries enable row level security;
revoke all on public.regrid_queries from public, anon, authenticated;
grant select, insert(subject,message) on public.regrid_queries to authenticated;
create policy own_queries on public.regrid_queries for select to authenticated using (user_id = auth.uid() or public.regrid_admin());
create policy ask on public.regrid_queries for insert to authenticated with check (user_id = auth.uid() and status = 'open');

create function public.regrid_answer(qid bigint, answer text, new_status text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.regrid_admin() then raise exception 'administrator required'; end if;
  if new_status not in ('open','answered','closed') then raise exception 'bad status'; end if;
  update public.regrid_queries set reply = coalesce(nullif(trim(answer),''), reply), status = new_status,
    replied_at = case when nullif(trim(answer),'') is not null then now() else replied_at end where id = qid;
end $$;

-- rupee amount of a payment (filled in when online payments are switched on)
alter table public.regrid_credit_log add column amount_inr numeric;

-- one row per user for the dashboard
create function public.regrid_admin_users()
returns table(uid uuid, email text, provider text, created_at timestamptz, last_sign_in timestamptz, confirmed boolean,
  last_seen timestamptz, last_site text, access jsonb, balance numeric, used_30d numeric, uses_30d bigint, paid_inr numeric, open_queries bigint)
language sql stable security definer set search_path = '' as $$
  select u.id, u.email::text, coalesce(u.raw_app_meta_data->>'provider','email'), u.created_at, u.last_sign_in_at,
    u.email_confirmed_at is not null, p.last_seen, p.site,
    coalesce((select jsonb_object_agg(a.site,a.status) from public.regrid_access a where a.user_id=u.id),'{}'::jsonb),
    coalesce(c.balance,0),
    coalesce((select sum(g.credits) from public.regrid_usage g where g.user_id=u.id and g.at>now()-interval '30 days'),0),
    (select count(*) from public.regrid_usage g where g.user_id=u.id and g.at>now()-interval '30 days'),
    coalesce((select sum(l.amount_inr) from public.regrid_credit_log l where l.user_id=u.id and l.source='payment'),0),
    (select count(*) from public.regrid_queries q where q.user_id=u.id and q.status='open')
  from auth.users u left join public.regrid_presence p on p.user_id=u.id left join public.regrid_credits c on c.user_id=u.id
  where public.regrid_admin() and u.is_anonymous is not true
  order by u.created_at desc
$$;

-- administrator: all queries with the user's email
create function public.regrid_admin_queries()
returns table(id bigint, email text, subject text, message text, status text, reply text, created_at timestamptz, replied_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select q.id, u.email::text, q.subject, q.message, q.status, q.reply, q.created_at, q.replied_at
  from public.regrid_queries q join auth.users u on u.id=q.user_id where public.regrid_admin()
  order by (q.status='open') desc, q.created_at desc limit 500
$$;

-- administrator: payments and credit changes
create function public.regrid_admin_credit_log()
returns table(email text, amount numeric, amount_inr numeric, reason text, source text, ref text, at timestamptz)
language sql stable security definer set search_path = '' as $$
  select u.email::text, l.amount, l.amount_inr, l.reason, l.source, l.ref, l.at
  from public.regrid_credit_log l join auth.users u on u.id=l.user_id where public.regrid_admin() order by l.at desc limit 500
$$;

revoke all on function public.regrid_seen(text), public.regrid_answer(bigint,text,text), public.regrid_admin_users(),
  public.regrid_admin_queries(), public.regrid_admin_credit_log() from public, anon;
grant execute on function public.regrid_seen(text), public.regrid_answer(bigint,text,text), public.regrid_admin_users(),
  public.regrid_admin_queries(), public.regrid_admin_credit_log() to authenticated;
commit;

-- administrator: give, change or remove a user's access to a site (also when the user never asked)
create function public.regrid_set_access(target uuid, site_id text, new_status text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.regrid_admin() then raise exception 'administrator required'; end if;
  if site_id not in ('dsm','maps','forecast','bess') or new_status not in ('approved','revoked','pending') then raise exception 'bad value'; end if;
  insert into public.regrid_access(user_id,site,status) values (target,site_id,new_status)
  on conflict (user_id,site) do update set status = excluded.status;
end $$;
revoke all on function public.regrid_set_access(uuid,text,text) from public, anon;
grant execute on function public.regrid_set_access(uuid,text,text) to authenticated;
