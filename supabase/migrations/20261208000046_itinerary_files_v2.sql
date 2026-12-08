-- The itinerary picker also needs each file's package id (to show the package's tour name) and its team (country).
create or replace function public.rpc_itinerary_files_v2()
returns table (id uuid, destination text, file_name text, file_path text, applies_to jsonb, product_id text, country text)
language sql stable security definer set search_path = public as $$
  select i.id, coalesce(a.destination, ''), i.file_name, i.file_path, i.applies_to, i.travelboost_product_id, coalesce(t.name, '')
  from public.itineraries i
  left join public.agents a on a.id = i.agent_id
  left join public.teams t on t.id = a.team_id
  where i.company_id = public.auth_company_id() and i.status = 'active' and i.file_path is not null
  order by coalesce(a.destination, ''), i.file_name;
$$;
revoke all on function public.rpc_itinerary_files_v2() from public, anon;
grant execute on function public.rpc_itinerary_files_v2() to authenticated;
