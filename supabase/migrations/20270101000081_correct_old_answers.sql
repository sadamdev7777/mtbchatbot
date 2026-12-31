-- A manager's answer corrects the saved answers that said otherwise, instead of only switching them off: what else they say stays.
do $do$
declare src text := pg_get_functiondef('public.rpc_decide_suggestion(uuid,text,jsonb)'::regprocedure); was text; becomes text;
begin
  was := $x$          update public.official_answers set status = 'archived'
           where company_id = s.company_id and status = 'active' and id <> oa and id::text in (select jsonb_array_elements_text(s.payload -> 'replaces'));$x$;
  becomes := $x$          update public.official_answers o set status = 'archived'
           where o.company_id = s.company_id and o.status = 'active' and o.id <> oa and o.id::text in (select jsonb_array_elements_text(s.payload -> 'replaces'))
             and not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(pl -> 'updates') = 'array' then pl -> 'updates' else '[]'::jsonb end) u where u ->> 'id' = o.id::text and coalesce(btrim(u ->> 'answer'), '') <> '');
          update public.official_answers o set answer = btrim(u ->> 'answer')
            from jsonb_array_elements(case when jsonb_typeof(pl -> 'updates') = 'array' then pl -> 'updates' else '[]'::jsonb end) u
           where o.company_id = s.company_id and o.status = 'active' and o.id::text = u ->> 'id' and coalesce(btrim(u ->> 'answer'), '') <> ''
             and o.id::text in (select jsonb_array_elements_text(s.payload -> 'replaces'));$x$;
  if position(was in src) = 0 then raise exception 'rpc_decide_suggestion is not the version this expects'; end if;
  execute replace(src, was, becomes);
end $do$;
