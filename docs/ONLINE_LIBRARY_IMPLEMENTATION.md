# Youth of Tayitu Online Library

## Scope
- Public book catalog at `/library/`; readers can browse without signing in and can open books using either a persistent anonymous guest session or a registered account.
- Guest access uses Supabase anonymous Auth: no email or phone is collected, and a pseudonymous reader ID is used to track sessions, progress, bookmarks and downloads on that browser. Guest sessions are not verified people and do not automatically follow a reader to another browser/device.
- Email/password registration and sign-in are implemented.
- Phone OTP registration/sign-in is implemented in the interface. Supabase Phone Auth must be enabled and an SMS provider configured before real SMS verification can work.
- PDF and EPUB browser reading; book downloads are individually controlled by the administrator.
- Admin workspace at `/library/admin/`, linked from the existing website control-center navigation.
- Admin Overview and Analytics summarize guest versus registered readers, unique readers, sessions, active reading time, popular books and recent activity. Detailed reports label guest sessions separately and include reader type/ID, registered reader email/phone when available, book, timestamps, active seconds, last position and download count.

## Supabase components
- Tables: `library_categories`, `library_books`, `library_reading_sessions`, `library_bookmarks`, `library_download_events`.
- Storage: private `library-files` bucket for PDF/EPUB; public `library-covers` bucket for cover images.
- Edge Function: `library-file` (JWT required). It validates the reader, checks publication/download permissions and creates a one-hour signed URL using the service role key server-side.
- RPCs: `library_start_reading_session`, `library_heartbeat_reading_session`, `library_finish_reading_session`, `library_admin_reader_report`.

## Required Auth configuration before launch
1. In Supabase Auth > Sign In / Providers (or Auth settings), enable **Anonymous Sign-Ins**. This is required for the guest button to work. Enable CAPTCHA/Turnstile protection where practical and monitor anonymous account creation to reduce abuse.
2. In Supabase Auth, enable Email provider and choose whether email confirmation is required.
3. Add `https://youthoftayitu.vercel.app/library/` and the relevant Vercel preview library URL patterns to the Auth redirect URL allow list.
4. Enable Phone provider and configure an SMS provider (for example Twilio) with its credentials in Supabase Auth settings. The site does not contain SMS provider secrets.
5. Test guest session creation, guest PDF/EPUB reading, bookmark and download logging, plus registered email/phone flows before announcing the library.

## Security notes
- All library tables use RLS and explicit least-privilege table grants. Visitors who have not started a guest session can list published books/categories but cannot query reading sessions, bookmarks or download events. Anonymous Auth guest readers receive an authenticated, per-reader ID; they can access only their own sessions and bookmarks. Only trusted site administrators can manage books/categories or see reader reports.
- Private book objects have no public SELECT policy. The Edge Function signs a 90-second URL after checking the user and book permissions.
- Active reading time is estimated from reader-visible, recent activity heartbeats (20-second client interval, maximum 35 seconds credited per heartbeat). It is more meaningful than tab-open duration, but it is not DRM and cannot prove that a person is continuously reading.
- Download controls govern the official download action. Once a user can read a file in a browser, determined users may still save or capture its contents; no web reader can fully prevent copying.
- Upload only material the organization owns or is authorized to distribute.

## Preview environment note
The Vercel branch preview currently uses the existing production Supabase project (there is no isolated library staging database). Sign in with the existing administrator account, keep initial uploads as drafts, and use a designated test reader account. Do not publish sample or copyrighted files during preview testing.

## Validation checklist
- [ ] Admin upload PDF and EPUB, edit metadata, publish/unpublish and remove.
- [ ] Public visitor can browse catalog without an account; selecting Read online starts a guest session when Anonymous Sign-Ins are enabled.
- [ ] Guest reader ID persists on the same browser after refresh and appears as Guest in admin Overview, Analytics and Reader Reports.
- [ ] Registered reader can open published books, bookmark and resume.
- [ ] Disabled download is rejected by the Edge Function; enabled download is logged.
- [ ] Reader A cannot read Reader B's sessions or bookmarks.
- [ ] Non-admin cannot open the management page or call admin report RPC.
- [ ] Verify reports against known reading sessions and download events.
- [ ] Confirm phone OTP after SMS provider configuration.
