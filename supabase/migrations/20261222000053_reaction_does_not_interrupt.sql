-- A 👍 (or an edited message) that arrives while the bot is still sending its answer must not cut that answer off.
create or replace function public.ai_try_commit(p_conv uuid, p_run_started_at timestamptz, p_agent uuid) returns text
language plpgsql security definer set search_path to 'public' as $function$
declare c public.conversations;
begin
  select * into c from public.conversations where id = p_conv for update;
  if c.id is null then return 'not_found'; end if;
  if c.holder_type <> 'ai' or c.agent_id is distinct from p_agent then return 'not_ai_holder'; end if;
  if c.staff_typing_until is not null and c.staff_typing_until > now() then return 'staff_typing'; end if;
  if exists (select 1 from public.messages m where m.conversation_id = p_conv and m.sender_type = 'staff'
             and not m.is_internal_note and m.created_at >= p_run_started_at) then return 'staff_sent'; end if;
  if exists (select 1 from public.messages m where m.conversation_id = p_conv and m.direction = 'in'
             and m.type not in ('reaction', 'unsupported') and m.created_at > p_run_started_at) then return 'newer_inbound'; end if;
  return 'ok';
end $function$;
