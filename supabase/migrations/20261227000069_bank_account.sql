-- The company bank account the bot gives to customers. Everyone in the company can read it; only the owner can change it,
-- because a wrong number sends customers' money to someone else.
create or replace function public.guard_bank_account() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.settings -> 'bank_account') is distinct from (old.settings -> 'bank_account')
     and auth.uid() is not null and not public.auth_has_role(array['owner']) then
    raise exception 'only_owner_can_change_bank_account' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists guard_bank_account on public.companies;
create trigger guard_bank_account before update on public.companies for each row execute function public.guard_bank_account();

create or replace function public.rpc_set_bank_account(p_bank text, p_name text, p_number text)
returns void language plpgsql security definer set search_path = public as $$
declare digits text := regexp_replace(coalesce(p_number, ''), '\D', '', 'g');
begin
  if not public.auth_has_role(array['owner']) then raise exception 'only_owner_can_change_bank_account' using errcode = '42501'; end if;
  if btrim(coalesce(p_bank, '')) = '' and btrim(coalesce(p_name, '')) = '' and digits = '' then
    update public.companies set settings = settings - 'bank_account' where id = public.auth_company_id();
    return;
  end if;
  if btrim(coalesce(p_bank, '')) = '' or btrim(coalesce(p_name, '')) = '' or length(digits) not between 7 and 20 then raise exception 'bank_account_incomplete'; end if;
  update public.companies set settings = settings || jsonb_build_object('bank_account',
    jsonb_build_object('bank', left(btrim(p_bank), 60), 'name', left(btrim(p_name), 100), 'number', left(btrim(p_number), 40)))
  where id = public.auth_company_id();
end $$;
revoke all on function public.rpc_set_bank_account(text, text, text) from public, anon;
grant execute on function public.rpc_set_bank_account(text, text, text) to authenticated;
revoke all on function public.guard_bank_account() from public, anon, authenticated;
