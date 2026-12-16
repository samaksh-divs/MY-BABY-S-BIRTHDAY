create extension if not exists pgcrypto;

create table if not exists public.memory_book_entries (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null default '',
  caption text not null default '',
  memory_date date,
  category text not null default 'Our Memories',
  storage_path text not null unique,
  position integer not null default 0,
  created_at timestamptz not null default now()
);

alter table public.memory_book_entries
  drop constraint if exists memory_book_entries_category_check;

update public.memory_book_entries
set category = 'Our Memories'
where category <> 'Our Memories';

alter table public.memory_book_entries
  add constraint memory_book_entries_category_check check (category = 'Our Memories');

create index if not exists memory_book_entries_order_idx
  on public.memory_book_entries (position, created_at desc);

alter table public.memory_book_entries enable row level security;

grant select on public.memory_book_entries to anon, authenticated;
grant insert, update, delete on public.memory_book_entries to authenticated;

drop policy if exists "Anyone can view memory book entries" on public.memory_book_entries;
create policy "Anyone can view memory book entries"
  on public.memory_book_entries for select
  to anon, authenticated
  using (true);

drop policy if exists "Owner can add memory book entries" on public.memory_book_entries;
create policy "Owner can add memory book entries"
  on public.memory_book_entries for insert
  to authenticated
  with check (owner_id = (select auth.uid()));

drop policy if exists "Owner can update memory book entries" on public.memory_book_entries;
create policy "Owner can update memory book entries"
  on public.memory_book_entries for update
  to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

drop policy if exists "Owner can delete memory book entries" on public.memory_book_entries;
create policy "Owner can delete memory book entries"
  on public.memory_book_entries for delete
  to authenticated
  using (owner_id = (select auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('memory-book', 'memory-book', true, 20971520, array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Anyone can view memory book photos" on storage.objects;
create policy "Anyone can view memory book photos"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'memory-book');

drop policy if exists "Owner can upload memory book photos" on storage.objects;
create policy "Owner can upload memory book photos"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'memory-book'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Owner can update memory book photos" on storage.objects;
create policy "Owner can update memory book photos"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'memory-book'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'memory-book'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Owner can delete memory book photos" on storage.objects;
create policy "Owner can delete memory book photos"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'memory-book'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );