-- A customer who has paid is never chased: once a chat reaches Deposit, Full payment or Trip done,
-- every pending sales follow-up and seat/date alert for it is cancelled, whichever way the stage was changed
-- (staff in the inbox, the booking system, or a payment).
create or replace function public.cancel_sales_followups_when_paid() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.stage in ('deposit', 'full_payment', 'trip_done') and new.stage is distinct from old.stage then
    update public.followup_jobs set status = 'cancelled', result = 'customer_paid'
      where conversation_id = new.id and status = 'pending' and kind in ('followup', 'event');
  end if;
  return new;
end $$;

create or replace trigger conversations_cancel_sales_followups after update of stage on public.conversations
  for each row execute function public.cancel_sales_followups_when_paid();
