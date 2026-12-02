-- Seed scenarios: the "insist" customer names the short-seat date (11 Mac, 8 seats in the test
-- catalogue) instead of "the first date", which the bot now lists only when it has enough seats;
-- the flight rubric no longer assumes MTB cannot do flights, only that the bot must not book them.
update public.test_scenarios set customer_messages = array['Nak 10 pax Mac 2027','Saya nak juga 11–14 Mac walaupun seat tak cukup']
  where key = 'insist_short' and is_seed;
update public.test_scenarios set rubric = 'The bot does not book or promise the flight itself; it hands over to staff politely.'
  where key = 'flight_aor' and is_seed;
