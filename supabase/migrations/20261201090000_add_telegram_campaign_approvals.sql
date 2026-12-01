-- Record explicit campaign approval decisions made by the linked owner in Telegram.
alter table public.campaign_workflows
  drop constraint if exists campaign_workflows_status_check;

alter table public.campaign_workflows
  add constraint campaign_workflows_status_check
  check (status = any (array[
    'brief','content_ready','design_ready','awaiting_chatgpt_approval',
    'approved','rejected','metricool_draft','scheduled','published','paused'
  ]));

alter table public.campaign_workflows
  add column if not exists telegram_decision text
    check (telegram_decision in ('approve','reject')),
  add column if not exists telegram_decision_at timestamptz,
  add column if not exists telegram_decision_by uuid references auth.users(id) on delete set null;

comment on column public.campaign_workflows.telegram_decision is
  'Explicit approval or rejection recorded from the linked Youth of Tayitu Telegram owner account.';
