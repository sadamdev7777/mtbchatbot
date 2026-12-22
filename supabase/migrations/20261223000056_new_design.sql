-- The new inbox design is switched on per person, so one account can try it while everybody else keeps the old one.
alter table public.members add column if not exists new_design boolean not null default false;

create or replace function public.rpc_me() returns jsonb
language sql stable security definer set search_path to 'public' as $function$
  select jsonb_build_object(
    'member_id', m.id, 'company_id', m.company_id, 'role', m.role, 'display_name', m.display_name,
    'email', m.email, 'company_name', c.name, 'team_ids', public.auth_team_ids(), 'new_design', m.new_design)
  from public.members m join public.companies c on c.id = m.company_id
  where m.id = public.auth_member_id()
$function$;

create or replace function public.rpc_set_new_design(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.auth_has_role(array['owner']) then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.members set new_design = p_on where id = public.auth_member_id();
end $$;
revoke all on function public.rpc_set_new_design(boolean) from public, anon;
grant execute on function public.rpc_set_new_design(boolean) to authenticated;
