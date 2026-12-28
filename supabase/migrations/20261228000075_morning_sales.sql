-- Morning report for managers: who filled in the booking form, who paid, and how warm every open customer is.
-- One call returns the numbers and the people behind them, so each number can be opened.
create or replace function public.rpc_morning_sales(p_day date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare co uuid := public.auth_company_id(); today date := (now() at time zone 'Asia/Kuala_Lumpur')::date; r jsonb;
begin
  if co is null or coalesce(public.auth_role(), '') not in ('owner', 'admin', 'team_lead') then raise exception 'not_allowed' using errcode = '42501'; end if;
  r := public.morning_sales(co, coalesce(p_day, today - 1));
  if public.auth_is_admin() then return r; end if;
  -- A team lead gets the same totals, but only the people of their own teams.
  return r || jsonb_build_object(
    'people', coalesce((select jsonb_agg(case when public.can_see_conversation_id((x ->> 'c')::uuid) then x else jsonb_build_object('temp', x -> 'temp') end) from jsonb_array_elements(r -> 'people') x), '[]'::jsonb),
    'waiting', coalesce((select jsonb_agg(case when public.can_see_conversation_id((x ->> 'c')::uuid) then x else x - 'who' - 'c' - 'code' end) from jsonb_array_elements(r -> 'waiting') x), '[]'::jsonb));
end $$;

create or replace function public.morning_sales(p_company uuid, p_day date)
returns jsonb language sql stable security definer set search_path = '' as $$
  with b as (
    select b.*, coalesce(t.name, '') as who from public.crm_bookings b
    join public.conversations c on c.id = b.conversation_id join public.contacts t on t.id = c.contact_id
    where b.company_id = p_company and b.status in ('lock_seat', 'unpaid_deposit', 'paid_deposit', 'full_payment')),
  paid as (select *, (confirmed_at at time zone 'Asia/Kuala_Lumpur')::date as paid_on from b where status in ('paid_deposit', 'full_payment')),
  -- Seats are held 72 hours for a form sent on Friday or Saturday, 48 hours on other days (same rule as core/deposit.ts).
  waiting as (select *, booked_on + case when extract(isodow from booked_on) in (5, 6) then 3 else 2 end as hold_until
    from b where status in ('lock_seat', 'unpaid_deposit') and (departure_date is null or departure_date >= (now() at time zone 'Asia/Kuala_Lumpur')::date)),
  newc as (
    select c.id, a.destination, coalesce(a.is_general, true) as general from public.conversations c left join public.agents a on a.id = c.agent_id
    where c.company_id = p_company and c.not_customer is null and (c.created_at at time zone 'Asia/Kuala_Lumpur')::date = p_day),
  people as (
    select c.id, l.name as temp, cl.reason, coalesce(t.name, '') as who, t.wa_id, c.last_inbound_at,
      coalesce(c.key_details ->> 'package', c.key_details -> 'enquiry' ->> 'package', case when a.is_general then null else a.destination end) as trip,
      nullif(c.key_details ->> 'pax', '') as pax,
      exists (select 1 from public.messages m where m.conversation_id = c.id and m.direction = 'out' and m.body like '%app.travelcrm.co/%/bit%') as has_form
    from public.conversations c
    join public.contacts t on t.id = c.contact_id
    join public.conversation_labels cl on cl.conversation_id = c.id
    join public.labels l on l.id = cl.label_id and l."group" = 'temperature'
    left join public.agents a on a.id = c.agent_id
    where c.company_id = p_company and c.not_customer is null and c.status <> 'closed' and c.stage in ('lead', 'booking', 'lost')
      and not exists (select 1 from b where b.conversation_id = c.id))
  select jsonb_build_object(
    'day', p_day,
    'new_customers', (select count(*) from newc),
    'forms', (select jsonb_build_object('customers', count(distinct conversation_id), 'pax', coalesce(sum(pax), 0), 'value', coalesce(sum(value), 0)) from b where booked_on = p_day),
    'paid', (select jsonb_build_object('customers', count(distinct conversation_id), 'value', coalesce(sum(paid), 0)) from paid where paid_on = p_day),
    'paid_month', (select jsonb_build_object('customers', count(distinct conversation_id), 'value', coalesce(sum(paid), 0)) from paid where date_trunc('month', paid_on) = date_trunc('month', p_day)),
    'waiting', coalesce((select jsonb_agg(jsonb_build_object('c', conversation_id, 'code', code, 'who', who, 'trip', package, 'pax', pax, 'value', value, 'booked_on', booked_on, 'hold_until', hold_until) order by hold_until, value desc nulls last) from waiting), '[]'::jsonb),
    'trips', coalesce((select jsonb_agg(jsonb_build_object('trip', x.trip, 'n', x.n) order by x.n desc, x.trip) from (select case when general then null else destination end as trip, count(*) as n from newc group by 1) x), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('c', id, 'temp', temp, 'reason', reason, 'who', who, 'phone', wa_id, 'trip', trip, 'pax', pax, 'last', last_inbound_at, 'has_form', has_form) order by last_inbound_at desc nulls last) from people), '[]'::jsonb),
    'promo_ends', (select min(v::date) from public.companies c, jsonb_each_text(coalesce(c.settings -> 'promo_until', '{}'::jsonb)) as p(k, v) where c.id = p_company and v::date >= (now() at time zone 'Asia/Kuala_Lumpur')::date)
  )
$$;
revoke all on function public.morning_sales(uuid, date) from public, anon, authenticated;
grant execute on function public.morning_sales(uuid, date) to service_role;
revoke all on function public.rpc_morning_sales(date) from public, anon;
grant execute on function public.rpc_morning_sales(date) to authenticated;
