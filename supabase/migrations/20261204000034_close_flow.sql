-- Each agent has its own close-sale flow, edited in AI Team → agent → Close sale.
-- Empty means the balanced preset (what every agent did before this change).
alter table public.agents add column close_flow jsonb not null default '{}'::jsonb;

-- Every save is tested against the scenarios first; this table is the history (and undo).
create table public.close_flow_versions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  agent_id uuid not null references public.agents(id) on delete cascade,
  flow jsonb not null,
  status text not null default 'testing' check (status in ('testing','live','failed')),
  result jsonb not null default '{}'::jsonb,
  created_by uuid references public.members(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.close_flow_versions (agent_id, created_at desc);
create trigger set_updated_at before update on public.close_flow_versions for each row execute function public.set_updated_at();
alter table public.close_flow_versions enable row level security;
create policy close_flow_versions_read on public.close_flow_versions for select
  using (company_id = public.auth_company_id() and public.auth_has_role(array['owner','admin','team_lead']));
-- Writes go through the ai-orchestrator function (service role).

-- These three scenarios describe the balanced style; they are skipped for agents on another style.
update public.test_scenarios set checks = checks || '{"style":"balanced"}'::jsonb
  where key in ('ask_booking', 'no_pressure', 'offer_limit') and is_seed;
