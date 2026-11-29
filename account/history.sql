-- Shared Published data library: anyone can read, only the administrator (public.regrid_admin()) can add, change or remove.
-- Files: <REGION>/<plant>.csv.gz (one per plant, merged by date) and index.json (the plant list).
begin;
insert into storage.buckets (id, name, public, file_size_limit)
values ('history', 'history', true, 20971520)
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit;
create policy history_admin_read on storage.objects for select to authenticated
  using (bucket_id = 'history' and public.regrid_admin());
create policy history_admin_add on storage.objects for insert to authenticated
  with check (bucket_id = 'history' and public.regrid_admin());
create policy history_admin_change on storage.objects for update to authenticated
  using (bucket_id = 'history' and public.regrid_admin()) with check (bucket_id = 'history' and public.regrid_admin());
create policy history_admin_remove on storage.objects for delete to authenticated
  using (bucket_id = 'history' and public.regrid_admin());
commit;
