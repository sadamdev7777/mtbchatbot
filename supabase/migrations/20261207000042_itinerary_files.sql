-- The itinerary files staff can send from the reply box. Reading the itineraries table itself stays
-- with owners, admins and team leads; this exposes only what is needed to pick a file and send it.
create or replace function public.rpc_itinerary_files()
returns table (id uuid, destination text, file_name text, file_path text, applies_to jsonb)
language sql stable security definer set search_path = public as $$
  select i.id, coalesce(a.destination, ''), i.file_name, i.file_path, i.applies_to
  from public.itineraries i
  left join public.agents a on a.id = i.agent_id
  where i.company_id = public.auth_company_id() and i.status = 'active' and i.file_path is not null
  order by coalesce(a.destination, ''), i.file_name;
$$;
revoke all on function public.rpc_itinerary_files() from public, anon;
grant execute on function public.rpc_itinerary_files() to authenticated;
