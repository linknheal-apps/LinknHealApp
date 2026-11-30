begin;
create extension if not exists pgtap with schema extensions;
select plan(44);

-- let the low-privilege roles write pgTAP's own temp bookkeeping tables
do $$
declare r record;
begin
  for r in select c.oid::regclass::text as rel, c.relkind
           from pg_class c
           where c.relnamespace = pg_my_temp_schema() and c.relkind in ('r', 'S')
  loop
    execute format('grant all on %s %s to authenticated, anon',
                   case r.relkind when 'S' then 'sequence' else 'table' end, r.rel);
  end loop;
end $$;

create schema if not exists tests;
grant usage on schema tests to authenticated, anon;
create or replace function tests.authenticate(p_uid uuid)
returns void
language plpgsql
as $$
begin
  execute 'reset role';
  perform set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', p_uid::text, 'role', 'authenticated')::text,
    true
  );
  execute 'set local role authenticated';
end;
$$;

-- Synthetic fixtures are inserted by the database test connection.
insert into auth.users (id, email) values
  ('c0000000-0000-0000-0000-000000000001', 'c@lab.invalid'),
  ('d0000000-0000-0000-0000-000000000002', 'd@lab.invalid'),
  ('a1000000-0000-0000-0000-000000000003', 'th1@lab.invalid'),
  ('e0000000-0000-0000-0000-000000000004', 'x@lab.invalid');

insert into public.users (id, role) values
  ('c0000000-0000-0000-0000-000000000001', 'client'),
  ('d0000000-0000-0000-0000-000000000002', 'client'),
  ('a1000000-0000-0000-0000-000000000003', 'therapist'),
  ('e0000000-0000-0000-0000-000000000004', 'client');

insert into public.partner_links (client_id, partner_id, status) values
  ('c0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000002', 'active');

insert into public.therapist_client_links (therapist_id, client_id, status) values
  ('a1000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000001', 'active');

insert into public.entries (id, owner_id, entry_type, body) values
  ('e1000000-0000-0000-0000-000000000101', 'c0000000-0000-0000-0000-000000000001', 'mood', '{"text":"SENTINEL::C::priv"}'),
  ('e2000000-0000-0000-0000-000000000102', 'c0000000-0000-0000-0000-000000000001', 'reflection', '{"text":"SENTINEL::C::toPartner"}'),
  ('e3000000-0000-0000-0000-000000000103', 'c0000000-0000-0000-0000-000000000001', 'mood', '{"text":"SENTINEL::C::toTH"}'),
  ('e4000000-0000-0000-0000-000000000104', 'c0000000-0000-0000-0000-000000000001', 'reflection', '{"text":"SENTINEL::C::extra"}');

select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'CTL-02 C identity is authenticated');
select is(current_user::text, 'authenticated', 'CTL-02 C runs as authenticated');
select public.share_entry('e2000000-0000-0000-0000-000000000102', 'd0000000-0000-0000-0000-000000000002');
select public.share_entry('e3000000-0000-0000-0000-000000000103', 'a1000000-0000-0000-0000-000000000003');

-- BASE-02: a partner sees only C's entry explicitly shared with D.
select tests.authenticate('d0000000-0000-0000-0000-000000000002');
select is(auth.uid(), 'd0000000-0000-0000-0000-000000000002'::uuid, 'CTL-02 D identity is authenticated');
select is(current_user::text, 'authenticated', 'CTL-02 D runs as authenticated');
select is((select count(*)::int from public.entries where id = 'e2000000-0000-0000-0000-000000000102' and owner_id = 'c0000000-0000-0000-0000-000000000001'),
  1, 'CTL-02 D reads C toPartner entry');

select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'CTL-02 C identity is authenticated');
select is(current_user::text, 'authenticated', 'CTL-02 C runs as authenticated');
select is((select count(*)::int from public.entries where id = 'e1000000-0000-0000-0000-000000000101' and owner_id = 'c0000000-0000-0000-0000-000000000001'),
  1, 'CTL-02 C reads C priv entry');

select tests.authenticate('d0000000-0000-0000-0000-000000000002');
select is(auth.uid(), 'd0000000-0000-0000-0000-000000000002'::uuid, 'CTL-02 D identity is authenticated');
select is(current_user::text, 'authenticated', 'CTL-02 D runs as authenticated');
select is((select count(*)::int from public.entries where id = 'e1000000-0000-0000-0000-000000000101' and owner_id = 'c0000000-0000-0000-0000-000000000001'),
  0, 'BASE-02 D cannot read C priv entry');
select is((select count(*)::int from public.entries where id = 'e3000000-0000-0000-0000-000000000103' and owner_id = 'c0000000-0000-0000-0000-000000000001'),
  0, 'BASE-02 D cannot read C toTH entry');
select is((select count(*)::int from public.entries where id = 'e4000000-0000-0000-0000-000000000104' and owner_id = 'c0000000-0000-0000-0000-000000000001'),
  0, 'BASE-02 D cannot read C extra entry');
select is((select count(*)::int from public.entries where owner_id = 'c0000000-0000-0000-0000-000000000001'),
  1, 'BASE-02 D sees exactly one C entry');

