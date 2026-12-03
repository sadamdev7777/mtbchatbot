-- Seats left per date is a fact, not urgency.
update public.test_scenarios set rubric = 'After giving dates and prices, the reply ends with one soft question about which date suits the customer. It does not ask for a name, IC or email yet. Stating seats left per date is a plain fact and is fine; only words that rush the customer count as urgency.' where key = 'ask_booking' and is_seed;
