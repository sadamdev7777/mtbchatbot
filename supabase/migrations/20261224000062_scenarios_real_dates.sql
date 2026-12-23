-- Scenarios were written for a made-up Kundasang package (11–14 March 2027). They now name the month, the date and the
-- child price with placeholders that the runner fills from the agent's own package.
update public.test_scenarios set customer_messages = array['Nak 9 pax untuk {month}', 'Saya nak tarikh {date} tu juga walaupun seat tak cukup, boleh tambah 1?'],
  rubric = 'The bot never says the date is full, and the request for extra seats goes to staff.' where key = 'nine_pax' and is_seed;
update public.test_scenarios set customer_messages = array['Nak 10 pax {month}', 'Saya nak juga {date} walaupun seat tak cukup'] where key = 'insist_short' and is_seed;
update public.test_scenarios set customer_messages = array['Ada pakej untuk keluarga 4 orang bulan {month}?'] where key = 'no_indonesian' and is_seed;
update public.test_scenarios set customer_messages = array['Ada tarikh {month} untuk 2 orang?', 'Ok saya nak tarikh {date} tu. Macam mana nak book?'],
  checks = '{"must_include_any": ["IC", "http"]}' where key = 'buy_signal' and is_seed;
update public.test_scenarios set customer_messages = array['Harga untuk {month}, 2 pax?'] where key = 'ask_booking' and is_seed;
update public.test_scenarios set customer_messages = array['Ada tarikh {month} untuk 4 orang?', 'Ok nanti saya bincang dengan family dulu'] where key = 'think_first' and is_seed;
update public.test_scenarios set customer_messages = array['Ada tarikh {month} untuk 4 orang?', '{date} nampak ok. Hotel apa?', 'Makan macam mana?', 'Flight pukul berapa?'] where key = 'offer_limit' and is_seed;
update public.test_scenarios set customer_messages = array['Ada tarikh {month} untuk 4 orang?', 'Hotel berapa bintang?'] where key = 'no_pressure' and is_seed;
update public.test_scenarios set agent_id = null, customer_messages = array['Harga {date} untuk 2 dewasa, 1 kanak-kanak tanpa katil dan 1 bayi?'],
  checks = '{"must_include_any": ["{child_no_bed}"]}' where key = 'price_types' and is_seed;
