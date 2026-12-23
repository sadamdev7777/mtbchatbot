-- Confirmed deposits: TravelCRM says which chats became bookings and what has been paid.
-- A deposit is "confirmed" only when TravelCRM shows it; a stage that staff set by hand is shown as not confirmed.
alter table public.integrations drop constraint if exists integrations_key_check;
alter table public.integrations add constraint integrations_key_check check (key in
  ('meta_whatsapp','smtp','web_push','claude','openai','travelboost','travelcrm_bookings','bank_email','hrboost','meta_ads','sleekflow'));
insert into public.integrations (company_id, key) select id, 'travelcrm_bookings' from public.companies on conflict do nothing;

create table if not exists public.crm_bookings (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  code text not null,
  crm_id bigint,
  status text not null,
  package text,
  departure_date date,
  pax int,
  value numeric,           -- estimate: travellers x adult price less the discounts on the booking
  paid numeric,            -- payments approved in TravelCRM
  booked_on date,
  confirmed_at timestamptz, -- when a paid status was first seen (booking date if it was already paid)
  linked_by uuid references public.members(id) on delete set null, -- set when staff linked it by its code
  checked_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (company_id, code)
);
create index if not exists crm_bookings_conv_idx on public.crm_bookings (conversation_id);
alter table public.crm_bookings enable row level security;
create policy crm_bookings_read on public.crm_bookings for select using (public.can_see_conversation_id(conversation_id));
revoke insert, update, delete on public.crm_bookings from anon, authenticated;

-- When each chat's phone number was last looked up (kept apart so a lookup does not touch the conversation).
create table if not exists public.crm_checks (
  conversation_id uuid primary key references public.conversations(id) on delete cascade,
  checked_at timestamptz not null default now()
);
alter table public.crm_checks enable row level security;
revoke all on public.crm_checks from anon, authenticated;

/* The chats whose phone number is due a lookup: customers active in the last 90 days, longest unchecked first. */
create or replace function public.crm_due_chats(p_company uuid, p_limit int)
returns table (conversation_id uuid, phone text, lead_date date)
language sql stable security definer set search_path = public as $$
  select c.id, ct.wa_id, (c.created_at at time zone 'Asia/Kuala_Lumpur')::date
  from public.conversations c join public.contacts ct on ct.id = c.contact_id
  left join public.crm_checks k on k.conversation_id = c.id
  where c.company_id = p_company and c.not_customer is null and c.last_inbound_at > now() - interval '90 days'
    and not exists (select 1 from public.crm_bookings b where b.conversation_id = c.id and b.status = 'full_payment')
    and not coalesce((select co.settings -> 'test_numbers' ? ct.wa_id from public.companies co where co.id = p_company), false)
  order by k.checked_at nulls first, c.last_inbound_at desc limit p_limit
$$;
revoke all on function public.crm_due_chats(uuid, int) from public, anon, authenticated;
grant execute on function public.crm_due_chats(uuid, int) to service_role;

