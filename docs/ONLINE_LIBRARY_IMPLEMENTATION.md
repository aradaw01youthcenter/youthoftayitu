# Youth of Tayitu Online Library

## Scope
- Public book catalog at `/library/`; reading requires an authenticated reader account.
- Email/password registration and sign-in are implemented.
- Phone OTP registration/sign-in is implemented in the interface. Supabase Phone Auth must be enabled and an SMS provider configured before real SMS verification can work.
- PDF and EPUB browser reading; book downloads are individually controlled by the administrator.
- Admin workspace at `/library/admin/`, linked from the existing website control-center navigation.
- Detailed reports include reader email/phone, book, session timestamps, active seconds, last saved reader position and download count.

## Supabase components
- Tables: `library_categories`, `library_books`, `library_reading_sessions`, `library_bookmarks`, `library_download_events`.
- Storage: private `library-files` bucket for PDF/EPUB; public `library-covers` bucket for cover images.
- Edge Function: `library-file` (JWT required). It validates the reader, checks publication/download permissions and creates a one-hour signed URL using the service role key server-side.
- RPCs: `library_start_reading_session`, `library_heartbeat_reading_session`, `library_finish_reading_session`, `library_admin_reader_report`.

## Required Auth configuration before launch
1. In Supabase Auth, enable Email provider and choose whether email confirmation is required.
2. Add `https://youthoftayitu.vercel.app/library/` and the relevant Vercel preview library URL patterns to the Auth redirect URL allow list.
3. Enable Phone provider and configure an SMS provider (for example Twilio) with its credentials in Supabase Auth settings. The site does not contain SMS provider secrets.
4. Test signup, confirmation, password recovery, OTP send and OTP verification with a real test account before announcing the library.

## Security notes
- All library tables use RLS and explicit least-privilege table grants. Anonymous visitors can list published books/categories but cannot query reading sessions, bookmarks or download events. Readers can only read their own sessions and bookmarks. Only trusted site administrators can manage books/categories or see reader reports.
- Private book objects have no public SELECT policy. The Edge Function signs a 90-second URL after checking the user and book permissions.
- Active reading time is estimated from reader-visible, recent activity heartbeats (20-second client interval, maximum 35 seconds credited per heartbeat). It is more meaningful than tab-open duration, but it is not DRM and cannot prove that a person is continuously reading.
- Download controls govern the official download action. Once a user can read a file in a browser, determined users may still save or capture its contents; no web reader can fully prevent copying.
- Upload only material the organization owns or is authorized to distribute.

## Preview environment note
The Vercel branch preview currently uses the existing production Supabase project (there is no isolated library staging database). Sign in with the existing administrator account, keep initial uploads as drafts, and use a designated test reader account. Do not publish sample or copyrighted files during preview testing.

## Validation checklist
- [ ] Admin upload PDF and EPUB, edit metadata, publish/unpublish and remove.
- [ ] Public visitor can browse catalog but cannot obtain a book file without signing in.
- [ ] Registered reader can open published books, bookmark and resume.
- [ ] Disabled download is rejected by the Edge Function; enabled download is logged.
- [ ] Reader A cannot read Reader B's sessions or bookmarks.
- [ ] Non-admin cannot open the management page or call admin report RPC.
- [ ] Verify reports against known reading sessions and download events.
- [ ] Confirm phone OTP after SMS provider configuration.
