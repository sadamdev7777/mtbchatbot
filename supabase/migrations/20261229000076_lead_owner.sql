-- Every lead belongs to one person. New chats go round the staff of their team in turn, and staff see only their own.
-- holder = who answers right now (the bot or a person); owner = whose lead it is, also while the bot answers.
alter table public.conversations add column if not exists owner_member_id uuid references public.members(id) on delete set null;
create index if not exists conversations_owner_idx on public.conversations (owner_member_id);
alter table public.team_members add column if not exists last_lead_at timestamptz;

-- ---------- who sees a chat ----------
create or replace function public.can_see_conversation(c_company uuid, c_team uuid, c_holder uuid, c_owner uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(c_company = public.auth_company_id() and (
    public.auth_is_admin()
    or (public.auth_has_role(array['team_lead','staff']) and (c_holder = public.auth_member_id() or c_owner = public.auth_member_id()))
    or (public.auth_has_role(array['team_lead']) and (c_team is null or c_team = any(public.auth_team_ids())))
    -- a chat that belongs to nobody yet is open to the whole team
    or (public.auth_has_role(array['staff']) and c_owner is null and (c_team is null or c_team = any(public.auth_team_ids())))
  ), false)
$$;
revoke all on function public.can_see_conversation(uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.can_see_conversation(uuid, uuid, uuid, uuid) to authenticated, service_role;

create or replace function public.can_see_conversation_id(conv uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.conversations c where c.id = conv
    and public.can_see_conversation(c.company_id, c.team_id, c.holder_member_id, c.owner_member_id))
$$;

create or replace function public.can_see_contact(ct_company uuid, ct_id uuid, ct_owner uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(ct_company = public.auth_company_id() and (
    public.auth_is_admin()
    or (public.auth_has_role(array['team_lead','staff']) and (
      ct_owner = public.auth_member_id()
      or exists (select 1 from public.conversations c where c.contact_id = ct_id
                 and public.can_see_conversation(c.company_id, c.team_id, c.holder_member_id, c.owner_member_id))
    ))
  ), false)
$$;

create or replace function public.require_conversation(p_conv uuid)
returns public.conversations language plpgsql security definer set search_path = public as $$
declare c public.conversations;
begin
  select * into c from public.conversations where id = p_conv;
  if c.id is null or not public.can_see_conversation(c.company_id, c.team_id, c.holder_member_id, c.owner_member_id) then
    raise exception 'conversation_not_found' using errcode = '42501';
  end if;
  return c;
end $$;

create or replace function public.rpc_bulk_label(p_contacts uuid[], p_label uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare cv record; n int := 0;
begin
  if not public.auth_has_role(array['owner','admin','team_lead']) then raise exception 'not_allowed' using errcode = '42501'; end if;
  for cv in select c.id from public.conversations c join public.contacts ct on ct.id = c.contact_id
            where ct.id = any(p_contacts) and ct.company_id = public.auth_company_id()
              and public.can_see_conversation(c.company_id, c.team_id, c.holder_member_id, c.owner_member_id) loop
    perform public.apply_label(cv.id, p_label, 'staff', public.auth_member_id(), null, 'bulk', true);
    n := n + 1;
  end loop;
  return n;
end $$;

alter policy conversations_read on public.conversations
  using (public.can_see_conversation(company_id, team_id, holder_member_id, owner_member_id));

create or replace function public.report_scope_convs(p_team uuid)
returns table(id uuid) language sql stable security definer set search_path = public as $$
  select c.id from public.conversations c
  where c.company_id = public.auth_company_id()
    and c.not_customer is null
    and (p_team is null or c.team_id = p_team)
    and (
      public.auth_is_admin()
      or (public.auth_has_role(array['team_lead']) and (c.team_id = any(public.auth_team_ids()) or c.holder_member_id = public.auth_member_id() or c.owner_member_id = public.auth_member_id()))
      or (public.auth_has_role(array['staff']) and (c.holder_member_id = public.auth_member_id() or c.owner_member_id = public.auth_member_id()
          or exists (select 1 from public.messages m where m.conversation_id = c.id and m.sender_member_id = public.auth_member_id())))
    )
$$;

-- ---------- alerts: never about a chat the person cannot open ----------
create or replace function public.member_can_see(p_member uuid, p_conv uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members m join public.conversations c on c.id = p_conv and c.company_id = m.company_id
    where m.id = p_member and (
      m.role in ('owner','admin','accounts') or c.holder_member_id = m.id or c.owner_member_id = m.id
      or ((m.role = 'team_lead' or c.owner_member_id is null)
          and (c.team_id is null or exists (select 1 from public.team_members tm where tm.member_id = m.id and tm.team_id = c.team_id)))))
$$;
revoke all on function public.member_can_see(uuid, uuid) from public, anon, authenticated;
grant execute on function public.member_can_see(uuid, uuid) to service_role;

create or replace function public.notify_member(p_member uuid, p_event text, p_title text, p_body text, p_link text)
returns uuid language plpgsql security definer set search_path = public as $$
declare nid uuid; cid uuid; conv uuid := substring(p_link from '^/inbox\?c=([0-9a-f-]{36})')::uuid;
begin
  select company_id into cid from public.members where id = p_member and status = 'active';
  if cid is null then return null; end if;
  if conv is not null and not public.member_can_see(p_member, conv) then return null; end if;
  insert into public.notifications (company_id, member_id, event, title, body, link)
  values (cid, p_member, p_event, p_title, p_body, p_link) returning id into nid;
  return nid;
end $$;

-- ---------- whose turn is it ----------
-- The person in the team who got a lead longest ago. Skips people on leave; someone who has not opened the app for
-- three days only gets a lead when nobody else can.
create or replace function public.next_lead_owner(p_team uuid, p_exclude uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare pick uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('lead:' || p_team::text, 0));
  select m.id into pick
  from public.team_members tm join public.members m on m.id = tm.member_id
  where tm.team_id = p_team and m.status = 'active' and m.role in ('staff','team_lead','admin')
    and (m.on_leave_until is null or m.on_leave_until < (now() at time zone 'Asia/Kuala_Lumpur')::date)
    and m.id is distinct from p_exclude
  order by coalesce(m.last_seen_at > now() - interval '3 days', false) desc, tm.last_lead_at nulls first, m.created_at
  limit 1;
  if pick is not null then
    update public.team_members set last_lead_at = clock_timestamp() where team_id = p_team and member_id = pick;
  end if;
  return pick;
end $$;
revoke all on function public.next_lead_owner(uuid, uuid) from public, anon, authenticated;
grant execute on function public.next_lead_owner(uuid, uuid) to service_role;

create or replace function public.conversation_lead_owner() returns trigger
language plpgsql security definer set search_path = public as $$
declare pick uuid; gid uuid;
begin
  if tg_op = 'UPDATE' and new.team_id is not distinct from old.team_id and new.not_customer is not distinct from old.not_customer
     and new.holder_member_id is not distinct from old.holder_member_id then return new; end if;
  if new.not_customer is not null then return new; end if;
  if tg_op = 'INSERT' and new.owner_member_id is null then
    select ct.owner_member_id into new.owner_member_id from public.contacts ct join public.members m on m.id = ct.owner_member_id and m.status = 'active' where ct.id = new.contact_id;
  end if;
  -- somebody chose the person in this same change
  if tg_op = 'UPDATE' and new.owner_member_id is not null and new.owner_member_id is distinct from old.owner_member_id then return new; end if;
  if new.owner_member_id is null and new.holder_type = 'staff' and new.holder_member_id is not null then
    new.owner_member_id := new.holder_member_id;
    return new;
  end if;
  if new.team_id is null or (tg_op = 'UPDATE' and new.owner_member_id is not null and new.team_id is not distinct from old.team_id) then return new; end if;
  -- The customer moved to another trip: the lead stays with its person when they are in that team too, or once staff have talked to the customer.
  if new.owner_member_id is not null and (new.last_staff_reply_at is not null
     or exists (select 1 from public.team_members tm join public.members m on m.id = tm.member_id and m.status = 'active'
                where tm.team_id = new.team_id and tm.member_id = new.owner_member_id)) then return new; end if;
  if not coalesce((select ar.enabled from public.automation_rules ar where ar.company_id = new.company_id and ar.key = 'round_robin'), true) then return new; end if;
  pick := public.next_lead_owner(new.team_id);
  if pick is null and not exists (select 1 from public.team_members tm join public.members m on m.id = tm.member_id where tm.team_id = new.team_id and m.status = 'active') then
    select id into gid from public.teams where company_id = new.company_id and is_general and id <> new.team_id limit 1;
    if gid is not null then pick := public.next_lead_owner(gid); end if;
  end if;
  new.owner_member_id := coalesce(pick, new.owner_member_id);
  return new;
end $$;

create or replace function public.conversation_lead_given() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text; cust text; tname text;
begin
  update public.contacts set owner_member_id = new.owner_member_id where id = new.contact_id and owner_member_id is distinct from new.owner_member_id;
  if new.owner_member_id is null or coalesce(current_setting('app.quiet_leads', true), '') = '1' then return null; end if;
  -- "took over" and "assigned to" already say it and send their own alert
  if new.holder_type = 'staff' and new.holder_member_id = new.owner_member_id then return null; end if;
  select display_name into who from public.members where id = new.owner_member_id;
  select name into tname from public.teams where id = new.team_id;
  select coalesce(name, '+' || wa_id) into cust from public.contacts where id = new.contact_id;
  perform public.add_system_event(new.id, 'Lead given to ' || who || coalesce(' (' || tname || ')', ''), jsonb_build_object('kind', 'lead_owner', 'member_id', new.owner_member_id, 'team_id', new.team_id));
  if new.owner_member_id is distinct from public.auth_member_id() then
    perform public.notify_member(new.owner_member_id, 'chat_assigned', 'New lead: ' || cust, coalesce(new.last_message_preview, tname), '/inbox?c=' || new.id);
  end if;
  return null;
end $$;

create or replace function public.contact_owner_to_chats() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.conversations set owner_member_id = new.owner_member_id where contact_id = new.id and owner_member_id is distinct from new.owner_member_id;
  return null;
end $$;

create or replace trigger conversations_lead_owner before insert or update on public.conversations
  for each row execute function public.conversation_lead_owner();
create or replace trigger conversations_lead_given_ins after insert on public.conversations
  for each row when (new.owner_member_id is not null) execute function public.conversation_lead_given();
create or replace trigger conversations_lead_given_upd after update on public.conversations
  for each row when (old.owner_member_id is distinct from new.owner_member_id) execute function public.conversation_lead_given();
create or replace trigger contacts_owner_to_chats after update of owner_member_id on public.contacts
  for each row when (old.owner_member_id is distinct from new.owner_member_id) execute function public.contact_owner_to_chats();
revoke all on function public.conversation_lead_owner() from public, anon, authenticated;
revoke all on function public.conversation_lead_given() from public, anon, authenticated;
revoke all on function public.contact_owner_to_chats() from public, anon, authenticated;

-- ---------- the bot needs a person: the lead's own person first ----------
create or replace function public.assign_round_robin(p_conv uuid, p_team uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare c public.conversations; pick uuid; enabled boolean; lead uuid; mname text; tname text; gid uuid; staffed boolean; r record; own public.members; mins int;
begin
  perform 1 from public.conversations where id = p_conv for update;
  update public.conversations set team_id = p_team where id = p_conv;
  select * into c from public.conversations where id = p_conv;
  select ar.enabled, coalesce((ar.config ->> 'online_minutes')::int, 15) into enabled, mins from public.automation_rules ar where ar.company_id = c.company_id and ar.key = 'round_robin';
  select name, lead_member_id into tname, lead from public.teams where id = p_team;

  if coalesce(enabled, true) and c.owner_member_id is not null then
    select * into own from public.members where id = c.owner_member_id;
    if own.status <> 'active' or own.on_leave_until >= (now() at time zone 'Asia/Kuala_Lumpur')::date then
      pick := public.next_lead_owner(p_team, own.id);
      if pick is not null then
        update public.conversations set owner_member_id = pick where id = p_conv;
        select * into own from public.members where id = pick;
      else
        own := null; -- nobody else in the team: the queue below tells whoever can help
      end if;
    end if;
    if own.id is not null then
      if own.last_seen_at > now() - make_interval(mins => coalesce(mins, 15)) then
        update public.conversations set holder_type = 'staff', holder_member_id = own.id, holder_since = now() where id = p_conv;
        perform public.add_system_event(p_conv, 'Assigned to ' || own.display_name || ' (' || tname || ')', jsonb_build_object('kind','assign','member_id',own.id,'team_id',p_team));
        perform public.notify_member(own.id, case when c.needs_staff then 'needs_staff_assigned' else 'chat_assigned' end,
          'Your customer needs you', coalesce(c.needs_staff_reason, c.last_message_preview), '/inbox?c=' || p_conv);
        perform public.bump_automation(c.company_id, 'round_robin');
        return own.id;
      end if;
      perform public.add_system_event(p_conv, 'Waiting for ' || own.display_name || ' (not online)', jsonb_build_object('kind','assign','member_id',own.id,'team_id',p_team));
      perform public.notify_member(own.id, 'needs_staff_assigned', 'Your customer needs you', coalesce(c.needs_staff_reason, c.last_message_preview), '/inbox?c=' || p_conv);
      return null;
    end if;
  end if;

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

-- ---------- moving a lead by hand ----------
create or replace function public.rpc_assign(p_conv uuid, p_member uuid, p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.conversations; me uuid := public.auth_member_id(); tname text; mname text; moved boolean;
begin
  c := public.require_conversation(p_conv);
  if not (public.auth_has_role(array['owner','admin','team_lead']) or c.holder_member_id = me or c.owner_member_id = me) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_member is not null and not exists (select 1 from public.members where id = p_member and company_id = c.company_id and status = 'active') then
    raise exception 'member_not_found';
  end if;
  if p_team is not null and not exists (select 1 from public.teams where id = p_team and company_id = c.company_id) then
    raise exception 'team_not_found';
  end if;
  moved := p_member is null and p_team is not null and p_team is distinct from c.team_id;
  update public.conversations set
    team_id = coalesce(p_team, team_id),
    -- to another team without a name: the next person in that team gets it
    owner_member_id = case when p_member is not null then p_member when moved then null else owner_member_id end,
    holder_type = case when p_member is not null then 'staff' when moved and holder_type = 'staff' then 'none' else holder_type end,
    holder_member_id = case when p_member is not null then p_member when moved then null else holder_member_id end,
    holder_since = case when p_member is not null or moved then now() else holder_since end
  where id = p_conv;
  if moved and c.holder_type = 'staff' then
    update public.conversations set holder_type = 'staff', holder_member_id = owner_member_id where id = p_conv and owner_member_id is not null;
  end if;
  select name into tname from public.teams where id = p_team;
  select display_name into mname from public.members where id = p_member;
  perform public.add_system_event(p_conv,
    'Assigned to ' || coalesce(mname, '') || case when tname is not null then ' (' || tname || ')' else '' end,
    jsonb_build_object('kind','assign','member_id',p_member,'team_id',p_team));
  if p_member is not null and p_member <> me then
    perform public.notify_member(p_member,
      case when c.needs_staff then 'needs_staff_assigned' else 'chat_assigned' end,
      'Chat assigned to you', coalesce(c.needs_staff_reason, c.last_message_preview), '/inbox?c=' || p_conv);
  end if;
end $$;

-- Gives the lead to someone else without stopping the bot.
create or replace function public.rpc_set_lead_owner(p_conv uuid, p_member uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.conversations;
begin
  c := public.require_conversation(p_conv);
  if not (public.auth_has_role(array['owner','admin','team_lead']) or c.owner_member_id = public.auth_member_id()) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.members where id = p_member and company_id = c.company_id and status = 'active' and role <> 'accounts') then raise exception 'member_not_found'; end if;
  if c.owner_member_id is not distinct from p_member then return; end if;
  update public.conversations set owner_member_id = p_member,
    holder_member_id = case when holder_type = 'staff' and holder_member_id = c.owner_member_id then p_member else holder_member_id end
  where id = p_conv;
end $$;
revoke all on function public.rpc_set_lead_owner(uuid, uuid) from public, anon;
grant execute on function public.rpc_set_lead_owner(uuid, uuid) to authenticated;

-- Someone leaves: their open leads go round the rest of each team, with one alert per person.
create or replace function public.share_leads(p_member uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare c record; pick uuid; n int := 0; got jsonb := '{}'; k text;
begin
  perform set_config('app.quiet_leads', '1', true);
  for c in select id, team_id from public.conversations where owner_member_id = p_member and not_customer is null and status <> 'closed' order by last_inbound_at nulls first loop
    pick := case when c.team_id is null then null else public.next_lead_owner(c.team_id, p_member) end;
    update public.conversations set owner_member_id = pick where id = c.id;
    if pick is not null then got := jsonb_set(got, array[pick::text], to_jsonb(coalesce((got ->> pick::text)::int, 0) + 1)); end if;
    n := n + 1;
  end loop;
  perform set_config('app.quiet_leads', '', true);
  for k in select jsonb_object_keys(got) loop
    perform public.notify_member(k::uuid, 'chat_assigned', 'More leads for you', (got ->> k) || ' leads of a colleague who left are now yours.', '/inbox?tab=mine');
  end loop;
  return n;
end $$;
revoke all on function public.share_leads(uuid) from public, anon, authenticated;
grant execute on function public.share_leads(uuid) to service_role;

-- ---------- chats that already exist, without alerts ----------
do $$
declare c record; who uuid;
begin
  perform set_config('app.quiet_leads', '1', true);
  for c in select v.id, v.team_id, v.holder_type, v.holder_member_id from public.conversations v
           where v.owner_member_id is null and v.not_customer is null and v.team_id is not null order by v.created_at loop
    -- the person holding it, else the last person who wrote to the customer, else whose turn it is (never the company owner)
    select m.id into who from public.members m where m.id = c.holder_member_id and c.holder_type = 'staff' and m.status = 'active' and m.role <> 'owner';
    if who is null then
      select x.sender_member_id into who from public.messages x join public.members m on m.id = x.sender_member_id and m.status = 'active' and m.role not in ('owner','accounts')
      where x.conversation_id = c.id and x.sender_type = 'staff' and not x.is_internal_note order by x.created_at desc limit 1;
    end if;
    if who is null then who := public.next_lead_owner(c.team_id); end if;
    if who is not null then update public.conversations set owner_member_id = who where id = c.id; end if;
  end loop;
  perform set_config('app.quiet_leads', '', true);
end $$;
