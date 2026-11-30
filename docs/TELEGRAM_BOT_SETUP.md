# Youth of Tayitu Telegram Bot

This integration adds Telegram as another secure access channel. It does not replace the website, change existing website permissions, or move/delete library files.

## Architecture

- Telegram Bot API delivers updates to the Supabase Edge Function `youth-telegram-bot` using a webhook.
- The function reads the existing Supabase tables for posts, library books and administrator roles.
- The Telegram bot token and webhook secret are stored only as Supabase Edge Function secrets. They must never be committed to Git or placed in browser code.
- Administrator Telegram accounts are paired from a signed-in website session using a random, single-use code that expires after 10 minutes.
- Every administrator command re-checks the current `admin_users` row. Removing an administrator in the website immediately removes bot privileges on the next command.
- Telegram update IDs are recorded for idempotency. Message text and public visitor identities are not stored by this integration.

## Initial commands

Public:
- `/start`, `/help`
- `/posts [category]` — latest published posts, optionally filtered by category
- `/categories` — list published post categories
- `/library` — link to the existing library (including guest reading)
- `/services`
- `/contact`

Linked administrators:
- `/link CODE` — complete one-time account pairing
- `/admin`
- `/overview` — initial website/library summary
- `/recent` — recently updated posts
- `/libraryadmin` — open the existing Library Admin

The expanded control-center phase remains intentionally read-only. It does not publish, edit, delete, invite, or broadcast anything from Telegram. Drafts and campaign information are view-only; administrators must use the existing website dashboard for changes. Any future write actions will require explicit confirmation prompts, permission checks and activity logging.

## Required Supabase secrets

In Supabase Dashboard → Edge Functions → Secrets, add:

- `TELEGRAM_BOT_TOKEN` — token issued by @BotFather.
- `TELEGRAM_WEBHOOK_SECRET` — a private random value containing 32–64 letters/numbers/underscores/hyphens.

Do not send the bot token in a public chat or commit it to the repository.

The function also uses Supabase's injected `SUPABASE_URL` and secret/service-role key. It supports both legacy `SUPABASE_SERVICE_ROLE_KEY` and the newer `SUPABASE_SECRET_KEYS` environment variable.

## Webhook setup

After the function is deployed and both Telegram secrets are set, call the function with a valid owner dashboard session:

```http
POST https://vroxuvzbnzfelyndchyl.supabase.co/functions/v1/youth-telegram-bot
Authorization: Bearer <owner access token>
Content-Type: application/json

{"action":"configure_webhook"}
```

The owner-only action calls Telegram's `setWebhook` with the secret header enabled. To verify, call the same endpoint with `{"action":"bot_status"}`.

## Administrator pairing endpoint

A signed-in admin dashboard session can request a code:

```http
POST https://vroxuvzbnzfelyndchyl.supabase.co/functions/v1/youth-telegram-bot
Authorization: Bearer <admin access token>
Content-Type: application/json

{"action":"create_link_code"}
```

The returned code is shown once. Send `/link CODE` to the bot in a private Telegram chat. The code is hashed in the database, expires after 10 minutes, and can only be used once.

## Deployment notes

- Deploy the Edge Function with JWT verification disabled at the gateway because Telegram webhooks authenticate using `X-Telegram-Bot-Api-Secret-Token`; the owner-only management actions perform their own Supabase JWT and role checks.
- Apply the migration before enabling the webhook.
- Do not enable public database access to the Telegram tables.
- Keep the webhook in private chats for administrator actions; group messages are ignored.
