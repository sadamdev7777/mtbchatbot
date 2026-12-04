-- The price-table scenario quotes KK Kundasang figures, so it belongs to that agent only.
update public.test_scenarios t set agent_id = a.id
  from public.agents a where t.key = 'price_types' and t.is_seed and a.company_id = t.company_id and a.name = 'Nura';
