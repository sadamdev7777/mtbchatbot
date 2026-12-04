-- A general assistant takes any enquiry that no destination assistant was matched to, instead of
-- the three destination buttons or a staff queue. One per company; rest it to go back to the old routing.
alter table public.agents add column is_general boolean not null default false;
create unique index agents_one_general on public.agents (company_id) where is_general;

insert into public.agents (company_id, name, description, destination, persona, team_id, mode, status, travelboost_product_ids, destination_keywords, is_general)
select c.id, 'MTB', 'General enquiries: any destination without its own assistant, and questions about Muslimtravelbug.', 'General enquiries',
  'Pembantu AI am Muslimtravelbug. Mesra, ringkas dan jelas. Fahamkan apa yang pelanggan cari, semak pakej yang ada, dan sambungkan kepada pembantu atau staf yang betul.',
  (select t.id from public.teams t where t.company_id = c.id and t.is_general limit 1), 'auto', 'live', '{}', '{}', true
from public.companies c
where not exists (select 1 from public.agents a where a.company_id = c.id and a.is_general);

-- Scenarios that apply to every assistant, the general one included.
update public.test_scenarios set checks = checks || '{"general":true}'::jsonb where key in ('is_bot', 'unrelated', 'no_rain') and is_seed;
