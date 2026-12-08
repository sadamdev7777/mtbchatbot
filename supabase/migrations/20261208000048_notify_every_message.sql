-- "A customer replies in a chat I own": by default one alert per chat until the chat is opened, not one per message.
alter table public.notification_prefs add column if not exists every boolean not null default false;
comment on column public.notification_prefs.every is 'customer_replied only: true = an alert for every customer message; false (default) = one alert per chat until the chat is opened';
