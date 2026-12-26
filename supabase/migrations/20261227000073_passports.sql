-- Passport copies customers send in the chat, so staff see who is still missing.
-- Only the name and the expiry date are kept. The passport number is never read out or stored.
alter table public.crm_bookings add column if not exists abroad boolean;
alter table public.crm_bookings add column if not exists passports_done_at timestamptz;
alter table public.crm_bookings add column if not exists passports_done_by uuid references public.members(id) on delete set null;
update public.crm_bookings set abroad = false where abroad is null and package ilike 'domesti%';

create table if not exists public.passports (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  message_id uuid references public.messages(id) on delete set null,
  name_key text not null,       -- one row per person, also when the same passport is sent twice
  name text,
  expires_on date,
  readable boolean not null default true,
  created_at timestamptz not null default now(),
  unique (conversation_id, name_key)
);
create index if not exists passports_company_idx on public.passports (company_id);
create index if not exists passports_message_idx on public.passports (message_id);
alter table public.passports enable row level security;
create policy passports_read on public.passports for select to authenticated using (public.can_see_conversation_id(conversation_id));
revoke insert, update, delete on public.passports from anon, authenticated;
revoke all on public.passports from anon;

-- Copies also come by email or by hand: staff can close the list of a booking themselves, and open it again.
create or replace function public.rpc_passports_complete(p_booking uuid, p_done boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.crm_bookings; who text;
begin
  select * into b from public.crm_bookings where id = p_booking and company_id = public.auth_company_id();
  if b.id is null or not public.can_see_conversation_id(b.conversation_id) then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.crm_bookings set passports_done_at = case when p_done then now() end, passports_done_by = case when p_done then public.auth_member_id() end where id = b.id;
  select display_name into who from public.members where id = public.auth_member_id();
  perform public.add_system_event(b.conversation_id, case when p_done then 'All passports marked as received by ' else 'Passport list opened again by ' end || coalesce(who, 'staff') || ' · ' || b.code, '{"kind":"passport"}'::jsonb);
end $$;
revoke all on function public.rpc_passports_complete(uuid, boolean) from public, anon;
grant execute on function public.rpc_passports_complete(uuid, boolean) to authenticated;
