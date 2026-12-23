-- An alert about a chat has done its job once staff answered the chat, took it or closed it: mark it read for everybody.
create index if not exists notifications_unread_link on public.notifications (link) where read_at is null;

create or replace function public.clear_chat_notifications() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (old.needs_staff and not new.needs_staff)
     or (new.status = 'closed' and old.status is distinct from 'closed')
     or (new.last_staff_reply_at is distinct from old.last_staff_reply_at) then
    update public.notifications set read_at = now()
    where read_at is null and company_id = new.company_id and link = '/inbox?c=' || new.id::text
      and event in ('needs_staff_assigned', 'team_unanswered', 'customer_replied');
  end if;
  return null;
end $$;
revoke all on function public.clear_chat_notifications() from public, anon, authenticated;
create trigger conversations_clear_notifications after update of needs_staff, status, last_staff_reply_at on public.conversations
  for each row execute function public.clear_chat_notifications();

-- Only the newest morning report stays unread; the report page itself lists the older days that are not reviewed.
create or replace function public.clear_old_report_notifications() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.notifications set read_at = now()
  where read_at is null and member_id = new.member_id and event = 'morning_report' and id <> new.id and created_at <= new.created_at;
  return null;
end $$;
revoke all on function public.clear_old_report_notifications() from public, anon, authenticated;
create trigger notifications_clear_old_reports after insert on public.notifications
  for each row when (new.event = 'morning_report') execute function public.clear_old_report_notifications();

-- The pile there is today, by the same rules.
update public.notifications n set read_at = now()
from public.conversations c
where n.read_at is null and n.link = '/inbox?c=' || c.id::text and not c.needs_staff
  and n.event in ('needs_staff_assigned', 'team_unanswered', 'customer_replied');
update public.notifications n set read_at = now()
where n.read_at is null and n.event = 'morning_report'
  and exists (select 1 from public.notifications x where x.member_id = n.member_id and x.event = 'morning_report' and x.created_at > n.created_at);
