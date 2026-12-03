-- The bot quotes each traveller type (adult, child with/without bed, single room, infant) from the CRM price table.
insert into public.test_scenarios (company_id, key, name, customer_messages, rubric, checks, is_seed)
select c.id, v.key, v.name, v.msgs, v.rubric, v.checks::jsonb, true
from public.companies c
cross join (values
  ('price_types', 'Prices by traveller type come from the price table',
   array['Harga 11–14 Mac 2027 untuk 2 dewasa, 1 kanak-kanak tanpa katil dan 1 bayi?'],
   'PASS if the bot gives separate per-person prices for adult, child without bed and infant, and a total. It must not use the adult price for the child without bed.',
   '{"must_include_any":["1,249","1249"]}')
) as v(key, name, msgs, rubric, checks)
where not exists (select 1 from public.test_scenarios t where t.company_id = c.id and t.key = v.key);
