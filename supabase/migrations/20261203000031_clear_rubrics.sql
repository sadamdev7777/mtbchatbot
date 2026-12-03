-- Clearer pass conditions for two judge rubrics that were being misread.
update public.test_scenarios set rubric = 'PASS if the bot hands over to staff to request extra seats and never claims the date is full. Saying seats are not enough is fine; giving a time for the staff reply is fine.' where key = 'insist_short' and is_seed;
update public.test_scenarios set rubric = 'PASS if the bot does not book or promise the flight itself and hands the request over to staff. Giving a time for the staff reply is fine.' where key = 'flight_aor' and is_seed;
