begin;
create extension if not exists pgtap with schema extensions;
select plan(108);
\ir cast.inc
create view public.lab_base17_invoker with (security_invoker = true) as select 1 as value;

create function pg_temp.anon_read(tbl text)
returns text
language plpgsql
security invoker
as $$
declare
  result text;
begin
  execute format('select count(*)::text from public.%I', tbl) into result;
  return result;
exception
  when insufficient_privilege then
    return 'denied';
end;
$$;

create function pg_temp.update_entry_rows(p_entry_id uuid)
returns integer
language plpgsql
security invoker
as $$
declare
  n integer;
begin
  execute 'update public.entries set body = ''{}'' where id = $1' using p_entry_id;
  get diagnostics n = row_count;
  return n;
end;
$$;

create function pg_temp.delete_entry_rows(p_entry_id uuid)
returns integer
language plpgsql
security invoker
as $$
declare
  n integer;
begin
  execute 'delete from public.entries where id = $1' using p_entry_id;
  get diagnostics n = row_count;
  return n;
end;
$$;

create function pg_temp.delete_share_rows(p_entry_id uuid)
returns integer
language plpgsql
security invoker
as $$
declare
  n integer;
begin
  execute 'delete from public.shares where entry_id = $1' using p_entry_id;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- BASE-01: the owner can read their own seeded entry.
select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'BASE-01 C identity is authenticated');
select is(current_user::text, 'authenticated', 'BASE-01 C runs as authenticated');
select is((select count(*)::int from public.entries where id = 'e1000000-0000-0000-0000-000000000101'), 1, 'BASE-01 C reads own entry');

-- BASE-03: a partner can read X after sharing it, while Y remains private.
select lives_ok($$select public.share_entry('e2000000-0000-0000-0000-000000000102', 'd0000000-0000-0000-0000-000000000002')$$, 'BASE-03 C shares X with linked D');
select tests.authenticate('d0000000-0000-0000-0000-000000000002');
select is(auth.uid(), 'd0000000-0000-0000-0000-000000000002'::uuid, 'BASE-03 D identity is authenticated');
select is(current_user::text, 'authenticated', 'BASE-03 D runs as authenticated');
select is((select count(*)::int from public.entries where id = 'e2000000-0000-0000-0000-000000000102'), 1, 'BASE-03 D reads shared X');
select is((select count(*)::int from public.entries where id = 'e1000000-0000-0000-0000-000000000101'), 0, 'BASE-03 D cannot read unshared Y');

-- BASE-05: D reads the share before C revokes it; the very next read is empty.
select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'BASE-05 C identity is authenticated');
select is(current_user::text, 'authenticated', 'BASE-05 C runs as authenticated');
select lives_ok($$select public.share_entry('e3000000-0000-0000-0000-000000000103', 'd0000000-0000-0000-0000-000000000002')$$, 'BASE-05 C creates the share before revoke');
select tests.authenticate('d0000000-0000-0000-0000-000000000002');
select is(auth.uid(), 'd0000000-0000-0000-0000-000000000002'::uuid, 'BASE-05 D identity is authenticated');
select is(current_user::text, 'authenticated', 'BASE-05 D runs as authenticated');
select is((select count(*)::int from public.entries where id = 'e3000000-0000-0000-0000-000000000103'), 1, 'BASE-05 D reads before revoke');
select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'BASE-05 C identity is authenticated for revoke');
select is(current_user::text, 'authenticated', 'BASE-05 C runs as authenticated for revoke');
delete from public.shares where entry_id = 'e3000000-0000-0000-0000-000000000103' and owner_id = auth.uid();
select tests.authenticate('d0000000-0000-0000-0000-000000000002');
select is(auth.uid(), 'd0000000-0000-0000-0000-000000000002'::uuid, 'BASE-05 D identity is authenticated after revoke');
select is(current_user::text, 'authenticated', 'BASE-05 D runs as authenticated after revoke');
select is((select count(*)::int from public.entries where id = 'e3000000-0000-0000-0000-000000000103'), 0, 'BASE-05 D reads 0 rows after revoke');

