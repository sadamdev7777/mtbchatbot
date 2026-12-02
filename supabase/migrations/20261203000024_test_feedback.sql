-- Owner feedback on Test bot chats: per-reply 👍/👎 + comment and an overall comment. Claude turns it
-- into suggestions (lessons) and regression scenarios that are switched on when the owner applies them.
create table public.test_feedback (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  agent_id uuid references public.agents(id) on delete cascade,
  transcript jsonb not null default '[]'::jsonb,
  overall_rating text check (overall_rating in ('up','down')),
  overall_comment text,
  status text not null default 'new' check (status in ('new','processed','failed')),
  result jsonb not null default '{}'::jsonb,
  created_by uuid references public.members(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.test_feedback (company_id, created_at desc);
create trigger set_updated_at before update on public.test_feedback for each row execute function public.set_updated_at();
alter table public.test_feedback enable row level security;
create policy test_feedback_read on public.test_feedback for select
  using (company_id = public.auth_company_id() and public.auth_has_role(array['owner','admin','team_lead']));
-- Writes go through the ai-orchestrator function (service role).

alter table public.test_scenarios add column test_feedback_id uuid references public.test_feedback(id) on delete set null;
