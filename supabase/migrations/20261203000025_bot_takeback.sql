-- Hand chats back to the AI agent:
-- 1) "Return to bot" now also queues an AI reply when the customer's last message is unanswered.
-- 2) New automation rule bot_takeback: a staff-held chat whose customer has waited N minutes
--    (default 15) without a staff reply goes back to the AI agent, which answers it.

alter table public.automation_rules drop constraint automation_rules_key_check;
alter table public.automation_rules add constraint automation_rules_key_check
  check (key in ('round_robin','leave','out_of_hours','staff_reminder','auto_close','bot_takeback'));

insert into public.automation_rules (company_id, key, enabled, config)
select id, 'bot_takeback', true, '{"minutes":15}'::jsonb from public.companies
on conflict do nothing;

create or replace function public.init_company() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.integrations (company_id, key)
  select new.id, k from unnest(array['meta_whatsapp','smtp','web_push','claude','travelboost','bank_email','hrboost','meta_ads','sleekflow']) k
  on conflict do nothing;
  insert into public.automation_rules (company_id, key, enabled, config)
  select new.id, k.key, k.enabled, k.config from
   (values ('round_robin', true, '{"online_minutes":15}'::jsonb),
           ('leave', true, '{}'::jsonb),
           ('out_of_hours', true, '{"message":"Terima kasih kerana menghubungi Muslimtravelbug. Staf kami akan membalas esok pagi. Boleh cik kongsikan destinasi dan bulan yang dirancang?"}'::jsonb),
           ('staff_reminder', true, '{"minutes":30,"lead_after_minutes":60}'::jsonb),
           ('auto_close', false, '{"days":7}'::jsonb),
           ('bot_takeback', true, '{"minutes":15}'::jsonb)) as k(key, enabled, config)
  on conflict do nothing;
  return new;
end $$;

/** True when the customer's latest real message has no reply after it. */
create or replace function public.customer_waiting(p_conv uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select m.direction = 'in' from public.messages m
                    where m.conversation_id = p_conv and not m.is_internal_note and m.type <> 'event'
                    order by m.created_at desc limit 1), false);
$$;
revoke execute on function public.customer_waiting(uuid) from public, anon;
grant execute on function public.customer_waiting(uuid) to authenticated, service_role;

create or replace function public.rpc_return_to_bot(p_conv uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.conversations; mname text;
begin
  c := public.require_conversation(p_conv);
  if c.agent_id is null then raise exception 'no_agent_for_chat'; end if;
  select display_name into mname from public.members where id = public.auth_member_id();
  update public.conversations set holder_type = 'ai', holder_member_id = null, holder_since = now(), staff_typing_until = null,
    -- Due at once for the AI sweeper (it waits 45 s after the last customer message).
    ai_pending_since = case when public.customer_waiting(p_conv) then now() - interval '1 minute' else ai_pending_since end
   where id = p_conv;
  perform public.add_system_event(p_conv, mname || ' returned the chat to the bot', jsonb_build_object('kind','holder','holder_type','ai'));
end $$;