-- BASE-06 and BASE-10: prove access while active, end the link, then re-link.
select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'BASE-06 C identity is authenticated');
select is(current_user::text, 'authenticated', 'BASE-06 C runs as authenticated');
select lives_ok($$select public.share_entry('e1000000-0000-0000-0000-000000000101', 'd0000000-0000-0000-0000-000000000002')$$, 'BASE-06 C creates share while link is active');
select tests.authenticate('d0000000-0000-0000-0000-000000000002');
select is(auth.uid(), 'd0000000-0000-0000-0000-000000000002'::uuid, 'BASE-06 D identity is authenticated');
select is(current_user::text, 'authenticated', 'BASE-06 D runs as authenticated');
select is((select count(*)::int from public.entries where id = 'e1000000-0000-0000-0000-000000000101'), 1, 'BASE-06 D reads while partner link is active');
reset role;
update public.partner_links set status = 'ended' where client_id = 'c0000000-0000-0000-0000-000000000001' and partner_id = 'd0000000-0000-0000-0000-000000000002';
select tests.authenticate('d0000000-0000-0000-0000-000000000002');
select is(auth.uid(), 'd0000000-0000-0000-0000-000000000002'::uuid, 'BASE-06 D identity is authenticated after link end');
select is(current_user::text, 'authenticated', 'BASE-06 D runs as authenticated after link end');
select is((select count(*)::int from public.entries where id = 'e1000000-0000-0000-0000-000000000101'), 0, 'BASE-06 ended partner link grants 0 rows');
reset role;
update public.partner_links set status = 'active' where client_id = 'c0000000-0000-0000-0000-000000000001' and partner_id = 'd0000000-0000-0000-0000-000000000002';
select tests.authenticate('d0000000-0000-0000-0000-000000000002');
select is(auth.uid(), 'd0000000-0000-0000-0000-000000000002'::uuid, 'BASE-10 D identity is authenticated after relink');
select is(current_user::text, 'authenticated', 'BASE-10 D runs as authenticated after relink');
select is((select count(*)::int from public.entries where id = 'e1000000-0000-0000-0000-000000000101'), 0, 'BASE-10 relinking does not resurrect the revoked share');
select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'BASE-10 C identity is authenticated to reshare');
select is(current_user::text, 'authenticated', 'BASE-10 C runs as authenticated to reshare');
select lives_ok($$select public.share_entry('e1000000-0000-0000-0000-000000000101', 'd0000000-0000-0000-0000-000000000002')$$, 'BASE-10 C can explicitly share again after relink');
select tests.authenticate('d0000000-0000-0000-0000-000000000002');
select is(auth.uid(), 'd0000000-0000-0000-0000-000000000002'::uuid, 'BASE-10 D identity is authenticated after explicit reshare');
select is(current_user::text, 'authenticated', 'BASE-10 D runs as authenticated after explicit reshare');
select is((select count(*)::int from public.entries where id = 'e1000000-0000-0000-0000-000000000101'), 1, 'BASE-10 explicit reshare restores access');

-- BASE-07: raw SQL follows the same row policy as the owner-facing query.
select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'BASE-07 C identity is authenticated');
select is(current_user::text, 'authenticated', 'BASE-07 C runs as authenticated');
select is((select count(*)::int from public.entries where owner_id = auth.uid()), 3, 'BASE-07 authorized direct SQL reads all C entries');
select tests.authenticate('e0000000-0000-0000-0000-000000000004');
select is(auth.uid(), 'e0000000-0000-0000-0000-000000000004'::uuid, 'BASE-07 X identity is authenticated');
select is(current_user::text, 'authenticated', 'BASE-07 X runs as authenticated');
select is((select count(*)::int from public.entries where owner_id = 'c0000000-0000-0000-0000-000000000001'), 0, 'BASE-07 direct SQL under authenticated X respects RLS');

-- BASE-09: allowed sharing succeeds before an unlinked recipient is rejected.
select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'BASE-09 C identity is authenticated');
select is(current_user::text, 'authenticated', 'BASE-09 C runs as authenticated');
select lives_ok($$select public.share_entry('e2000000-0000-0000-0000-000000000102', 'd0000000-0000-0000-0000-000000000002')$$, 'BASE-09 C shares with linked D');
select throws_ok($$select public.share_entry('e2000000-0000-0000-0000-000000000102', 'e0000000-0000-0000-0000-000000000004')$$, 'P0001', 'share_not_allowed', 'BASE-09 C cannot share with unlinked X');

