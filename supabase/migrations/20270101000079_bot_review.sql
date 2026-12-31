-- Bot review: questions, corrections and wrong information as single items, each with the chat it came from.
-- They stay in "suggestions"; payload.review says what an item is: answer, fix or tell.

-- Staff see the questions about their own packages, and any item somebody asked them about.
create policy suggestions_read_review on public.suggestions for select using (
  company_id = public.auth_company_id() and payload ->> 'review' in ('answer', 'tell') and public.auth_has_role(array['team_lead','staff'])
  and (team_id = any(public.auth_team_ids()) or payload ->> 'asked_id' = public.auth_member_id()::text));

create or replace function public.rpc_decide_suggestion(p_id uuid, p_decision text, p_payload jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.suggestions; pl jsonb; me uuid := public.auth_member_id(); ref jsonb := '{}'; oa uuid; kind_of text;
begin
  select * into s from public.suggestions where id = p_id for update;
  if s.id is null or s.company_id <> public.auth_company_id() then raise exception 'not_found'; end if;
  kind_of := s.payload ->> 'review';
  -- Team leads decide for their own team. Staff only close a correction they sent (or did not need to send) to a customer.
  if not (public.auth_is_admin()
    or (public.auth_has_role(array['team_lead']) and coalesce(s.team_id = any(public.auth_team_ids()), false) and s.kind in ('staff', 'official_answer', 'question'))
    or (coalesce(kind_of, '') = 'tell' and public.auth_has_role(array['team_lead','staff']) and (coalesce(s.team_id = any(public.auth_team_ids()), false) or coalesce(s.payload ->> 'asked_id' = me::text, false)))) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if s.status <> 'pending' and p_decision <> 'rollback' and kind_of is not null then raise exception 'already_decided'; end if;
  -- What the page sends is laid over what is stored, so an item never loses its chat or its kind.
  pl := s.payload || coalesce(p_payload, '{}'::jsonb);

  if p_decision = 'reject' then
    update public.suggestions set status = 'rejected', decided_by = me, decided_at = now(), payload = pl where id = p_id;
    return jsonb_build_object('status', 'rejected');
  end if;

  if p_decision = 'rollback' then
    if not s.auto_applied or s.applied_ref is null then raise exception 'nothing_to_roll_back'; end if;
    if s.applied_ref ? 'knowledge_doc_id' then
      perform public.rollback_knowledge(s.company_id, s.applied_ref ->> 'scope', null, s.applied_ref ->> 'section', me);
    elsif s.applied_ref ? 'official_answer_id' then
      update public.official_answers set status = 'archived' where id = (s.applied_ref ->> 'official_answer_id')::uuid;
    end if;
    update public.suggestions set status = 'rolled_back', decided_by = me, decided_at = now() where id = p_id;
    return jsonb_build_object('status', 'rolled_back');
  end if;

  if p_decision <> 'approve' then raise exception 'bad_decision'; end if;
  case s.kind
    when 'official_answer', 'question' then
      if coalesce(btrim(pl ->> 'answer'), '') = '' then raise exception 'answer_required'; end if;
      if kind_of = 'fix' and pl ->> 'fix_type' = 'rule' then
        insert into public.agent_lessons (company_id, agent_id, kind, situation, reply_text, status, source, created_by)
        values (s.company_id, (s.payload ->> 'agent_id')::uuid, 'rule', 'other', pl ->> 'answer', 'live', 'manual', me) returning id into oa;
        ref := jsonb_build_object('agent_lesson_id', oa);
      else
        insert into public.official_answers (company_id, scope, agent_id, question, answer, source, valid_until)
        values (s.company_id, case when pl ->> 'agent_id' is null then 'company' else 'agent' end, (pl ->> 'agent_id')::uuid, pl ->> 'question', pl ->> 'answer',
                case when s.kind = 'question' or kind_of = 'fix' then 'owner' when pl ->> 'from' = 'staff_chat' then 'staff' else 'night_job' end,
                nullif(pl ->> 'valid_until', '')::date)
        returning id into oa;
        ref := jsonb_build_object('official_answer_id', oa);
        -- The answer it corrects must not stay beside it. Taken from the stored item, never from the caller.
        if kind_of in ('answer', 'fix') and jsonb_typeof(s.payload -> 'replaces') = 'array' then
          update public.official_answers set status = 'archived'
           where company_id = s.company_id and status = 'active' and id <> oa and id::text in (select jsonb_array_elements_text(s.payload -> 'replaces'));
        end if;
      end if;
    when 'style', 'knowledge' then
      perform public.activate_knowledge((pl ->> 'doc_id')::uuid, me);
      ref := jsonb_build_object('knowledge_doc_id', pl ->> 'doc_id');
    when 'staff' then
      if pl ->> 'action' = 'reassign' and pl ->> 'member_id' is not null then
        update public.conversations set holder_type = 'staff', holder_member_id = (pl ->> 'member_id')::uuid, holder_since = now()
         where id = (pl ->> 'conversation_id')::uuid;
        perform public.add_system_event((pl ->> 'conversation_id')::uuid, 'Reassigned from the morning report', jsonb_build_object('kind','assign','member_id', pl ->> 'member_id'));
        perform public.notify_member((pl ->> 'member_id')::uuid, 'needs_staff_assigned', 'Chat assigned to you', pl ->> 'reason', '/inbox?c=' || (pl ->> 'conversation_id'));
      end if;
    when 'label' then
      delete from public.labels where id = (pl ->> 'label_id')::uuid and company_id = s.company_id;
    else null; -- rules are applied by an admin in the Router; approving records the decision
  end case;
  update public.suggestions set status = 'approved', decided_by = me, decided_at = now(), payload = pl, applied_ref = coalesce(applied_ref, '{}'::jsonb) || ref where id = p_id;
  return jsonb_build_object('status', 'approved');
end $$;

-- "I don't know, ask someone else": the item stays open, and that person is told and can see it.
create function public.rpc_ask_about_suggestion(p_id uuid, p_member uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s public.suggestions; m public.members;
begin
  select * into s from public.suggestions where id = p_id for update;
  if s.id is null or s.company_id <> public.auth_company_id() or s.status <> 'pending' or coalesce(s.payload ->> 'review', '') not in ('answer', 'tell') then raise exception 'not_found'; end if;
  if not (public.auth_is_admin() or (public.auth_has_role(array['team_lead','staff']) and (coalesce(s.team_id = any(public.auth_team_ids()), false) or coalesce(s.payload ->> 'asked_id' = public.auth_member_id()::text, false)))) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into m from public.members where id = p_member and company_id = s.company_id and status = 'active' and role <> 'accounts';
  if m.id is null then raise exception 'member_not_found'; end if;
  update public.suggestions set payload = payload || jsonb_build_object('asked_id', m.id, 'asked_name', m.display_name) where id = p_id;
  perform public.notify_member(m.id, 'morning_report', 'Do you know the answer?', left(s.title, 200), '/morning-report/bot');
end $$;

-- Staff know the answer but do not teach the bot themselves: their words wait for a manager, filled in and ready.
create function public.rpc_answer_for_manager(p_id uuid, p_answer text) returns void
language plpgsql security definer set search_path = public as $$
declare s public.suggestions; me public.members;
begin
  select * into me from public.members where id = public.auth_member_id();
  select * into s from public.suggestions where id = p_id for update;
  if s.id is null or s.company_id <> public.auth_company_id() or s.status <> 'pending' or coalesce(s.payload ->> 'review', '') <> 'answer' then raise exception 'not_found'; end if;
  if not (public.auth_is_admin() or (public.auth_has_role(array['team_lead','staff']) and (coalesce(s.team_id = any(public.auth_team_ids()), false) or coalesce(s.payload ->> 'asked_id' = me.id::text, false)))) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if coalesce(btrim(p_answer), '') = '' then raise exception 'answer_required'; end if;
  update public.suggestions set payload = payload || jsonb_build_object('draft', left(btrim(p_answer), 1500), 'draft_by', me.display_name) where id = p_id;
end $$;

revoke all on function public.rpc_ask_about_suggestion(uuid, uuid), public.rpc_answer_for_manager(uuid, text) from public, anon;
grant execute on function public.rpc_ask_about_suggestion(uuid, uuid), public.rpc_answer_for_manager(uuid, text) to authenticated;
