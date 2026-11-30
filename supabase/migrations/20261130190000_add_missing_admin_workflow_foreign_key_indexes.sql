-- Add indexes for frequently used admin workflow foreign-key lookups.
-- These indexes improve joins and filters without changing application data.
create index if not exists campaign_workflows_created_by_idx
  on public.campaign_workflows (created_by);
create index if not exists canva_connections_connected_by_idx
  on public.canva_connections (connected_by);
create index if not exists canva_oauth_states_created_by_idx
  on public.canva_oauth_states (created_by);