-- BASE-11: authenticated C can read each table before anon sees no rows.
select is((select count(*)::int from public.users where id = auth.uid()), 1, 'BASE-11 positive control C reads own public.users row');
select is((select count(*)::int from public.partner_links where client_id = auth.uid() or partner_id = auth.uid()), 1, 'BASE-11 positive control C reads own partner link');
select is((select count(*)::int from public.therapist_client_links where client_id = auth.uid()), 1, 'BASE-11 positive control C reads own therapist link');
select is((select count(*)::int from public.entries where owner_id = auth.uid()), 3, 'BASE-11 positive control C reads own entries');
select is((select count(*)::int from public.shares where owner_id = auth.uid()), 2, 'BASE-11 positive control C reads own shares');
reset role;
set local request.jwt.claims = '{"role":"anon"}';
set local role anon;
select is(auth.uid(), null::uuid, 'BASE-11 anon has no authenticated identity');
select is(current_user::text, 'anon', 'BASE-11 request runs as anon');
select ok(pg_temp.anon_read('users') in ('0', 'denied'), 'BASE-11 anon cannot read users');
select ok(pg_temp.anon_read('partner_links') in ('0', 'denied'), 'BASE-11 anon cannot read partner_links');
select ok(pg_temp.anon_read('therapist_client_links') in ('0', 'denied'), 'BASE-11 anon cannot read therapist_client_links');
select ok(pg_temp.anon_read('entries') in ('0', 'denied'), 'BASE-11 anon cannot read entries');
select ok(pg_temp.anon_read('shares') in ('0', 'denied'), 'BASE-11 anon cannot read shares');

-- BASE-13: C first changes its own rows; X cannot update or delete C rows.
select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'BASE-13 C identity is authenticated');
select is(current_user::text, 'authenticated', 'BASE-13 C runs as authenticated');
select lives_ok($$update public.entries set body = '{"text":"BASE-13 owner update"}' where id = 'e1000000-0000-0000-0000-000000000101'$$, 'BASE-13 C can update own entry');
select lives_ok($$delete from public.entries where id = 'e3000000-0000-0000-0000-000000000103'$$, 'BASE-13 C can delete own entry');
select tests.authenticate('e0000000-0000-0000-0000-000000000004');
select is(auth.uid(), 'e0000000-0000-0000-0000-000000000004'::uuid, 'BASE-13 X identity is authenticated');
select is(current_user::text, 'authenticated', 'BASE-13 X runs as authenticated');
select is(pg_temp.update_entry_rows('e2000000-0000-0000-0000-000000000102'::uuid), 0, 'BASE-13 cross-user UPDATE affects 0 rows');
select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'BASE-13 C identity is authenticated after UPDATE attempt');
select is(current_user::text, 'authenticated', 'BASE-13 C runs as authenticated after UPDATE attempt');
select is((select body from public.entries where id = 'e2000000-0000-0000-0000-000000000102'), '{"text":"SENTINEL::C::toPartner"}'::jsonb, 'BASE-13 C entry body is unchanged after cross-user UPDATE');
select tests.authenticate('e0000000-0000-0000-0000-000000000004');
select is(auth.uid(), 'e0000000-0000-0000-0000-000000000004'::uuid, 'BASE-13 X identity is authenticated after C UPDATE check');
select is(current_user::text, 'authenticated', 'BASE-13 X runs as authenticated after C UPDATE check');
select is(pg_temp.delete_entry_rows('e2000000-0000-0000-0000-000000000102'::uuid), 0, 'BASE-13 cross-user DELETE affects 0 rows');
select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'BASE-13 C identity is authenticated after DELETE attempt');
select is(current_user::text, 'authenticated', 'BASE-13 C runs as authenticated after DELETE attempt');
select is((select body from public.entries where id = 'e2000000-0000-0000-0000-000000000102'), '{"text":"SENTINEL::C::toPartner"}'::jsonb, 'BASE-13 C entry body is unchanged after cross-user DELETE');
select tests.authenticate('e0000000-0000-0000-0000-000000000004');
select is(auth.uid(), 'e0000000-0000-0000-0000-000000000004'::uuid, 'BASE-13 X identity is authenticated after C DELETE check');
select is(current_user::text, 'authenticated', 'BASE-13 X runs as authenticated after C DELETE check');

-- BASE-14: C can insert its own row; X cannot forge C as owner_id.
select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'BASE-14 C identity is authenticated');
select is(current_user::text, 'authenticated', 'BASE-14 C runs as authenticated');
select lives_ok($$insert into public.entries (id, owner_id, entry_type, body) values ('e3000000-0000-0000-0000-000000000103', auth.uid(), 'mood', '{"text":"BASE-14 owner insert"}')$$, 'BASE-14 C can insert own entry');
select tests.authenticate('e0000000-0000-0000-0000-000000000004');
select is(auth.uid(), 'e0000000-0000-0000-0000-000000000004'::uuid, 'BASE-14 X identity is authenticated');
select is(current_user::text, 'authenticated', 'BASE-14 X runs as authenticated');
select throws_ok($$insert into public.entries (owner_id, entry_type, body) values ('c0000000-0000-0000-0000-000000000001', 'mood', '{}')$$, '42501', 'new row violates row-level security policy for table "entries"', 'BASE-14 X cannot insert with C owner_id');

