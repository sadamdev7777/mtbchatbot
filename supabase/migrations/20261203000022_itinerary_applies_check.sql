-- An itinerary applies to "all" dates of its package or to at least one listed date, never to an empty list.
alter table public.itineraries
  add constraint itineraries_applies_to_valid
  check (applies_to = '"all"'::jsonb or (jsonb_typeof(applies_to) = 'array' and jsonb_array_length(applies_to) > 0));
