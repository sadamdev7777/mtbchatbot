-- A chat already waiting for staff keeps one "Needs staff" line. Later runs (for example the drafts written
-- while it waits) only refresh the reason instead of logging the handover again and again.
create or replace function public.set_needs_staff(p_conv uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare already boolean;
begin
  select needs_staff into already from public.conversations where id = p_conv for update;
  update public.conversations
     set needs_staff = true, needs_staff_reason = p_reason,
         needs_staff_since = case when needs_staff then needs_staff_since else now() end
   where id = p_conv;
  if not coalesce(already, false) then
    perform public.add_system_event(p_conv, 'Needs staff: ' || p_reason, jsonb_build_object('kind','needs_staff','reason',p_reason));
  end if;
end $$;
