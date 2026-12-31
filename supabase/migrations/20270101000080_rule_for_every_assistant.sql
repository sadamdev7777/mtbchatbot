-- A correction that is a way of working ("only say the itinerary was sent when it was") goes to every assistant, not only the one that slipped.
do $do$
declare src text := pg_get_functiondef('public.rpc_decide_suggestion(uuid,text,jsonb)'::regprocedure); was text; becomes text;
begin
  was := $x$        values (s.company_id, (s.payload ->> 'agent_id')::uuid, 'rule', 'other', pl ->> 'answer', 'live', 'manual', me) returning id into oa;
        ref := jsonb_build_object('agent_lesson_id', oa);$x$;
  becomes := $x$        select s.company_id, a.id, 'rule', 'other', pl ->> 'answer', 'live', 'manual', me from public.agents a
         where a.company_id = s.company_id and (a.id::text = s.payload ->> 'agent_id' or s.payload ->> 'scope' = 'company');
        ref := jsonb_build_object('rule_for', coalesce(s.payload ->> 'scope', 'package'));$x$;
  if position(was in src) = 0 then raise exception 'rpc_decide_suggestion is not the version this expects'; end if;
  execute replace(src, was, becomes);
end $do$;
