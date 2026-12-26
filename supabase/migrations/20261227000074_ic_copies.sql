-- Trips in Malaysia need a copy of every traveller's IC (full name and IC number for the ticket), trips abroad the passport.
-- As with passports only the name is kept: the IC number stays in the picture the customer sent.
alter table public.passports add column if not exists doc_type text not null default 'passport' check (doc_type in ('passport', 'ic'));

create or replace function public.rpc_passports_complete(p_booking uuid, p_done boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.crm_bookings; who text;
begin
  select * into b from public.crm_bookings where id = p_booking and company_id = public.auth_company_id();
  if b.id is null or not public.can_see_conversation_id(b.conversation_id) then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.crm_bookings set passports_done_at = case when p_done then now() end, passports_done_by = case when p_done then public.auth_member_id() end where id = b.id;
  select display_name into who from public.members where id = public.auth_member_id();
  perform public.add_system_event(b.conversation_id, case when p_done then 'All ' || case when b.abroad then 'passports' else 'IC copies' end || ' marked as received by '
    else 'Document list opened again by ' end || coalesce(who, 'staff') || ' · ' || b.code, '{"kind":"passport"}'::jsonb);
end $$;