create or replace function public.rpc_dashboard_home(p_from timestamptz, p_to timestamptz, p_team uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb; cid uuid := public.auth_company_id(); tests jsonb;
begin
  if public.auth_member_id() is null or public.auth_has_role(array['accounts']) then raise exception 'not_allowed' using errcode = '42501'; end if;
  select coalesce(settings -> 'test_numbers', '[]') into tests from public.companies where id = cid;
  with scope as materialized (
    select c.id, c.stage, c.status, c.needs_staff, c.needs_staff_since, c.last_inbound_at, c.key_details as kd, coalesce(ct.name, '+' || ct.wa_id) as name
    from public.report_scope_convs(p_team) s join public.conversations c on c.id = s.id join public.contacts ct on ct.id = c.contact_id
    where not tests ? ct.wa_id),
  msgs as materialized (
    select m.conversation_id, m.direction, m.sender_type, m.sender_member_id, m.sender_agent_id, m.type, m.body, m.is_internal_note, m.created_at
    from public.messages m join scope s on s.id = m.conversation_id where m.created_at >= p_from and m.created_at < p_to),
  -- the lowest adult price of each package, promotions taken off while they still have seats
  prices as materialized (
    select p ->> 'id' as pid, regexp_replace(p ->> 'name', '^\d+\.\s*', '') as package,
      min((g -> 'price' ->> 'adult')::numeric - case when coalesce((g ->> 'promoSeats')::int, 0) > 0 then coalesce((g -> 'price' ->> 'discount')::numeric, 0) else 0 end) as price
    from public.provider_cache pc, jsonb_array_elements(pc.data) p, jsonb_array_elements(p -> 'groups') g
    where pc.key like '%/api/products' and coalesce((g -> 'price' ->> 'adult')::numeric, 0) > 0 and (g ->> 'departureDate')::date >= current_date
    group by 1, 2),
  est as materialized (
    select s.*, x.package, pax.n as pax, coalesce((s.kd -> 'trip' ->> 'total')::numeric, pax.n * x.price) as value
    from scope s left join prices x on x.pid = s.kd -> 'product_ids' ->> 0
    left join lateral (select nullif((regexp_match(s.kd ->> 'pax', '\d+'))[1], '')::int as n) pax on true),
  bk as materialized (select b.*, s.name from public.crm_bookings b join scope s on s.id = b.conversation_id),
  confirmed as (select * from bk where status in ('paid_deposit', 'full_payment') and confirmed_at >= p_from and confirmed_at < p_to),
  locked as (select * from bk where status in ('lock_seat', 'unpaid_deposit') and (departure_date is null or departure_date >= current_date)),
  -- marked by hand, and TravelCRM has nothing paid for this chat
  unconfirmed as (select e.* from est e where e.stage in ('booking', 'deposit', 'full_payment') and not exists (
    select 1 from bk b where b.conversation_id = e.id and (b.status in ('paid_deposit', 'full_payment') or (e.stage = 'booking' and b.status in ('lock_seat', 'unpaid_deposit'))))),
  open as materialized (select e.* from est e where e.stage = 'lead' and e.last_inbound_at > now() - interval '60 days' and not exists (
    select 1 from bk b where b.conversation_id = e.id and b.status not in ('cancelled', 'refunded'))),
  first_in as (select conversation_id, min(created_at) as t from msgs where direction = 'in' group by 1),
  gaps as (select
      (select min(o.created_at) from public.messages o where o.conversation_id = f.conversation_id and o.sender_type = 'ai' and o.type = 'text' and o.created_at > f.t) - f.t as ai,
      (select min(o.created_at) from public.messages o where o.conversation_id = f.conversation_id and o.sender_type = 'staff' and not o.is_internal_note and o.created_at > f.t) - f.t as staff
    from first_in f),
  priced as (select distinct conversation_id from msgs where public.msg_gives_price(type, direction, is_internal_note, body)),
  linked as (select distinct conversation_id from msgs where public.msg_gives_booking_link(type, direction, is_internal_note, body)),
  inbound as (select (created_at at time zone 'Asia/Kuala_Lumpur') as t from msgs where direction = 'in'),
  replies as (select * from msgs where direction = 'out' and sender_type in ('ai', 'staff') and type not in ('tool', 'note', 'event') and not is_internal_note)
  select jsonb_build_object(
    'connected', exists (select 1 from public.integrations where company_id = cid and key = 'travelcrm_bookings' and status = 'connected'),
    'synced_at', (select max(k.checked_at) from public.crm_checks k join scope s on s.id = k.conversation_id),
    'needs_staff', (select count(*) from scope where needs_staff and status <> 'closed'),
    'needs_staff_since', (select min(needs_staff_since) from scope where needs_staff and status <> 'closed'),
    'chats', (select count(*) from first_in),
    'confirmed', jsonb_build_object('n', (select count(*) from confirmed), 'value', (select coalesce(sum(value), 0) from confirmed), 'paid', (select coalesce(sum(paid), 0) from confirmed), 'pax', (select coalesce(sum(pax), 0) from confirmed),
      'rows', coalesce((select jsonb_agg(x) from (select conversation_id as id, name, package, pax, departure_date, status, value, paid, confirmed_at from confirmed order by confirmed_at desc limit 6) x), '[]')),
    'unconfirmed', coalesce((select jsonb_agg(x) from (select id, name, package, pax, stage, value from unconfirmed order by array_position(array['full_payment','deposit','booking'], stage), value desc nulls last limit 6) x), '[]'),
    'unconfirmed_n', (select count(*) from unconfirmed),
    'locked', jsonb_build_object('n', (select count(*) from locked), 'value', (select coalesce(sum(value), 0) from locked),
      'rows', coalesce((select jsonb_agg(x) from (select conversation_id as id, name, package, pax, value, booked_on from locked order by booked_on limit 5) x), '[]')),
    'open', jsonb_build_object('n', (select count(*) from open where value > 0), 'value', (select coalesce(sum(value), 0) from open), 'pax', (select coalesce(sum(pax), 0) from open where value > 0),
      'no_trip', (select count(*) from open where value is null),
      'rows', coalesce((select jsonb_agg(x) from (select id, name, package, pax, value, last_inbound_at from open where value > 0 order by value desc limit 6) x), '[]'),
      'trips', coalesce((select jsonb_agg(x) from (select package, count(*) as n, sum(value) as value from open where value > 0 and package is not null group by 1 order by 3 desc limit 7) x), '[]')),
    'funnel', jsonb_build_object('chats', (select count(*) from first_in), 'priced', (select count(*) from priced), 'linked', (select count(*) from linked), 'deposit', (select count(*) from confirmed)),
    'priced_no_link', (select count(*) from priced p where not exists (select 1 from linked l where l.conversation_id = p.conversation_id)),
    'reply_ai_s', (select round(extract(epoch from percentile_cont(0.5) within group (order by ai))) from gaps where ai is not null),
    'reply_staff_s', (select round(extract(epoch from percentile_cont(0.5) within group (order by staff))) from gaps where staff is not null),
    'replies_ai', (select count(*) from replies where sender_type = 'ai'), 'replies_staff', (select count(*) from replies where sender_type = 'staff'),
    'messages_in', (select count(*) from inbound),
    'after_hours', (select count(*) from inbound where extract(hour from t) not between 9 and 17 or extract(isodow from t) = 7),
    'heat', coalesce((select jsonb_agg(jsonb_build_array(d, h, n)) from (select extract(isodow from t)::int as d, (extract(hour from t)::int / 2) * 2 as h, count(*) as n from inbound group by 1, 2) q), '[]'),
    'team', coalesce((select jsonb_agg(x) from (
      select a.name, true as ai, coalesce(a.destination, 'All destinations') as role, count(distinct q.conversation_id) as chats from replies q join public.agents a on a.id = q.sender_agent_id group by a.id, a.name, a.destination
      union all
      select mm.display_name, false, 'Staff', count(distinct q.conversation_id) from replies q join public.members mm on mm.id = q.sender_member_id where q.sender_type = 'staff' group by mm.id, mm.display_name
      order by 4 desc limit 8) x), '[]'),
    'claude', case when public.auth_has_role(array['owner','admin']) then public.claude_cap_state(cid) else null end
  ) into r;
  return r;
end $$;
revoke all on function public.rpc_dashboard_home(timestamptz, timestamptz, uuid) from public, anon;
grant execute on function public.rpc_dashboard_home(timestamptz, timestamptz, uuid) to authenticated;
