-- A read-only link to one chat for someone outside MTB Inbox (a colleague asked to double-check it).
-- Only a hash of the link's secret is kept, so the table alone cannot open a chat. Every link expires and can be revoked.
create table if not exists public.conversation_shares (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  token_hash text not null unique,
  created_by uuid references public.members(id) on delete set null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  views int not null default 0,
  last_viewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists conversation_shares_conv on public.conversation_shares (conversation_id, created_at desc);
-- No policies: the table is read and written only by the server (service role) after it has checked the caller.
alter table public.conversation_shares enable row level security;
