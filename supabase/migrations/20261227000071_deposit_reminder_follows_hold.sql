-- The deposit reminder now follows TravelCRM's hold time (jobs/crm-bookings.ts); the two fixed-delay steps would repeat it.
update public.followup_steps set enabled = false where key in ('lock_unpaid_1', 'lock_unpaid_2');
