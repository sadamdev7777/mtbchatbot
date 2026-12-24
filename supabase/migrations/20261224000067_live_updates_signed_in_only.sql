-- Live updates check these policies for every open screen. A screen that connected before its sign-in was known was checked
-- as a guest, the policy's function refused guests with an error, and that error dropped the update for everybody.
-- Guests now simply match no policy: they still see nothing, and nobody else loses an update.
alter policy itq_read on public.itinerary_questions to authenticated;
alter policy conversations_read on public.conversations to authenticated;
alter policy messages_read on public.messages to authenticated;
alter policy conversation_labels_read on public.conversation_labels to authenticated;
alter policy ai_drafts_read on public.ai_drafts to authenticated;
alter policy payments_read on public.payment_verifications to authenticated;
alter policy notifications_own on public.notifications to authenticated;
