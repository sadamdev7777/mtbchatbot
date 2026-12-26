-- The bank inbox is opened when a receipt comes in (and 5, 30 and 120 minutes later while it waits), not every 5 minutes.
select cron.unschedule(jobid) from cron.job where jobname = 'bank-email-poller';
