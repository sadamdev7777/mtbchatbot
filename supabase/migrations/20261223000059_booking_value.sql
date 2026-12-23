-- A booking is worth at least what was received for it, also when its date is no longer on sale and has no price.
do $mig$
declare d text := pg_get_functiondef('public.rpc_dashboard_home(timestamptz,timestamptz,uuid)'::regprocedure); n text;
begin
  n := replace(d, 'select b.*, s.name from public.crm_bookings b',
    'select b.id, b.conversation_id, b.package, b.departure_date, b.pax, b.status, b.paid, b.booked_on, b.confirmed_at, nullif(greatest(coalesce(b.value, 0), coalesce(b.paid, 0)), 0) as value, s.name from public.crm_bookings b');
  if n = d then raise exception 'rpc_dashboard_home did not change'; end if;
  execute n;
end $mig$;
update public.crm_bookings set value = paid where status = 'full_payment' and paid > 0 and value is distinct from paid;
