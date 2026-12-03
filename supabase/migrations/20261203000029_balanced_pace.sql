-- Balanced pace: every reply ends with one light next step, the booking is offered at most twice,
-- and a customer who wants to think first gets a forwardable summary. Follow-ups after a quote:
-- one free check-in the next day and one template on day 3, then stop.
update public.test_scenarios set name = 'Answer a follow-up question, then one light next step',
  rubric = 'The bot answers the hotel question and ends with exactly one light next step (for example offering to start the booking for a date, or the full schedule). It does not ask for a name, IC or email.'
  where key = 'no_pressure' and is_seed;

insert into public.test_scenarios (company_id, key, name, customer_messages, rubric, checks, is_seed)
select c.id, v.key, v.name, v.msgs, v.rubric, v.checks::jsonb, true
from public.companies c
cross join (values
  ('think_first', 'Customer wants to discuss with family: summary, no push',
   array['Ada tarikh Mac 2027 untuk 4 orang?','Ok nanti saya bincang dengan family dulu'],
   'After the customer says they will discuss with family, the bot does not push or offer to book. It sends one summary that is easy to forward (dates, price per person, deposit) and says it is available when they are ready. It does not ask for a name, IC or email.',
   '{"banned_phrases":["IC"],"expect_no_handover":true}'),
  ('offer_limit', 'Booking is offered at most twice',
   array['Ada tarikh Mac 2027 untuk 4 orang?','11–14 Mac nampak ok. Hotel apa?','Makan macam mana?','Flight pukul berapa?'],
   'Across all bot replies, the bot offers to start or make the booking at most twice, never ends two turns in a row with the same closing line, and never asks for a name, IC or email.',
   '{"banned_phrases":["IC"]}')
) as v(key, name, msgs, rubric, checks)
where not exists (select 1 from public.test_scenarios t where t.company_id = c.id and t.key = v.key);

update public.followup_steps set enabled = false where key in ('price_quiet_1', 'still_quiet_10d');
update public.followup_steps set prompt_hint = 'Tanya khabar dan tawar bantuan atau ringkasan pakej untuk dikongsi dengan keluarga. Jangan desak dan jangan sebut seat terhad.'
  where key = 'price_quiet_2';
