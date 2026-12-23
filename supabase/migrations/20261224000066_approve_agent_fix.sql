-- "passed" was both a variable and a column, so approving always failed once a test existed.
create or replace function public.rpc_approve_agent(p_agent uuid, p_mode text) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare a public.agents; n_passed int; n_total int; v_batch uuid;
begin
  select * into a from public.agents where id = p_agent;
  if a.id is null or a.company_id <> public.auth_company_id() then raise exception 'not_found'; end if;
  if not public.auth_has_role(array['owner']) then raise exception 'only_owner_approves_go_live' using errcode = '42501'; end if;
  select tr.batch_id into v_batch from public.test_runs tr where tr.agent_id = p_agent and tr.context = 'go_live' order by tr.created_at desc limit 1;
  select count(*) filter (where tr.passed), count(*) into n_passed, n_total from public.test_runs tr where tr.batch_id = v_batch;
  if v_batch is null or n_total < 25 or n_passed < n_total then raise exception 'needs_25_of_25 (% of % passed)', coalesce(n_passed, 0), coalesce(n_total, 0); end if;
  update public.agents set status = 'live', mode = p_mode, approved_by = public.auth_member_id(), approved_at = now() where id = p_agent;
end $function$;
