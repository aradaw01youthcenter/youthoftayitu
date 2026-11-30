-- Telegram bot integration for Youth of Tayitu.
-- All bot identity, pairing and update tables are backend-only; no browser role receives access.

create table if not exists public.telegram_bot_links (
  telegram_user_id bigint primary key,
  chat_id bigint not null,
  telegram_username text,
  telegram_first_name text,
  supabase_user_id uuid not null references auth.users(id) on delete cascade,
  admin_email text not null,
  admin_role text not null check (admin_role in ('owner', 'admin')),
  linked_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create unique index if not exists telegram_bot_links_supabase_user_uidx
  on public.telegram_bot_links (supabase_user_id);

create table if not exists public.telegram_link_codes (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,
  supabase_user_id uuid not null references auth.users(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists telegram_link_codes_user_created_idx
  on public.telegram_link_codes (supabase_user_id, created_at desc);

create table if not exists public.telegram_bot_updates (
  update_id bigint primary key,
  status text not null default 'processing'
    check (status in ('processing', 'done', 'failed')),
  attempts integer not null default 1 check (attempts > 0),
  created_at timestamptz not null default now(),
  processed_at timestamptz
);

alter table public.telegram_bot_links enable row level security;
alter table public.telegram_link_codes enable row level security;
alter table public.telegram_bot_updates enable row level security;

revoke all on table public.telegram_bot_links from anon, authenticated;
revoke all on table public.telegram_link_codes from anon, authenticated;
revoke all on table public.telegram_bot_updates from anon, authenticated;
grant all on table public.telegram_bot_links to service_role;
grant all on table public.telegram_link_codes to service_role;
grant all on table public.telegram_bot_updates to service_role;

comment on table public.telegram_bot_links is
  'Private mapping of Telegram identities to verified Youth of Tayitu administrators. Service-role access only.';
comment on table public.telegram_link_codes is
  'Hashed, short-lived, single-use administrator pairing codes. Service-role access only.';
comment on table public.telegram_bot_updates is
  'Webhook update idempotency ledger; stores update IDs and processing state, not message contents.';
