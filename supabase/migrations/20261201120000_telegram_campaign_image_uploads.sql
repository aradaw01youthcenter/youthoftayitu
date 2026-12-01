create table if not exists public.telegram_campaign_image_uploads (
  telegram_user_id text primary key,
  chat_id text not null,
  campaign_id uuid not null references public.campaign_workflows(id) on delete cascade,
  requested_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists telegram_campaign_image_uploads_expires_at_idx
  on public.telegram_campaign_image_uploads (expires_at);
alter table public.telegram_campaign_image_uploads enable row level security;
revoke all on public.telegram_campaign_image_uploads from anon, authenticated;
grant all on public.telegram_campaign_image_uploads to service_role;
