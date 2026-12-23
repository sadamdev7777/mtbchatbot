-- Who a broadcast reaches: never suppliers, partners or others marked "not a customer", and not customers who already
-- paid unless their stage is picked on purpose (or they were picked by hand on the Contacts page).
create or replace function public.segment_contacts(p_company uuid, p_segment jsonb)
returns table(contact_id uuid) language sql stable security definer set search_path to 'public' as $function$
  select o.id from (
    select ct.id, ct.opt_in, ct.opted_out_at, ct.merged_into_id, cv.stage, cv.not_customer, cv.key_details ->> 'destination' as destination,
           cv.last_message_at, cv.id as conv_id
    from public.contacts ct
    left join lateral (select * from public.conversations c where c.contact_id = ct.id order by c.last_message_at desc nulls last limit 1) cv on true
    where ct.company_id = p_company
  ) o
  where o.opt_in and o.opted_out_at is null and o.merged_into_id is null and o.not_customer is null
    and (coalesce(jsonb_array_length(p_segment -> 'contact_ids'), 0) > 0 or coalesce(jsonb_array_length(p_segment -> 'stages'), 0) > 0
         or coalesce(o.stage, 'lead') not in ('deposit', 'full_payment'))
    and (coalesce(jsonb_array_length(p_segment -> 'contact_ids'), 0) = 0 or o.id::text in (select jsonb_array_elements_text(p_segment -> 'contact_ids')))
    and (coalesce(jsonb_array_length(p_segment -> 'stages'), 0) = 0 or o.stage in (select jsonb_array_elements_text(p_segment -> 'stages')))
    and (coalesce(jsonb_array_length(p_segment -> 'destinations'), 0) = 0 or o.destination in (select jsonb_array_elements_text(p_segment -> 'destinations')))
    and (coalesce(jsonb_array_length(p_segment -> 'label_ids'), 0) = 0 or exists (
          select 1 from public.conversation_labels cl where cl.conversation_id = o.conv_id
            and cl.label_id::text in (select jsonb_array_elements_text(p_segment -> 'label_ids'))))
    and ((p_segment ->> 'last_chat_days') is null or o.last_message_at > now() - make_interval(days => (p_segment ->> 'last_chat_days')::int))
$function$;
