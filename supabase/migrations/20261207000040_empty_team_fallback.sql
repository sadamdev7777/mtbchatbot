-- A chat handed to a team that has no staff at all used to wait for ever ("no staff online") with
-- nobody told. Now it goes to someone in the general team, and when nobody can take it the owners
-- and admins are notified. A team that has staff but none online notifies its lead, or all of its
-- members when it has no lead.
create or replace function public.assign_round_robin(p_conv uuid, p_team uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare c public.conversations; pick uuid; enabled boolean; lead uuid; mname text; tname text; gid uuid; staffed boolean; r record;
begin
  select * into c from public.conversations where id = p_conv for update;
  select ar.enabled into enabled from public.automation_rules ar where ar.company_id = c.company_id and ar.key = 'round_robin';
  update public.conversations set team_id = p_team where id = p_conv;
  select name, lead_member_id into tname, lead from public.teams where id = p_team;
  if coalesce(enabled, true) then
    pick := public.pick_round_robin(p_team, null);
  end if;
  if pick is not null then
    select display_name into mname from public.members where id = pick;
    update public.conversations set holder_type = 'staff', holder_member_id = pick, holder_since = now() where id = p_conv;
    perform public.add_system_event(p_conv, 'Assigned to ' || mname || ' (' || tname || ', round-robin)', jsonb_build_object('kind','assign','member_id',pick,'team_id',p_team));
    perform public.notify_member(pick, case when c.needs_staff then 'needs_staff_assigned' else 'chat_assigned' end,
      'Chat assigned to you', coalesce(c.needs_staff_reason, c.last_message_preview), '/inbox?c=' || p_conv);
    perform public.bump_automation(c.company_id, 'round_robin');
    return pick;
  end if;

  staffed := exists (select 1 from public.team_members tm join public.members m on m.id = tm.member_id where tm.team_id = p_team and m.status = 'active');
  if not staffed then
    -- Nobody belongs to this team: try the general team, keeping the chat's own team for reports.
    select id into gid from public.teams where company_id = c.company_id and is_general and id <> p_team limit 1;
    if gid is not null and coalesce(enabled, true) then pick := public.pick_round_robin(gid, null); end if;
    if pick is not null then
      select display_name into mname from public.members where id = pick;
      update public.conversations set holder_type = 'staff', holder_member_id = pick, holder_since = now() where id = p_conv;
      perform public.add_system_event(p_conv, 'Assigned to ' || mname || ' (the ' || tname || ' team has no staff yet)', jsonb_build_object('kind','assign','member_id',pick,'team_id',p_team));
      perform public.notify_member(pick, 'needs_staff_assigned', 'Chat assigned to you', coalesce(c.needs_staff_reason, c.last_message_preview), '/inbox?c=' || p_conv);
      return pick;
    end if;
    perform public.add_system_event(p_conv, 'Waiting: the ' || tname || ' team has no staff yet. Owners and admins were notified.', jsonb_build_object('kind','assign','team_id',p_team));
    for r in select id from public.members where company_id = c.company_id and role in ('owner','admin') and status = 'active' loop
      perform public.notify_member(r.id, 'needs_staff_assigned', 'Chat waiting: ' || tname || ' has no staff', coalesce(c.needs_staff_reason, c.last_message_preview), '/inbox?c=' || p_conv);
    end loop;
    return null;
  end if;

  perform public.add_system_event(p_conv, 'Waiting in the ' || tname || ' queue (no staff online)', jsonb_build_object('kind','assign','team_id',p_team));
  if lead is not null then
    perform public.notify_member(lead, 'needs_staff_assigned', 'Chat waiting in ' || tname || ' queue', coalesce(c.needs_staff_reason, c.last_message_preview), '/inbox?c=' || p_conv);
  else
    for r in select m.id from public.team_members tm join public.members m on m.id = tm.member_id where tm.team_id = p_team and m.status = 'active' loop
      perform public.notify_member(r.id, 'needs_staff_assigned', 'Chat waiting in ' || tname || ' queue', coalesce(c.needs_staff_reason, c.last_message_preview), '/inbox?c=' || p_conv);
    end loop;
  end if;
  return null;
end $$;
