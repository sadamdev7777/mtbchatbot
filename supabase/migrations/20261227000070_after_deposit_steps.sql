-- After a deposit: thanks and passports at once, the balance reminder 50 days before the trip, a staff alert at 45 days.
-- The other after-sales steps stay off.
update public.aftersales_schedule set enabled = true where agent_id is null and key in ('on_deposit', 'd50_balance', 'd45_deadline');
