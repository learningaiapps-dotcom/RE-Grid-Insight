-- Data retention: accounts unused for 3 months (free) or 1 year (with credits or payments) are listed for the
-- administrator, who erases them with one click. Payment records are copied to an archive first (kept as the law requires).
begin;
create table public.regrid_payment_archive (
  id bigint generated always as identity primary key,
  email text not null, amount numeric, amount_inr numeric, reason text, ref text, paid_at timestamptz,
  archived_at timestamptz not null default now()
);
alter table public.regrid_payment_archive enable row level security;
revoke all on public.regrid_payment_archive from public, anon, authenticated;

-- accounts due for erasing (administrator only)
create function public.regrid_admin_due_delete()
returns table(uid uuid, email text, last_active timestamptz, balance numeric, paid boolean, rule text)
language sql stable security definer set search_path = '' as $$
  with x as (
    select u.id, u.email::text as email,
      greatest(u.created_at, coalesce(u.last_sign_in_at,u.created_at), coalesce(p.last_seen,u.created_at)) as last_active,
      coalesce(c.balance,0) as balance,
      exists(select 1 from public.regrid_credit_log l where l.user_id=u.id and l.source='payment') as paid
    from auth.users u left join public.regrid_presence p on p.user_id=u.id left join public.regrid_credits c on c.user_id=u.id
    where public.regrid_admin() and lower(u.email) <> 'learningaiapps@gmail.com'
  )
  select id, email, last_active, balance, paid,
    case when balance>0 or paid then '1 year without use (has credits or payments)' else '3 months without use' end
  from x
  where last_active < now() - case when balance>0 or paid then interval '1 year' else interval '3 months' end
  order by last_active
$$;

-- erase one account (administrator only; never the administrator's own account)
create function public.regrid_admin_delete_user(target uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare e text;
begin
  if not public.regrid_admin() then raise exception 'administrator required'; end if;
  if target = auth.uid() then raise exception 'you cannot delete your own account'; end if;
  select email into e from auth.users where id = target;
  if e is null then raise exception 'user not found'; end if;
  insert into public.regrid_payment_archive(email,amount,amount_inr,reason,ref,paid_at)
    select e, l.amount, l.amount_inr, l.reason, l.ref, l.at from public.regrid_credit_log l where l.user_id = target and l.source = 'payment';
  delete from auth.users where id = target;
end $$;

revoke all on function public.regrid_admin_due_delete(), public.regrid_admin_delete_user(uuid) from public, anon;
grant execute on function public.regrid_admin_due_delete(), public.regrid_admin_delete_user(uuid) to authenticated;
commit;
