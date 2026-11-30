-- Fix the library administrator report's declared text return columns.
-- PostgreSQL requires exact return types for RETURN QUERY; auth.users.email/phone
-- and library_books.title can otherwise produce varchar/text mismatches.
create or replace function public.library_admin_reader_report()
returns table (
  session_id uuid,
  reader_id uuid,
  reader_email text,
  reader_phone text,
  reader_is_guest boolean,
  book_id uuid,
  book_title text,
  started_at timestamptz,
  ended_at timestamptz,
  active_seconds integer,
  last_position jsonb,
  download_count bigint
)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not (select private.is_site_admin()) then
    raise exception 'Administrator access required';
  end if;

  return query
  select
    s.id::uuid,
    s.reader_id::uuid,
    coalesce(u.email, '')::text,
    coalesce(u.phone, '')::text,
    coalesce(u.is_anonymous, false)::boolean,
    s.book_id::uuid,
    b.title::text,
    s.started_at::timestamptz,
    s.ended_at::timestamptz,
    s.active_seconds::integer,
    s.last_position::jsonb,
    (
      select count(*)::bigint
      from public.library_download_events d
      where d.reader_id = s.reader_id
        and d.book_id = s.book_id
    )
  from public.library_reading_sessions s
  join auth.users u on u.id = s.reader_id
  join public.library_books b on b.id = s.book_id
  order by s.started_at desc
  limit 5000;
end;
$function$;

revoke all on function public.library_admin_reader_report() from public;
grant execute on function public.library_admin_reader_report() to authenticated;
