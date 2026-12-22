-- Voice notes: an OpenAI key kept in the vault like the other integrations.
alter table public.integrations drop constraint if exists integrations_key_check;
alter table public.integrations add constraint integrations_key_check check (key in
  ('meta_whatsapp', 'smtp', 'web_push', 'claude', 'openai', 'travelboost', 'bank_email', 'hrboost', 'meta_ads', 'sleekflow'));
insert into public.integrations (company_id, key) select id, 'openai' from public.companies on conflict (company_id, key) do nothing;

-- The bot takes a chat back after an hour without a staff reply (was 15 minutes).
update public.automation_rules set config = config || '{"minutes":60}'::jsonb where key = 'bot_takeback' and (config ->> 'minutes')::int = 15;