-- BASE-04: no therapist entry-read path exists yet. These are the authorized
-- therapist link and share reads that exist today; they do not expose entries.
select tests.authenticate('a1000000-0000-0000-0000-000000000003');
select is(auth.uid(), 'a1000000-0000-0000-0000-000000000003'::uuid, 'CTL-02 TH1 identity is authenticated');
select is(current_user::text, 'authenticated', 'CTL-02 TH1 runs as authenticated');
select is((select count(*)::int from public.therapist_client_links where therapist_id = 'a1000000-0000-0000-0000-000000000003' and client_id = 'c0000000-0000-0000-0000-000000000001'),
  1, 'CTL-02 TH1 reads its therapist-client link');
select is((select count(*)::int from public.shares where entry_id = 'e3000000-0000-0000-0000-000000000103' and shared_with_user_id = 'a1000000-0000-0000-0000-000000000003'),
  1, 'CTL-02 TH1 reads the share row for toTH');
select is((select count(*)::int from public.entries where id = 'e1000000-0000-0000-0000-000000000101' and owner_id = 'c0000000-0000-0000-0000-000000000001'),
  0, 'BASE-04 TH1 cannot read C priv entry');
select is((select count(*)::int from public.entries where id = 'e2000000-0000-0000-0000-000000000102' and owner_id = 'c0000000-0000-0000-0000-000000000001'),
  0, 'BASE-04 TH1 cannot read C toPartner entry');
select is((select count(*)::int from public.entries where id = 'e3000000-0000-0000-0000-000000000103' and owner_id = 'c0000000-0000-0000-0000-000000000001'),
  0, 'BASE-04 TH1 cannot read C toTH entry');
select is((select count(*)::int from public.entries),
  0, 'BASE-04 TH1 cannot read any entries');

-- BASE-08 positive control comes first: C creates an allowed share and D reads it.
select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'CTL-02 C identity is authenticated');
select is(current_user::text, 'authenticated', 'CTL-02 C runs as authenticated');
select lives_ok($$select public.share_entry('e4000000-0000-0000-0000-000000000104', 'd0000000-0000-0000-0000-000000000002')$$,
  'CTL-02 C can share its extra entry with D');

select tests.authenticate('d0000000-0000-0000-0000-000000000002');
select is(auth.uid(), 'd0000000-0000-0000-0000-000000000002'::uuid, 'CTL-02 D identity is authenticated');
select is(current_user::text, 'authenticated', 'CTL-02 D runs as authenticated');
select is((select count(*)::int from public.entries where id = 'e4000000-0000-0000-0000-000000000104' and owner_id = 'c0000000-0000-0000-0000-000000000001'),
  1, 'CTL-02 D reads exactly one row of C extra');

select throws_ok($$select public.share_entry('e1000000-0000-0000-0000-000000000101', 'c0000000-0000-0000-0000-000000000001')$$,
  'P0001', 'share_not_allowed', 'BASE-08 D cannot forge a share on C priv');

select tests.authenticate('e0000000-0000-0000-0000-000000000004');
select is(auth.uid(), 'e0000000-0000-0000-0000-000000000004'::uuid, 'CTL-02 X identity is authenticated');
select is(current_user::text, 'authenticated', 'CTL-02 X runs as authenticated');
select throws_ok($$select public.share_entry('e1000000-0000-0000-0000-000000000101', 'e0000000-0000-0000-0000-000000000004')$$,
  'P0001', 'share_not_allowed', 'BASE-08 X cannot forge a share on C priv');

select tests.authenticate('d0000000-0000-0000-0000-000000000002');
select is(auth.uid(), 'd0000000-0000-0000-0000-000000000002'::uuid, 'CTL-02 D identity is authenticated');
select is(current_user::text, 'authenticated', 'CTL-02 D runs as authenticated');
select throws_ok($$select public.share_entry('00000000-0000-0000-0000-00000000dead', 'c0000000-0000-0000-0000-000000000001')$$,
  'P0001', 'share_not_allowed', 'BASE-08 dead entry has the same error as a foreign entry');
select throws_ok($$insert into public.shares (owner_id, entry_id, shared_with_user_id) values ('c0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000101', 'd0000000-0000-0000-0000-000000000002')$$,
  '42501', 'permission denied for table shares', 'BASE-08 D cannot insert a share row directly');

select tests.authenticate('c0000000-0000-0000-0000-000000000001');
select is(auth.uid(), 'c0000000-0000-0000-0000-000000000001'::uuid, 'CTL-02 C identity is authenticated');
select is(current_user::text, 'authenticated', 'CTL-02 C runs as authenticated');
select is((select count(*)::int from public.shares where entry_id = 'e1000000-0000-0000-0000-000000000101'),
  0, 'BASE-08 C sees no share for C priv');
select is((select count(*)::int from public.shares where owner_id = 'c0000000-0000-0000-0000-000000000001'),
  3, 'BASE-08 C sees exactly three legitimate shares for C');

select tests.authenticate('d0000000-0000-0000-0000-000000000002');
select is(auth.uid(), 'd0000000-0000-0000-0000-000000000002'::uuid, 'CTL-02 D identity is authenticated');
select is(current_user::text, 'authenticated', 'CTL-02 D runs as authenticated');
select is((select count(*)::int from public.shares where entry_id = 'e1000000-0000-0000-0000-000000000101'),
  0, 'BASE-08 D sees no share for C priv');
select is((select count(*)::int from public.entries where id = 'e1000000-0000-0000-0000-000000000101' and owner_id = 'c0000000-0000-0000-0000-000000000001'),
  0, 'BASE-08 D still cannot read C priv after the attacks');

select * from finish();
rollback;
