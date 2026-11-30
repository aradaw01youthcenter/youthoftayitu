-- See live migration for complete schema and policies.\n-- Add supporting indexes and keep each library SELECT policy consolidated.
create index if not exists library_books_category_id_idx on public.library_books(category_id);
create index if not exists library_books_created_by_idx on public.library_books(created_by);
create index if not exists library_bookmarks_book_id_idx on public.library_bookmarks(book_id);
create index if not exists library_download_events_reader_id_idx on public.library_download_events(reader_id);

drop policy if exists "Library admins manage categories" on public.library_categories;
create policy "Library admins insert categories" on public.library_categories for insert to authenticated with check ((select private.is_site_admin()));
create policy "Library admins update categories" on public.library_categories for update to authenticated using ((select private.is_site_admin())) with check ((select private.is_site_admin()));
create policy "Library admins delete categories" on public.library_categories for delete to authenticated using ((select private.is_site_admin()));

drop policy if exists "Library admins manage books" on public.library_books;
create policy "Library admins insert books" on public.library_books for insert to authenticated with check ((select private.is_site_admin()));
create policy "Library admins update books" on public.library_books for update to authenticated using ((select private.is_site_admin())) with check ((select private.is_site_admin()));
create policy "Library admins delete books" on public.library_books for delete to authenticated using ((select private.is_site_admin()));
