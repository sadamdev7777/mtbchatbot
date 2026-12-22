-- People who write to the number but are not customers (suppliers, advertisers, job seekers).
-- The bot does not answer them, nothing is followed up, and they are left out of the dashboard and reports.
alter table public.conversations add column if not exists not_customer text
  check (not_customer in ('supplier', 'partner', 'other'));
create index if not exists conversations_not_customer_idx on public.conversations (company_id) where not_customer is not null;

create or replace function public.set_not_customer(p_conv uuid, p_type text, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare was text;
begin
  select not_customer into was from public.conversations where id = p_conv for update;
  if was is not distinct from p_type then return; end if;
  if p_type is null then
    update public.conversations set not_customer = null where id = p_conv;
    perform public.add_system_event(p_conv, 'Marked as a customer again', jsonb_build_object('kind', 'not_customer', 'type', null));
    return;
  end if;
  update public.conversations set not_customer = p_type, needs_staff = false, needs_staff_reason = null, needs_staff_since = null,
      ai_pending_since = null, holder_type = case when holder_type = 'ai' then 'none' else holder_type end
    where id = p_conv;
  update public.followup_jobs set status = 'cancelled', result = 'not_customer' where conversation_id = p_conv and status = 'pending';
  update public.ai_drafts set status = 'superseded' where conversation_id = p_conv and status = 'pending';
  perform public.add_system_event(p_conv,
    'Not a customer: ' || case p_type when 'supplier' then 'supplier' when 'partner' then 'partner or advertiser' else 'other' end || coalesce(' (' || nullif(p_reason, '') || ')', '') || '. The bot will not answer or follow up.',
    jsonb_build_object('kind', 'not_customer', 'type', p_type));
end $$;
revoke all on function public.set_not_customer(uuid, text, text) from public, anon, authenticated;
grant execute on function public.set_not_customer(uuid, text, text) to service_role;

create or replace function public.rpc_set_not_customer(p_conv uuid, p_type text) returns void
language plpgsql security definer set search_path = public as $$
declare c public.conversations;
begin
  c := public.require_conversation(p_conv);
  if public.auth_has_role(array['accounts']) then raise exception 'not_allowed' using errcode = '42501'; end if;
  perform public.set_not_customer(p_conv, p_type, null);
  -- A customer after all: the bot looks after the chat again, unless a person holds it.
  if p_type is null then
    update public.conversations set holder_type = 'ai' where id = p_conv and holder_type = 'none' and agent_id is not null;
  end if;
end $$;
revoke all on function public.rpc_set_not_customer(uuid, text) from public, anon;
grant execute on function public.rpc_set_not_customer(uuid, text) to authenticated;

create or replace function public.report_scope_convs(p_team uuid) returns table(id uuid)
language sql stable security definer set search_path to 'public' as $function$
  select c.id from public.conversations c
  where c.company_id = public.auth_company_id()
    and c.not_customer is null
    and (p_team is null or c.team_id = p_team)
    and (
      public.auth_is_admin()
      or (public.auth_has_role(array['team_lead']) and (c.team_id = any(public.auth_team_ids()) or c.holder_member_id = public.auth_member_id()))
      or (public.auth_has_role(array['staff']) and (c.holder_member_id = public.auth_member_id()
          or exists (select 1 from public.messages m where m.conversation_id = c.id and m.sender_member_id = public.auth_member_id())))
    )
$function$;
