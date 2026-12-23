-- Remember which problems in a morning report somebody has already looked at, and which days still have some left.
create table public.report_reviews (
  night_report_id uuid not null references public.night_reports(id) on delete cascade,
  item_key text not null,
  company_id uuid not null references public.companies(id) on delete cascade,
  reviewed_by uuid references public.members(id) on delete set null,
  reviewed_at timestamptz not null default now(),
  primary key (night_report_id, item_key)
);
alter table public.report_reviews enable row level security;
create policy report_reviews_read on public.report_reviews for select using (company_id = public.auth_company_id() and public.auth_has_role(array['owner','admin','team_lead']));
revoke insert, update, delete on public.report_reviews from anon, authenticated;

-- The problems the page shows. The key follows the content, so it survives the report being written again in another order.
create function public.report_findings(p_phases jsonb) returns table (i int, item_key text)
language sql immutable set search_path = '' as $$
  select (x.ord - 1)::int, md5(coalesce(x.f->>'issue','') || '|' || coalesce(x.f->>'conversation_id','') || '|' || coalesce(x.f->>'detail',''))
  from jsonb_array_elements(case when jsonb_typeof(p_phases->'audit'->'findings') = 'array' then p_phases->'audit'->'findings' else '[]'::jsonb end) with ordinality x(f, ord)
  where x.f->>'issue' in ('invented_fact','wrong_seat_claim','unanswered_question','failed_message','price_no_booking_ask','style_break')
$$;

-- Newest first: each report with how many problems it has and how many nobody has reviewed.
create function public.rpc_report_days(p_limit int default 60) returns table (id uuid, report_date date, total int, remaining int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.auth_has_role(array['owner','admin','team_lead']) then raise exception 'not_allowed'; end if;
  return query
  select r.id, r.report_date, count(f.item_key)::int, (count(f.item_key) filter (where v.item_key is null))::int
  from (select n.id, n.report_date, n.phases from public.night_reports n where n.company_id = public.auth_company_id() order by n.report_date desc limit least(greatest(p_limit, 1), 120)) r
  left join lateral public.report_findings(r.phases) f on true
  left join public.report_reviews v on v.night_report_id = r.id and v.item_key = f.item_key
  group by r.id, r.report_date order by r.report_date desc;
end $$;

-- What is reviewed in one report: position in the list, by whom, when.
create function public.rpc_report_reviewed(p_report uuid) returns table (i int, name text, reviewed_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.auth_has_role(array['owner','admin','team_lead']) then raise exception 'not_allowed'; end if;
  return query
  select f.i, m.display_name, v.reviewed_at
  from public.night_reports r cross join lateral public.report_findings(r.phases) f
  join public.report_reviews v on v.night_report_id = r.id and v.item_key = f.item_key
  left join public.members m on m.id = v.reviewed_by
  where r.id = p_report and r.company_id = public.auth_company_id();
end $$;

-- Mark problems reviewed or not. No positions means every problem in those reports.
create function public.rpc_report_review(p_reports uuid[], p_items int[] default null, p_done boolean default true) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid;
begin
  if not public.auth_has_role(array['owner','admin','team_lead']) then raise exception 'not_allowed'; end if;
  select m.id into me from public.members m where m.user_id = auth.uid() and m.company_id = public.auth_company_id();
  if p_done then
    insert into public.report_reviews (night_report_id, item_key, company_id, reviewed_by)
    select distinct r.id, f.item_key, r.company_id, me
    from public.night_reports r cross join lateral public.report_findings(r.phases) f
    where r.id = any(p_reports) and r.company_id = public.auth_company_id() and (p_items is null or f.i = any(p_items))
    on conflict do nothing;
  else
    delete from public.report_reviews v using public.night_reports r, lateral public.report_findings(r.phases) f
    where r.id = any(p_reports) and r.company_id = public.auth_company_id() and v.night_report_id = r.id and v.item_key = f.item_key and (p_items is null or f.i = any(p_items));
  end if;
end $$;

revoke all on function public.report_findings(jsonb), public.rpc_report_days(int), public.rpc_report_reviewed(uuid), public.rpc_report_review(uuid[], int[], boolean) from public, anon, authenticated;
grant execute on function public.rpc_report_days(int), public.rpc_report_reviewed(uuid), public.rpc_report_review(uuid[], int[], boolean) to authenticated;
