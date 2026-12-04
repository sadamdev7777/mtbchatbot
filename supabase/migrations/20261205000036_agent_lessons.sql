-- What the owner taught each agent: example replies (mostly from real chats) and short rules.
create table public.agent_lessons (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  agent_id uuid not null references public.agents(id) on delete cascade,
  kind text not null check (kind in ('example','rule')),
  situation text not null default 'other' check (situation in ('greeting','price','dates','hesitating','closing','after_sales','other')),
  customer_text text,
  reply_text text not null,
  status text not null default 'live' check (status in ('live','off')),
  source text not null default 'manual' check (source in ('manual','inbox')),
  source_message_id uuid references public.messages(id) on delete set null,
  created_by uuid references public.members(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.agent_lessons (agent_id, status, created_at);
create trigger set_updated_at before update on public.agent_lessons for each row execute function public.set_updated_at();
alter table public.agent_lessons enable row level security;
create policy agent_lessons_read on public.agent_lessons for select
  using (company_id = public.auth_company_id() and public.auth_has_role(array['owner','admin','team_lead']));
-- New lessons go through the ai-orchestrator function (they are checked first). Owners and admins can switch one off or remove it.
create policy agent_lessons_update on public.agent_lessons for update
  using (company_id = public.auth_company_id() and public.auth_is_admin()) with check (company_id = public.auth_company_id() and public.auth_is_admin());
create policy agent_lessons_delete on public.agent_lessons for delete
  using (company_id = public.auth_company_id() and public.auth_is_admin());
