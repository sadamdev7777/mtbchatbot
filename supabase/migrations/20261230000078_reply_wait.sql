-- Nobody is left waiting in office hours. The wait has its own clock now: before, it lived in the text of "Needs staff",
-- so a chat that already waited for another answer got no new alert and was not picked up by the bot at closing time.
alter table public.conversations add column if not exists reply_wait_since timestamptz; -- customer waits for staff (office hours)
alter table public.conversations add column if not exists bot_covers_since timestamptz; -- staff were late: the bot answers until they step in
create index if not exists conversations_reply_wait_idx on public.conversations (company_id, reply_wait_since) where reply_wait_since is not null;

create or replace function public.office_wait(p_conv uuid, p_text text) returns void
language plpgsql security definer set search_path = public as $$
declare c public.conversations; own public.members; pick uuid; cust text; v_link text := '/inbox?c=' || p_conv; r record;
begin
  select * into c from public.conversations where id = p_conv for update;
  if c.id is null or c.holder_type <> 'ai' then return; end if;
  update public.conversations set reply_wait_since = coalesce(reply_wait_since, now()),
    needs_staff = true, needs_staff_since = case when needs_staff then needs_staff_since else now() end,
    needs_staff_reason = case when needs_staff then needs_staff_reason else 'Reply needed: ' || left(coalesce(nullif(p_text, ''), 'new message'), 110) end
  where id = p_conv;
  if c.reply_wait_since is null then
    perform public.add_system_event(p_conv, 'Office hours: waiting for staff to reply', '{"kind":"office_wait"}'::jsonb);
  end if;
  select * into own from public.members where id = c.owner_member_id;
  if c.team_id is not null and (own.id is null or own.status <> 'active' or own.on_leave_until >= (now() at time zone 'Asia/Kuala_Lumpur')::date) then
    pick := public.next_lead_owner(c.team_id, own.id);
    if pick is not null then
      update public.conversations set owner_member_id = pick where id = p_conv;
      select * into own from public.members where id = pick;
    end if;
  end if;
  -- One alert per ten minutes for a chat, however many lines the customer writes.
  if exists (select 1 from public.notifications n where n.link = v_link and n.event in ('chat_assigned','needs_staff_assigned')
             and (own.id is null or n.member_id = own.id) and n.created_at > now() - interval '10 minutes') then return; end if;
  select coalesce(name, '+' || wa_id) into cust from public.contacts where id = c.contact_id;
  if own.id is not null then
    perform public.notify_member(own.id, 'needs_staff_assigned', cust || ' is waiting for your reply', left(p_text, 140), v_link);
  else
    for r in select tm.member_id from public.team_members tm where tm.team_id = c.team_id loop
      perform public.notify_member(r.member_id, 'needs_staff_assigned', cust || ' is waiting for a reply', left(p_text, 140), v_link);
    end loop;
  end if;
end $$;

-- Any answer to the customer, from staff or the bot, ends the wait.
create or replace function public.end_reply_wait() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.conversations set reply_wait_since = null,
    bot_covers_since = case when new.sender_type = 'staff' then null else bot_covers_since end
  where id = new.conversation_id and (reply_wait_since is not null or (new.sender_type = 'staff' and bot_covers_since is not null));
  return null;
end $$;
revoke all on function public.end_reply_wait() from public, anon, authenticated;
create or replace trigger messages_end_reply_wait after insert on public.messages
  for each row when (new.direction = 'out' and new.sender_type in ('staff','ai') and not new.is_internal_note and new.type not in ('event','tool','note'))
  execute function public.end_reply_wait();

-- Staff not replying for 30 minutes in office hours: the bot answers, the lead stays with its person.
update public.automation_rules set config = jsonb_set(config, '{minutes}', '30') where key = 'bot_takeback';
