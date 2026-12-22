-- The funnel on the dashboard and in the full report counted two steps loosely and differently from each other:
--   "Booking link" (dashboard) matched any outgoing message with the word "lock", so the agent merely asking
--   "boleh saya lock seat?" counted, while the TravelCRM date-and-price link that staff really send did not.
--   "Price given" matched a search that found nothing, and any "RM" + digit (a RM300 deposit, a RM15 meal).
-- Both screens now use the same two definitions.

/** A message that puts a booking link in front of the customer: the agent's seat-lock link, or a TravelCRM dates/booking/invoice link. */
create or replace function public.msg_gives_booking_link(p_type text, p_direction text, p_note boolean, p_body text) returns boolean
language sql immutable as $$
  select coalesce((p_type = 'tool' and p_body like 'Tool: create_seat_lock_link%')
    or (p_direction = 'out' and p_type not in ('tool', 'note', 'event') and not coalesce(p_note, false)
        and p_body ~* 'travelcrm\.co/(destinations|booking|order-invoice)'), false)
$$;

/** A message that gives the customer a package price: a date search that found dates, a package price (RM1,000 and up) written out, or a booking link. */
create or replace function public.msg_gives_price(p_type text, p_direction text, p_note boolean, p_body text) returns boolean
language sql immutable as $$
  select coalesce(public.msg_gives_booking_link(p_type, p_direction, p_note, p_body)
    or (p_type = 'tool' and p_body ~ '^Tool: (search_products|package_prices)' and p_body !~ '· 0 (results|dates)')
    or (p_direction = 'out' and p_type not in ('tool', 'note', 'event', 'template') and not coalesce(p_note, false)
        and p_body ~ 'RM\s?(\d{1,3},\d{3}|\d{4,})'), false)
$$;

do $mig$
declare d text; n text;
  swaps text[][] := array[
    array['rpc_dashboard', $a$((m.type = 'tool' and m.body like 'Tool: search_products%') or (m.direction = 'out' and m.body ~ 'RM\s?\d'))$a$,
      $b$public.msg_gives_price(m.type, m.direction, m.is_internal_note, m.body)$b$],
    array['rpc_dashboard', $a$((m.type = 'tool' and m.body like 'Tool: create_seat_lock_link%') or (m.direction = 'out' and m.body ilike '%lock%'))$a$,
      $b$public.msg_gives_booking_link(m.type, m.direction, m.is_internal_note, m.body)$b$],
    array['rpc_reports', $a$((p.type = 'tool' and p.body like 'Tool: search_products%') or (p.direction = 'out' and p.body ~ 'RM\s?\d'))$a$,
      $b$public.msg_gives_price(p.type, p.direction, p.is_internal_note, p.body)$b$],
    array['rpc_reports', $a$p.type = 'tool' and p.body like 'Tool: create_seat_lock_link%'$a$,
      $b$public.msg_gives_booking_link(p.type, p.direction, p.is_internal_note, p.body)$b$]];
begin
  for i in 1 .. array_length(swaps, 1) loop
    n := swaps[i][1];
    d := pg_get_functiondef(('public.' || n)::regproc);
    if position(swaps[i][3] in d) > 0 then continue; end if; -- already done
    if position(swaps[i][2] in d) = 0 then raise exception 'funnel definition not found in %', n; end if;
    execute replace(d, swaps[i][2], swaps[i][3]);
  end loop;
end $mig$;
