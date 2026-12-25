-- The new design is the normal one for everybody, new staff included. Each person can switch to the classic view and back.
alter table public.members alter column new_design set default true;
update public.members set new_design = true where not new_design;
create or replace function public.rpc_set_new_design(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.auth_member_id() is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  update public.members set new_design = p_on where id = public.auth_member_id();
end $$;
revoke all on function public.rpc_set_new_design(boolean) from public, anon;
grant execute on function public.rpc_set_new_design(boolean) to authenticated;
