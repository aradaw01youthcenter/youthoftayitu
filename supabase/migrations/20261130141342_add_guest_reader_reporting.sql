-- Extend the administrator reader report to distinguish anonymous guest readers from registered readers.
-- Guest identities are Supabase anonymous Auth users; no email or phone is required.

drop function if exists public.library_admin_reader_report();

create function public.library_admin_reader_report()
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
    s.id,
    s.reader_id,
    coalesce(u.email, ''),
    coalesce(u.phone, ''),
    coalesce(u.is_anonymous, false),
    s.book_id,
    b.title,
    s.started_at,
    s.ended_at,
    s.active_seconds,
    s.last_position,
    (
      select count(*)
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