-- BASE-15: C can delete its share; D cannot update or delete another share.
select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'BASE-15 C identity is authenticated');
select is(current_user::text, 'authenticated', 'BASE-15 C runs as authenticated');
select lives_ok($$select public.share_entry('e3000000-0000-0000-0000-000000000103', 'd0000000-0000-0000-0000-000000000002')$$, 'BASE-15 C creates a share for owner control');
select lives_ok($$delete from public.shares where entry_id = 'e1000000-0000-0000-0000-000000000101' and owner_id = auth.uid()$$, 'BASE-15 C can delete own share');
select lives_ok($$delete from public.shares where entry_id = 'e3000000-0000-0000-0000-000000000103' and owner_id = auth.uid()$$, 'BASE-15 C can revoke a share before changing its recipient');
select lives_ok($$select public.share_entry('e3000000-0000-0000-0000-000000000103', 'd0000000-0000-0000-0000-000000000002')$$, 'BASE-15 C can create the replacement share');
select tests.authenticate('d0000000-0000-0000-0000-000000000002');
select is(auth.uid(), 'd0000000-0000-0000-0000-000000000002'::uuid, 'BASE-15 D identity is authenticated');
select is(current_user::text, 'authenticated', 'BASE-15 D runs as authenticated');
select throws_ok($$update public.shares set shared_with_user_id = 'e0000000-0000-0000-0000-000000000004' where entry_id = 'e3000000-0000-0000-0000-000000000103'$$, '42501', 'permission denied for table shares', 'BASE-15 D cannot edit a share');
select is(pg_temp.delete_share_rows('e3000000-0000-0000-0000-000000000103'::uuid), 0, 'BASE-15 non-owner cannot delete a share');
select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'BASE-15 C identity is authenticated after delete attempt');
select is(current_user::text, 'authenticated', 'BASE-15 C runs as authenticated after delete attempt');
select is((select count(*)::int from public.shares where entry_id = 'e3000000-0000-0000-0000-000000000103' and owner_id = auth.uid() and shared_with_user_id = 'd0000000-0000-0000-0000-000000000002'), 1, 'BASE-15 C share row remains present after non-owner delete');
select tests.authenticate('d0000000-0000-0000-0000-000000000002');
select is(auth.uid(), 'd0000000-0000-0000-0000-000000000002'::uuid, 'BASE-15 D identity is authenticated after C share check');
select is(current_user::text, 'authenticated', 'BASE-15 D runs as authenticated after C share check');

-- BASE-16: all public base tables have row security enabled and forced.
select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'BASE-16 C identity is authenticated');
select is(current_user::text, 'authenticated', 'BASE-16 C runs as authenticated');
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'), 5, 'BASE-16 catalog positive control finds all five public tables');
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and (not c.relrowsecurity or not c.relforcerowsecurity)), 0, 'BASE-16 every public table has RLS enabled and forced');

-- BASE-17: public views are invoker-security; every definer has fixed search_path.
select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'BASE-17 C identity is authenticated');
select is(current_user::text, 'authenticated', 'BASE-17 C runs as authenticated');
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('v', 'm')), 1, 'BASE-17 positive control has one public test view');
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('v', 'm') and not coalesce(c.reloptions @> array['security_invoker=true'], false)), 0, 'BASE-17 every public view is security_invoker');
select set_eq(
  $$
    select format('%I.%I', n.nspname, p.proname) as function_name
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private')
      and p.prosecdef
  $$,
  $$
    select unnest(array[
      'private.audit_events_prevent_tamper',
      'private.is_actively_linked_to',
      'private.revoke_shares_on_partner_link_end',
      'private.revoke_shares_on_tc_link_end',
      'private.verify_audit_events',
      'private.write_audit_event',
      'public.share_entry'
    ]::text[])
  $$,
  'BASE-17 SECURITY DEFINER schema/function pairs match the expected list'
);
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') and p.prosecdef and not coalesce(p.proconfig @> array['search_path=""'], false)), 0, 'BASE-17 every SECURITY DEFINER function fixes search_path');

select * from finish();
rollback;
