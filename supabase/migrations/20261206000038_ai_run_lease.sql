-- One bot reply at a time per chat. Two customer messages close together used to start two runs
-- that both sent, so the customer got every message twice. A run now holds a short lease on the
-- chat; a second run that finds the lease taken leaves, and the holder answers the newer message.
alter table public.conversations
  add column if not exists ai_run_token uuid,
  add column if not exists ai_run_until timestamptz;
