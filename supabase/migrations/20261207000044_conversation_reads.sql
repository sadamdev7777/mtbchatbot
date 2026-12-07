-- When each staff member last opened a chat, so the inbox can mark chats with customer messages they have not seen.
create table if not exists public.conversation_reads (
  member_id uuid not null references public.members(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (member_id, conversation_id)
);
alter table public.conversation_reads enable row level security;
drop policy if exists conversation_reads_own on public.conversation_reads;
create policy conversation_reads_own on public.conversation_reads for all
  using (member_id = public.auth_member_id()) with check (member_id = public.auth_member_id() and company_id = public.auth_company_id());
grant select, insert, update, delete on public.conversation_reads to authenticated;

-- Everything already in the inbox counts as seen; only what arrives from now on is marked unread.
insert into public.conversation_reads (member_id, conversation_id, company_id, read_at)
select m.id, c.id, c.company_id, now() from public.members m join public.conversations c on c.company_id = m.company_id
where m.status = 'active' and c.status <> 'closed'
on conflict do nothing;
