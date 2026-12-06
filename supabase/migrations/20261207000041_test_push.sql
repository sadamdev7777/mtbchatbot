-- "Send a test alert": lets a member check that push alerts reach this phone.
create or replace function public.rpc_test_push() returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := public.auth_member_id();
begin
  if me is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  return public.notify_member(me, 'test_alert', 'MTB Inbox alerts work', 'This is how you will be told when a customer needs you.', '/inbox');
end $$;
grant execute on function public.rpc_test_push() to authenticated;
