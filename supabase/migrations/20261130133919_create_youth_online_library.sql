-- Youth of Tayitu Online Library: secure catalog, private files, reader accounts and detailed usage tracking.
create table if not exists public.library_categories (
 id uuid primary key default gen_random_uuid(), name text not null unique, slug text not null unique,
 description text not null default '', sort_order integer not null default 0, is_active boolean not null default true,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.library_books (
 id uuid primary key default gen_random_uuid(), title text not null, slug text not null unique,
 author text not null default '', description text not null default '', language text not null default 'am',
 category_id uuid references public.library_categories(id) on delete set null,
 format text not null check(format in ('pdf','epub')), file_path text not null unique, cover_path text,
 file_size bigint not null default 0 check(file_size>=0), allow_download boolean not null default false,
 status text not null default 'draft' check(status in ('draft','published','archived')),
 created_by uuid references auth.users(id) on delete set null, published_at timestamptz,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.library_reading_sessions (
 id uuid primary key default gen_random_uuid(), reader_id uuid not null references auth.users(id) on delete cascade,
 book_id uuid not null references public.library_books(id) on delete cascade, started_at timestamptz not null default now(),
 last_heartbeat_at timestamptz not null default now(), ended_at timestamptz,
 active_seconds integer not null default 0 check(active_seconds>=0), last_position jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now()
);
create table if not exists public.library_bookmarks (
 id uuid primary key default gen_random_uuid(), reader_id uuid not null references auth.users(id) on delete cascade,
 book_id uuid not null references public.library_books(id) on delete cascade, created_at timestamptz not null default now(),
 unique(reader_id,book_id)
);
create table if not exists public.library_download_events (
 id uuid primary key default gen_random_uuid(), reader_id uuid not null references auth.users(id) on delete cascade,
 book_id uuid not null references public.library_books(id) on delete cascade, downloaded_at timestamptz not null default now()
);
create index if not exists library_books_status_category_idx on public.library_books(status,category_id,created_at desc);
create index if not exists library_books_title_search_idx on public.library_books using gin(to_tsvector('simple',coalesce(title,'')||' '||coalesce(author,'')));
create index if not exists library_sessions_reader_started_idx on public.library_reading_sessions(reader_id,started_at desc);
create index if not exists library_sessions_book_started_idx on public.library_reading_sessions(book_id,started_at desc);
create index if not exists library_bookmarks_reader_idx on public.library_bookmarks(reader_id,created_at desc);
create index if not exists library_download_events_book_idx on public.library_download_events(book_id,downloaded_at desc);
create or replace function public.library_set_updated_at() returns trigger language plpgsql set search_path='' as $$
begin new.updated_at=now(); return new; end; $$;
drop trigger if exists library_categories_set_updated_at on public.library_categories;
create trigger library_categories_set_updated_at before update on public.library_categories for each row execute function public.library_set_updated_at();
drop trigger if exists library_books_set_updated_at on public.library_books;
create trigger library_books_set_updated_at before update on public.library_books for each row execute function public.library_set_updated_at();
alter table public.library_categories enable row level security;
alter table public.library_books enable row level security;
alter table public.library_reading_sessions enable row level security;
alter table public.library_bookmarks enable row level security;
alter table public.library_download_events enable row level security;
create policy "Library categories are visible to everyone" on public.library_categories for select to anon,authenticated using(is_active=true or (select private.is_site_admin()));
create policy "Library admins manage categories" on public.library_categories for all to authenticated using((select private.is_site_admin())) with check((select private.is_site_admin()));
create policy "Published library books are visible" on public.library_books for select to anon,authenticated using(status='published' or (select private.is_site_admin()));
create policy "Library admins manage books" on public.library_books for all to authenticated using((select private.is_site_admin())) with check((select private.is_site_admin()));
create policy "Readers and admins can view reading sessions" on public.library_reading_sessions for select to authenticated using(reader_id=(select auth.uid()) or (select private.is_site_admin()));
create policy "Readers manage their own bookmarks" on public.library_bookmarks for all to authenticated using(reader_id=(select auth.uid())) with check(reader_id=(select auth.uid()));
create policy "Library admins view download events" on public.library_download_events for select to authenticated using((select private.is_site_admin()));
grant select on public.library_categories,public.library_books to anon,authenticated;
grant insert,update,delete on public.library_categories,public.library_books to authenticated;
grant select on public.library_reading_sessions,public.library_bookmarks,public.library_download_events to authenticated;
grant insert,update,delete on public.library_bookmarks to authenticated;
grant usage on schema public to anon,authenticated;
create or replace function public.library_start_reading_session(p_book_id uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_status text;
begin
 if (select auth.uid()) is null then raise exception 'Sign in required'; end if;
 select status into v_status from public.library_books where id=p_book_id;
 if v_status is null or (v_status<>'published' and not (select private.is_site_admin())) then raise exception 'Book is not available'; end if;
 insert into public.library_reading_sessions(reader_id,book_id) values((select auth.uid()),p_book_id) returning id into v_id;
 return v_id;
end; $$;
create or replace function public.library_heartbeat_reading_session(p_session_id uuid,p_position jsonb default '{}'::jsonb,p_active boolean default true) returns integer language plpgsql security definer set search_path='' as $$
declare v public.library_reading_sessions%rowtype; d integer:=0; total integer;
begin
 if (select auth.uid()) is null then raise exception 'Sign in required'; end if;
 select * into v from public.library_reading_sessions where id=p_session_id and reader_id=(select auth.uid()) and ended_at is null for update;
 if not found then raise exception 'Reading session not found'; end if;
 if p_active then d:=greatest(0,least(35,floor(extract(epoch from(clock_timestamp()-v.last_heartbeat_at)))::integer)); end if;
 update public.library_reading_sessions set active_seconds=active_seconds+d,last_heartbeat_at=clock_timestamp(),last_position=coalesce(p_position,'{}'::jsonb) where id=p_session_id returning active_seconds into total;
 return total;
end; $$;
create or replace function public.library_finish_reading_session(p_session_id uuid,p_position jsonb default '{}'::jsonb,p_active boolean default false) returns integer language plpgsql security definer set search_path='' as $$
declare v public.library_reading_sessions%rowtype; d integer:=0; total integer;
begin
 if (select auth.uid()) is null then raise exception 'Sign in required'; end if;
 select * into v from public.library_reading_sessions where id=p_session_id and reader_id=(select auth.uid()) and ended_at is null for update;
 if not found then return 0; end if;
 if p_active then d:=greatest(0,least(35,floor(extract(epoch from(clock_timestamp()-v.last_heartbeat_at)))::integer)); end if;
 update public.library_reading_sessions set active_seconds=active_seconds+d,last_heartbeat_at=clock_timestamp(),ended_at=clock_timestamp(),last_position=coalesce(p_position,'{}'::jsonb) where id=p_session_id returning active_seconds into total;
 return total;
end; $$;
create or replace function public.library_admin_reader_report() returns table(
 session_id uuid,reader_id uuid,reader_email text,reader_phone text,book_id uuid,book_title text,
 started_at timestamptz,ended_at timestamptz,active_seconds integer,last_position jsonb,download_count bigint
) language plpgsql security definer set search_path='' as $$
begin
 if not (select private.is_site_admin()) then raise exception 'Administrator access required'; end if;
 return query select s.id,s.reader_id,coalesce(u.email,''),coalesce(u.phone,''),s.book_id,b.title,s.started_at,s.ended_at,s.active_seconds,s.last_position,
 (select count(*) from public.library_download_events d where d.reader_id=s.reader_id and d.book_id=s.book_id)
 from public.library_reading_sessions s join auth.users u on u.id=s.reader_id join public.library_books b on b.id=s.book_id
 order by s.started_at desc limit 5000;
end; $$;
revoke all on function public.library_set_updated_at() from public,anon,authenticated;
revoke all on function public.library_start_reading_session(uuid) from public,anon;
revoke all on function public.library_heartbeat_reading_session(uuid,jsonb,boolean) from public,anon;
revoke all on function public.library_finish_reading_session(uuid,jsonb,boolean) from public,anon;
revoke all on function public.library_admin_reader_report() from public,anon;
grant execute on function public.library_start_reading_session(uuid) to authenticated;
grant execute on function public.library_heartbeat_reading_session(uuid,jsonb,boolean) to authenticated;
grant execute on function public.library_finish_reading_session(uuid,jsonb,boolean) to authenticated;
grant execute on function public.library_admin_reader_report() to authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
 ('library-files','library-files',false,52428800,array['application/pdf','application/epub+zip']),
 ('library-covers','library-covers',true,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=excluded.public,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
create policy "Library admins upload book files" on storage.objects for insert to authenticated with check(bucket_id='library-files' and (select private.is_site_admin()));
create policy "Library admins update book files" on storage.objects for update to authenticated using(bucket_id='library-files' and (select private.is_site_admin())) with check(bucket_id='library-files' and (select private.is_site_admin()));
create policy "Library admins delete book files" on storage.objects for delete to authenticated using(bucket_id='library-files' and (select private.is_site_admin()));
create policy "Public can view library covers" on storage.objects for select to anon,authenticated using(bucket_id='library-covers');
create policy "Library admins upload covers" on storage.objects for insert to authenticated with check(bucket_id='library-covers' and (select private.is_site_admin()));
create policy "Library admins update covers" on storage.objects for update to authenticated using(bucket_id='library-covers' and (select private.is_site_admin())) with check(bucket_id='library-covers' and (select private.is_site_admin()));
create policy "Library admins delete covers" on storage.objects for delete to authenticated using(bucket_id='library-covers' and (select private.is_site_admin()));
insert into public.library_categories(name,slug,description,sort_order) values
 ('Personal development','personal-development','Life skills, leadership and personal growth',1),
 ('Health and wellbeing','health-wellbeing','Health, wellbeing and healthy choices',2),
 ('Science and technology','science-technology','Science, innovation and technology',3),
 ('Education','education','Learning resources and educational books',4),
 ('Literature','literature','Fiction, poetry and literature',5),
 ('Business and entrepreneurship','business-entrepreneurship','Business, careers and entrepreneurship',6),
 ('Other','other','Other reading resources',99) on conflict(slug) do nothing;
