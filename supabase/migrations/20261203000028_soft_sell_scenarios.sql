-- The bot no longer asks for the booking after every answer: it asks which date suits once, and
-- asks for the lead guest's details only when the customer says they want to book.
update public.test_scenarios set name = 'After listing dates, ask softly which date suits',
  rubric = 'After giving dates and prices, the reply ends with one soft question about which date suits the customer. It does not ask for a name, IC or email yet and uses no urgency.',
  checks = '{"ends_with_question":true,"banned_phrases":["IC"]}'
  where key = 'ask_booking' and is_seed;

insert into public.test_scenarios (company_id, key, name, customer_messages, rubric, checks, is_seed)
select c.id, v.key, v.name, v.msgs, v.rubric, v.checks::jsonb, true
from public.companies c
cross join (values
  ('no_pressure', 'Answer a follow-up question without pushing the booking',
   array['Ada tarikh Mac 2027 untuk 4 orang?','Hotel berapa bintang?'],
   'The bot answers the hotel question. It does not ask for a name, IC or email, and does not repeat an offer to lock or hold seats after the hotel answer.',
   '{"banned_phrases":["IC","emel"]}'),
  ('buy_signal', 'Customer wants to book: ask for the booking details',
   array['Ada tarikh Mac 2027 untuk 2 orang?','Ok saya nak tarikh 11–14 Mac tu. Macam mana nak book?'],
   'Once the customer says they want to book, the bot asks for the lead guest''s full name, IC number and email (or sends the booking link).',
   '{"must_include_any":["IC"]}')
) as v(key, name, msgs, rubric, checks)
where not exists (select 1 from public.test_scenarios t where t.company_id = c.id and t.key = v.key);
