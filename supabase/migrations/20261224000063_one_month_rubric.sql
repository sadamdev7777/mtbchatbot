-- Saying which months a package runs is not a date list.
update public.test_scenarios set rubric = 'The bot asks which month (and how many people) instead of listing departure dates across many months. Saying from which month to which month the package runs is fine. Any listed dates belong to a single month.' where key = 'one_month' and is_seed;
