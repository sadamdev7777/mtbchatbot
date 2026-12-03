-- Shared cache for external lists (TravelCRM products) so chats and tests don't hit rate limits.
create table public.provider_cache (
  key text primary key,
  data jsonb not null,
  fetched_at timestamptz not null default now()
);
alter table public.provider_cache enable row level security;
-- No policies: only the service role (Edge Functions) reads and writes it.
