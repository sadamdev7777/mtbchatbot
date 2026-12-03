-- Return to bot also works on chats the bot handed over (Needs staff, nobody holding): it clears
-- Needs staff, gives the chat to the AI agent and queues a reply to the waiting customer message.
create or replace function public.rpc_return_to_bot(p_conv uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.conversations; mname text;
begin
  c := public.require_conversation(p_conv);
  if c.agent_id is null then raise exception 'no_agent_for_chat'; end if;
  select display_name into mname from public.members where id = public.auth_member_id();
  if c.needs_staff then perform public.clear_needs_staff(p_conv); end if;
  update public.conversations set holder_type = 'ai', holder_member_id = null, holder_since = now(), staff_typing_until = null,
    ai_pending_since = case when public.customer_waiting(p_conv) then now() - interval '1 minute' else ai_pending_since end
   where id = p_conv;
  perform public.add_system_event(p_conv, mname || ' returned the chat to the bot', jsonb_build_object('kind','holder','holder_type','ai'));
end $$;
