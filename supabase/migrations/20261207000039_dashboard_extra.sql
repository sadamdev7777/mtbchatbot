-- Dashboard: what Claude has cost this month against the cap, and how each destination's
-- enquiries turn into deposits. Same scope rules as rpc_dashboard (staff see their own chats).
create or replace function public.rpc_dashboard_extra(p_from timestamptz, p_to timestamptz, p_team uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb; cid uuid := public.auth_company_id();
begin
  if public.auth_member_id() is null or public.auth_has_role(array['accounts']) then raise exception 'not_allowed' using errcode = '42501'; end if;
  with scope as (select id from public.report_scope_convs(p_team)),
  inbound as (select distinct m.conversation_id from public.messages m join scope s on s.id = m.conversation_id
    where m.direction = 'in' and m.created_at >= p_from and m.created_at < p_to),
  deposits as (select distinct m.conversation_id from public.messages m join scope s on s.id = m.conversation_id
    where m.type = 'event' and m.meta ->> 'kind' = 'stage' and m.meta ->> 'stage' in ('deposit','full_payment') and m.created_at >= p_from and m.created_at < p_to),
  per_agent as (
    select a.id, a.name, coalesce(a.destination, a.name) as destination, a.is_general,
      (select count(*) from inbound i join public.conversations c on c.id = i.conversation_id where c.agent_id = a.id) as enquiries,
      (select count(*) from deposits d join public.conversations c on c.id = d.conversation_id where c.agent_id = a.id) as deposits
    from public.agents a where a.company_id = cid)
  select jsonb_build_object(
    'claude', case when public.auth_has_role(array['owner','admin']) then public.claude_cap_state(cid) else null end,
    'destinations', coalesce((select jsonb_agg(jsonb_build_object('agent_id', id, 'agent', name, 'destination', destination, 'general', is_general, 'enquiries', enquiries, 'deposits', deposits)
        order by deposits desc, enquiries desc) from per_agent where enquiries > 0 or deposits > 0), '[]'::jsonb)
  ) into r;
  return r;
end $$;
grant execute on function public.rpc_dashboard_extra(timestamptz, timestamptz, uuid) to authenticated;
