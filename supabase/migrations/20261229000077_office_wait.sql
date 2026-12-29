-- Agents on "Follow schedule": staff answer in office hours, the bot answers when the office is closed.
-- In office hours a new customer message marks the chat "Reply needed" and alerts the lead's own person.
create or replace function public.office_wait(p_conv uuid, p_text text) returns void
language plpgsql security definer set search_path = public as $$
declare c public.conversations; own public.members; pick uuid; cust text; v_link text := '/inbox?c=' || p_conv; r record;
begin
  select * into c from public.conversations where id = p_conv for update;
  if c.id is null or c.needs_staff or c.holder_type <> 'ai' then return; end if;
  update public.conversations set needs_staff = true, needs_staff_since = now(), needs_staff_reason = 'Reply needed: ' || left(coalesce(nullif(p_text, ''), 'new message'), 110) where id = p_conv;
  perform public.add_system_event(p_conv, 'Office hours: waiting for staff to reply', '{"kind":"office_wait"}'::jsonb);
  select * into own from public.members where id = c.owner_member_id;
  if c.team_id is not null and (own.id is null or own.status <> 'active' or own.on_leave_until >= (now() at time zone 'Asia/Kuala_Lumpur')::date) then
    pick := public.next_lead_owner(c.team_id, own.id);
    if pick is not null then
      update public.conversations set owner_member_id = pick where id = p_conv;
      select * into own from public.members where id = pick;
    end if;
  end if;
  select coalesce(name, '+' || wa_id) into cust from public.contacts where id = c.contact_id;
  if own.id is not null then
    -- "New lead" just told them about the same message
    if not exists (select 1 from public.notifications n where n.member_id = own.id and n.link = v_link and n.event = 'chat_assigned' and n.created_at > now() - interval '3 minutes') then
      perform public.notify_member(own.id, 'needs_staff_assigned', cust || ' is waiting for your reply', left(p_text, 140), v_link);
    end if;
  else
    for r in select tm.member_id from public.team_members tm where tm.team_id = c.team_id loop
      perform public.notify_member(r.member_id, 'needs_staff_assigned', cust || ' is waiting for a reply', left(p_text, 140), v_link);
    end loop;
  end if;
end $$;
revoke all on function public.office_wait(uuid, text) from public, anon, authenticated;
grant execute on function public.office_wait(uuid, text) to service_role;

-- A draft writes tool rows after the customer's message; they are not an answer.
create or replace function public.customer_waiting(p_conv uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select m.direction = 'in' from public.messages m
                    where m.conversation_id = p_conv and not m.is_internal_note and m.type not in ('event','tool','note')
                    order by m.created_at desc limit 1), false);
$$;
