-- Explicitly minimize direct API privileges for private reader activity tables.
revoke all on table public.library_categories, public.library_books, public.library_reading_sessions,
  public.library_bookmarks, public.library_download_events from public, anon, authenticated;
grant select on public.library_categories, public.library_books to anon, authenticated;
grant insert, update, delete on public.library_categories, public.library_books to authenticated;
grant select on public.library_reading_sessions, public.library_bookmarks, public.library_download_events to authenticated;
grant insert, update, delete on public.library_bookmarks to authenticated;
