-- How far each package agent's itinerary review has got: questions asked by the extraction, how many
-- staff answered, and whether those answers were written into what the bot knows.
create or replace function public.rpc_itinerary_review()
returns table (agent_id uuid, files int, questions int, answered int, applied boolean, next_itinerary_id uuid)
language sql stable security definer set search_path = public as $$
  with q as (
    select itinerary_id, count(*)::int as total, (count(*) filter (where coalesce(answer, '') <> ''))::int as answered
    from public.itinerary_questions where company_id = public.auth_company_id() group by 1
  ), it as (
    select i.id, i.agent_id, i.created_at, coalesce(q.total, 0) as total, coalesce(q.answered, 0) as answered,
      (coalesce(q.total, 0) = 0 or coalesce(k.content, '') like '%Clarifications confirmed by staff%') as applied
    from public.itineraries i
    left join q on q.itinerary_id = i.id
    left join public.knowledge_docs k on k.id = i.knowledge_doc_id
    where i.company_id = public.auth_company_id() and i.status in ('active', 'ready', 'needs_answers')
  )
  select a.id, count(it.id)::int, coalesce(sum(it.total), 0)::int, coalesce(sum(it.answered), 0)::int,
    coalesce(bool_and(it.applied), false),
    (array_agg(it.id order by (it.answered < it.total) desc, it.applied, it.created_at) filter (where it.answered < it.total or not it.applied))[1]
  from public.agents a
  left join it on it.agent_id = a.id
  where a.company_id = public.auth_company_id() and a.is_general is not true
  group by a.id;
$$;
revoke all on function public.rpc_itinerary_review() from public, anon;
grant execute on function public.rpc_itinerary_review() to authenticated;
