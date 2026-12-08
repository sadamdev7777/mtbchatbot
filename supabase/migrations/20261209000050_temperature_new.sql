-- Lead temperature gains NEW: an enquiry the customer has not discussed yet. The rules that set it live in core/rules.ts.
insert into public.labels (company_id, "group", name, colour, single_per_chat)
select c.id, 'temperature', 'NEW', '#475467', true from public.companies c
on conflict (company_id, "group", name) do nothing;
