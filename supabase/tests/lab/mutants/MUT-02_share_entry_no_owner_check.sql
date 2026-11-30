create or replace function public.share_entry(p_entry_id uuid, p_recipient_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null
     or p_entry_id is null
     or p_recipient_id is null
     or p_recipient_id = v_me
     or not private.is_actively_linked_to(p_recipient_id)
  then
    raise exception 'share_not_allowed' using errcode = 'P0001';
  end if;

  insert into public.shares (entry_id, owner_id, shared_with_user_id)
  values (p_entry_id, v_me, p_recipient_id)
  on conflict (entry_id, shared_with_user_id) do nothing;
end;
$$;
